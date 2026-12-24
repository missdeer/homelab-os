package main

import (
	"context"
	"encoding/json"
	"errors"
	"homelab-agent/internal/httpx"
	"homelab-agent/internal/safeops"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

// Read-only status supplied by the device-control files when they are built
// in. A nil hook or a nil result leaves the field out of the response and the
// overview does not render that row.
var (
	observeCakeStatus = func(a *Agent) any {
		a.cache.mu.RLock()
		sqm, ok := a.cache.sqmState, a.cache.sqmState.Iface != ""
		a.cache.mu.RUnlock()
		if !ok {
			return nil
		}
		switch {
		case !sqm.Enabled:
			return map[string]any{"mode": "off"}
		case sqm.DownKbps == 0:
			return map[string]any{"mode": "upload", "upKbps": sqm.UpKbps}
		}
		return map[string]any{"mode": "both", "upKbps": sqm.UpKbps}
	}
	observeActiveControls = func(a *Agent) any {
		if a.sub.ctl == nil || a.sub.ctl.run == nil {
			return nil
		}
		a.sub.ctl.mu.Lock()
		defer a.sub.ctl.mu.Unlock()
		return map[string]any{"active": len(a.sub.ctl.st.Entries)}
	}
)

type observeRoutes struct{ a *Agent }

type observeHandler struct {
	agent       *Agent
	router      bool
	health      *HealthHistory
	pinger      *HealthPinger
	rewrites    *DNSRewriteStore
	mihomoSync  bool
	archiveSlot chan struct{}
}

func (r observeRoutes) register(mux *http.ServeMux) {
	a := r.a
	router := a.life.cfg.DataDir == routerDataDir && installedRouter
	health := a.sub.health
	if health == nil {
		health = NewHealthHistory(a.life.cfg.DataDir, router)
		a.sub.health = health
	}
	gb := gatewayBridge{a}
	pinger := NewHealthPinger(gb.probeHealthTarget)
	pinger.observe = health.recordPing
	if a.life.cfg.GatewaySSH != "" {
		mux.HandleFunc("GET /api/v1/observe/overview", func(w http.ResponseWriter, r *http.Request) {
			writeJSON(w, map[string]any{"ok": true, "pings": pinger.View(a.life.ctx, time.Now())})
		})
		return
	}
	rewrites := &DNSRewriteStore{
		statePath: dnsRewriteStatePath,
		hostsPath: dnsRewriteHostsPath,
		exec:      routerRewriteExec{},
		recovers:  router,
		writable:  router && os.Getenv("HOMELAB_DNS_REWRITES") == "on",
	}
	h := &observeHandler{
		agent:       a,
		router:      router,
		health:      health,
		pinger:      pinger,
		rewrites:    rewrites,
		mihomoSync:  rewrites.writable && os.Getenv("HOMELAB_DNS_REWRITES_MIHOMO") == "on",
		archiveSlot: make(chan struct{}, 1), // One archive pass at a time, separate from the two analytics slots.
	}
	if a.life.ctx != nil && a.sub.traffic != nil {
		a.startWorker(func() { gb.healthSampler(health) })
	}
	if router && a.life.ctx != nil {
		h.recoverDNS(0)
	}

	h.registerGet(mux, "/api/v1/gateway/exposure", h.handleExposure)
	h.registerGet(mux, "/api/v1/dhcp/ledger", h.handleDHCPLedger)
	h.registerGet(mux, "/api/v1/gateway/wan-events", h.handleWANEvents)
	h.registerGet(mux, "/api/v1/observe/health", h.handleHealth)
	h.registerGet(mux, "/api/v1/observe/overview", h.handleOverview)
	h.registerGet(mux, "/api/v1/observe/dns/queries", h.handleDNSQueries)
	h.registerGet(mux, "/api/v1/observe/topology/events", h.handleTopologyEvents)

	// Under /system/ so a POST shares the network-change mutex and yields to a pending SafeOps change.
	mux.HandleFunc("/api/v1/system/dns-rewrites", h.handleDNSRewrites)
	// Copies the confirmed list into the Nikki mixin through the existing SafeOps window.
	mux.HandleFunc("/api/v1/nikki/dns-rewrites", h.handleNikkiDNSRewrites)
}

// recoverDNS runs independently of analytics and admission of new writes.
// A failed immediate rollback already used its first attempt.
func (h *observeHandler) recoverDNS(first int) {
	a := h.agent
	a.startWorker(func() {
		for _, wait := range []time.Duration{0, 30 * time.Second, 2 * time.Minute}[first:] {
			select {
			case <-a.life.ctx.Done():
				return
			case <-time.After(wait):
			}
			ctx, cancel := context.WithTimeout(a.life.ctx, dnsRewriteVerifyTimeout)
			err := h.rewrites.Rebuild(ctx)
			cancel()
			if err == nil {
				return
			}
			observeLog("dns rewrites rebuild: " + err.Error())
		}
	})
}

func (h *observeHandler) backfill(ctx context.Context) {
	select {
	case h.archiveSlot <- struct{}{}:
		defer func() { <-h.archiveSlot }()
		c, cancel := context.WithTimeout(ctx, 25*time.Second)
		defer cancel()
		h.health.backfill(c, h.agent.sub.traffic)
	default:
	}
}

func (h *observeHandler) registerGet(mux *http.ServeMux, path string, fn http.HandlerFunc) {
	mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		fn(w, r)
	})
}

func (h *observeHandler) handleExposure(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, (gatewayBridge{h.agent}).exposure(r.Context()))
}

func (h *observeHandler) handleDHCPLedger(w http.ResponseWriter, r *http.Request) {
	gb := gatewayBridge{h.agent}
	secs, err := gb.inventoryUCI(r.Context(), "dhcp")
	writeJSON(w, gb.readLedger(r.Context(), secs, err == nil, true))
}

func (h *observeHandler) handleWANEvents(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, (gatewayBridge{h.agent}).wanEvents(r.Context(), time.Now()))
}

func (h *observeHandler) handleHealth(w http.ResponseWriter, r *http.Request) {
	window := r.URL.Query().Get("window")
	step, _, ok := healthWindow(window)
	if !ok {
		writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "invalid window")
		return
	}
	ttl := 20 * time.Second
	if step >= 3600 {
		ttl = time.Minute
	}
	if step > 3600 {
		ttl = 5 * time.Minute
	}
	now := time.Now()
	h.health.mu.Lock()
	hit, cached := h.health.cache[window]
	h.health.mu.Unlock()
	if !cached || now.Sub(hit.at) > ttl {
		if step > 3600 {
			h.backfill(r.Context())
			if r.Context().Err() != nil {
				return
			}
		}
		var radio []RadioHistoryPoint
		if h.agent.sub.radioHistory != nil && step <= 3600 {
			radio = h.agent.sub.radioHistory.Snapshot()
		}
		hit = healthCached{at: now}
		hit.payload, _ = json.Marshal(map[string]any{"ok": true, "window": window, "stepSec": step,
			"quality": h.health.quality(now, window), "now": now.Unix(), "points": h.health.Series(now, window, h.agent.sub.traffic, radio)})
		h.health.mu.Lock()
		h.health.cache[window] = hit
		h.health.mu.Unlock()
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_, _ = w.Write(hit.payload)
}

func (h *observeHandler) handleOverview(w http.ResponseWriter, r *http.Request) {
	a := h.agent
	now := time.Now()
	h.backfill(r.Context())
	out := map[string]any{"ok": true, "pings": h.pinger.View(a.life.ctx, now), "pingIntervalSec": int(healthPingInterval / time.Second)}
	if month := h.health.Month(now, a.sub.traffic); month != nil {
		out["month"] = month
	}
	a.wireless.mu.Lock()
	radios := append([]RadioTelemetry(nil), a.wireless.cachedRadios...)
	a.wireless.mu.Unlock()
	wifi := make([]map[string]any, 0, len(radios))
	seen := map[string]bool{}
	for _, rd := range radios {
		if rd.WidthMHz > 0 && !seen[rd.Band] {
			seen[rd.Band] = true
			wifi = append(wifi, map[string]any{"band": rd.Band, "channel": rd.Channel, "widthMhz": rd.WidthMHz})
		}
	}
	if len(wifi) > 0 {
		out["wifi"] = wifi
	}
	if observeCakeStatus != nil {
		if v := observeCakeStatus(a); v != nil {
			out["cake"] = v
		}
	}
	if observeActiveControls != nil {
		if v := observeActiveControls(a); v != nil {
			out["controls"] = v
		}
	}
	writeJSON(w, out)
}

func (h *observeHandler) handleDNSQueries(w http.ResponseWriter, r *http.Request) {
	a := h.agent
	if a.sub.traffic == nil || a.sub.traffic.direct == nil {
		writeAPIError(w, http.StatusServiceUnavailable, httpx.CodeServiceUnavailable, "unavailable")
		return
	}
	obs := a.sub.traffic.direct.dnsObs
	now := time.Now()
	obs.Watch(now)
	after, _ := strconv.ParseUint(r.URL.Query().Get("after"), 10, 64)
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	events, next, dropped, gaps := obs.Page(after, limit)
	// Outbound evidence comes from live Mihomo connections, not from the DNS log.
	type egress struct {
		Egress, Rule string
		Proxy        bool
	}
	flows := map[string]egress{}
	for _, f := range a.sub.traffic.LatestSummary().Flows {
		if f.Host != "" {
			flows[f.SourceIP+"|"+strings.ToLower(f.Host)] = egress{f.Egress, f.Rule, f.IsProxy}
		}
	}
	type row struct {
		DNSQueryEvent
		Egress  string `json:"egress,omitempty"`
		Rule    string `json:"rule,omitempty"`
		IsProxy *bool  `json:"isProxy,omitempty"`
	}
	rows := make([]row, len(events))
	for i, ev := range events {
		rows[i].DNSQueryEvent = ev
		if f, ok := flows[ev.Client+"|"+ev.Name]; ok {
			proxy := f.Proxy
			rows[i].Egress, rows[i].Rule, rows[i].IsProxy = f.Egress, f.Rule, &proxy
		}
	}
	dh := a.sub.traffic.direct.Health()
	writeJSON(w, map[string]any{"ok": true, "seq": next, "events": rows, "dropped": dropped, "gaps": gaps,
		"stats": obs.Stats(now), "log": map[string]any{"bytes": dh.DNSLogBytes, "capBytes": dh.DNSLogCapBytes,
			"truncations": dh.TruncateCount, "foreignTruncations": dh.ForeignTruncates, "lastForeignAt": dh.LastForeignAt,
			"missing": dh.DNSLogMissing, "error": dh.LastDNSErr}})
}

func (h *observeHandler) handleTopologyEvents(w http.ResponseWriter, r *http.Request) {
	a := h.agent
	if a.sub.audit == nil {
		writeAPIError(w, http.StatusServiceUnavailable, httpx.CodeServiceUnavailable, "unavailable")
		return
	}
	hours, _ := strconv.Atoi(r.URL.Query().Get("hours"))
	if hours <= 0 || hours > 7*24 {
		hours = 24
	}
	events, _ := a.sub.audit.QueryEvents("", "", time.Now().Add(-time.Duration(hours)*time.Hour).Unix(), 400)
	writeJSON(w, map[string]any{"ok": true, "hours": hours, "events": events, "truncated": len(events) >= 400})
}

func (h *observeHandler) writeRewriteView(w http.ResponseWriter, entries []DNSRewrite, pending bool) {
	known, filtered := dnsmasqFiltersAAAA()
	out := map[string]any{"ok": true, "entries": entries, "writable": h.rewrites.writable && !pending, "max": dnsRewriteMax,
		"protected": protectedRewriteDomains, "mihomoSync": h.mihomoSync}
	if pending {
		out["pending"] = true // a change is still waiting to be rolled back
	}
	if known {
		out["aaaaFiltered"] = filtered
	}
	// Clients redirected to Mihomo DNS see a rewrite only after the mixin carries it.
	// The field is absent when the mixin cannot be read or compared.
	if !pending && h.router && !safeops.Installed(nil).HasPending() {
		if mixin, err := safeops.Read("/etc/nikki/mixin.yaml", safeops.MaxConfig); err == nil {
			if want, e := renderMixinRewrites(mixin, entries); e == nil {
				out["mihomoSynced"] = string(want) == string(mixin)
			}
		}
	}
	writeJSON(w, out)
}

func dnsRewriteChangeUserMsg(err error) (string, bool) {
	msg := err.Error()
	switch msg {
	case "域名无效", "IPv4 地址无效", "IPv6 地址无效", "至少填写一个地址", "记录不存在", "本地解析记录损坏":
		return msg, true
	}
	if strings.HasPrefix(msg, "最多 ") && strings.HasSuffix(msg, " 条") {
		return msg, true
	}
	return "", false
}

func mixinRewriteUserMsg(err error) (string, bool) {
	switch err.Error() {
	case "mixin 已有手写 hosts，需人工合并",
		"mixin 有多个 fake-ip-filter，需人工处理",
		"mixin 标记不完整",
		"mixin 缺少 dns.fake-ip-filter，需人工处理",
		"mixin 的 fake-ip-filter 为行内写法，需人工合并":
		return err.Error(), true
	default:
		return "", false
	}
}

func (h *observeHandler) handleDNSRewrites(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		entries, pending, err := h.rewrites.View()
		if err != nil {
			log.Printf("observe: dns rewrites view failed: %v", err)
			writeAPIError(w, http.StatusInternalServerError, httpx.CodeInternalError, "读取本地解析记录失败")
			return
		}
		h.writeRewriteView(w, entries, pending)
	case http.MethodPost:
		h.handleDNSRewritesPost(w, r)
	default:
		writeAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
	}
}

func (h *observeHandler) handleDNSRewritesPost(w http.ResponseWriter, r *http.Request) {
	a := h.agent
	var body struct {
		Action string `json:"action"`
		DNSRewrite
	}
	if err := decodeJSONBody(w, r, &body, 4096); err != nil {
		writeDecodeJSONError(w, err, "bad request")
		return
	}
	if body.Action != "set" && body.Action != "delete" {
		writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "bad request")
		return
	}
	// The gateway confirms each change: one token, one action, one name.
	domain, derr := normalizeRewriteDomain(body.Domain)
	if derr != nil {
		writeAPIError(w, http.StatusBadRequest, httpx.CodeInvalidDomain, "域名无效")
		return
	}
	if !h.rewrites.writable {
		writeAPIError(w, http.StatusServiceUnavailable, httpx.CodeRewritesClosed, "本地解析写入尚未开放")
		return
	}
	if !a.confirmed(r, "dns.rewrite", body.Action+":"+domain) {
		writeAPIError(w, http.StatusPreconditionRequired, httpx.CodeConfirmRequired, "需要确认")
		return
	}
	// Long enough for a failed check and the rollback check after it.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 2*dnsRewriteVerifyTimeout)
	defer cancel()
	entries, err := h.rewrites.Change(ctx, body.DNSRewrite, body.Action == "delete", time.Now())
	switch {
	case err == nil:
		h.writeRewriteView(w, entries, false)
	case errors.Is(err, errRewriteClosed):
		writeAPIError(w, http.StatusServiceUnavailable, httpx.CodeRewritesClosed, "本地解析写入尚未开放")
	case errors.Is(err, errRewriteProtected):
		writeAPIError(w, http.StatusForbidden, httpx.CodeProtectedDomain, "管理域名不可改写")
	case errors.Is(err, errRewriteRolled):
		log.Printf("observe: dns rewrite rolled back: %v", err)
		writeAPIError(w, http.StatusBadGateway, httpx.CodeRewriteRolledBack, "解析变更失败，已还原")
	case errors.Is(err, errRewritePending):
		if err != errRewritePending && a.life.ctx != nil {
			h.recoverDNS(1)
		}
		log.Printf("observe: dns rewrite pending: %v", err)
		writeAPIError(w, http.StatusConflict, httpx.CodeRewritePending, "上一次变更尚未恢复")
	default:
		if msg, ok := dnsRewriteChangeUserMsg(err); ok {
			writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, msg)
			return
		}
		log.Printf("observe: dns rewrite change failed: %v", err)
		writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "本地解析变更失败")
	}
}

func (h *observeHandler) handleNikkiDNSRewrites(w http.ResponseWriter, r *http.Request) {
	a := h.agent
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
		return
	}
	if !h.mihomoSync {
		writeAPIError(w, http.StatusServiceUnavailable, httpx.CodeServiceUnavailable, "代理 DNS 同步尚未开放")
		return
	}
	entries, pending, err := h.rewrites.View()
	if err != nil {
		log.Printf("observe: nikki dns rewrites view failed: %v", err)
		writeAPIError(w, http.StatusInternalServerError, httpx.CodeInternalError, "读取本地解析记录失败")
		return
	}
	if pending {
		writeAPIError(w, http.StatusConflict, httpx.CodeRewritePending, "上一次变更尚未恢复")
		return
	}
	a.ops.nikkiMu.Lock()
	defer a.ops.nikkiMu.Unlock()
	cur, err := safeops.Read("/etc/nikki/mixin.yaml", safeops.MaxConfig)
	if err != nil {
		log.Printf("observe: read nikki mixin failed: %v", err)
		writeAPIError(w, http.StatusInternalServerError, httpx.CodeInternalError, "无法读取 Nikki 配置")
		return
	}
	next, err := renderMixinRewrites(cur, entries)
	if err != nil {
		if msg, ok := mixinRewriteUserMsg(err); ok {
			writeAPIError(w, http.StatusConflict, httpx.CodeConflict, msg)
			return
		}
		log.Printf("observe: render mixin rewrites failed: %v", err)
		writeAPIError(w, http.StatusConflict, httpx.CodeConflict, "Nikki mixin 格式不兼容，需人工处理")
		return
	}
	if string(next) == string(cur) {
		writeJSON(w, map[string]any{"ok": true, "unchanged": true})
		return
	}
	svc := safeops.Service{Name: "nikki"}
	(opsBridge{a}).stageConfig(w, r, svc, svc, cur, next)
}

func observeLog(msg string) {
	if len(msg) > 300 {
		msg = msg[:300]
	}
	log.Printf("observe: %s", msg)
}
