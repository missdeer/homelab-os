package main

import (
	"context"
	"homelab-agent/internal/httpx"
	"homelab-agent/internal/safeops"
	"log"
	"net"
	"net/http"
	"net/netip"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"
)

type devicesRoutes struct{ a *Agent }

func (h devicesRoutes) register(mux *http.ServeMux) {
	a := h.a
	mux.HandleFunc("/api/v1/clients/alias", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
			return
		}
		var body struct {
			MAC   string `json:"mac"`
			Alias string `json:"alias"`
		}
		if err := decodeJSONBody(w, r, &body, 4096); err != nil {
			writeDecodeJSONError(w, err, "bad json")
			return
		}
		if body.MAC == "" {
			writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "bad json")
			return
		}
		key := strings.ToUpper(body.MAC)
		aliasVal := strings.TrimSpace(body.Alias)
		if saveErr := a.setClientAlias(key, aliasVal); saveErr != nil {
			log.Printf("devices: save alias for %s failed: %v", key, saveErr)
			writeAPIError(w, http.StatusInternalServerError, httpx.CodeInternalError, "保存别名失败")
			return
		}
		a.recordAudit("operation", "info", "修改设备别名", map[string]string{
			"mac":    key,
			"alias":  aliasVal,
			"client": clientIP(r),
		})
		a.publishTelemetryOnce()
		writeJSON(w, map[string]any{"ok": true})
	})

	if a.life.cfg.GatewaySSH == "" {
		h.registerStaticDHCP(mux, safeops.Read)
	} else {
		h.registerCameraStream(mux)
	}
}
func (h devicesRoutes) registerStaticDHCP(mux *http.ServeMux, readConfig func(string, int64) ([]byte, error)) {
	a := h.a
	mux.HandleFunc("/api/v1/dhcp/static", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
			return
		}
		var body struct {
			MAC  string `json:"mac"`
			IP   string `json:"ip"`
			Name string `json:"name"`
			Pin  bool   `json:"pin"`
		}
		if err := decodeJSONBody(w, r, &body, 4096); err != nil {
			writeDecodeJSONError(w, err, "invalid mac")
			return
		}
		if !macRegex.MatchString(body.MAC) {
			writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "invalid mac")
			return
		}
		targetIP := strings.TrimSpace(body.IP)
		if body.Pin {
			// Dotted IPv4 only: a mapped IPv6 spelling would miss the ledger and reach UCI as written.
			addr, perr := netip.ParseAddr(targetIP)
			site := a.siteConfig()
			if perr != nil || !addr.Is4() || !site.IsLANHostIP(net.IP(addr.AsSlice())) {
				msg := "invalid LAN ipv4 (must be a usable private LAN host address)"
				if site.LANSubnet != "" {
					msg = "invalid LAN ipv4 (must be a usable host in " + site.LANSubnet + ")"
				}
				writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, msg)
				return
			}
			targetIP = addr.String()
		}
		mac := strings.ToUpper(body.MAC)

		a.ops.uciMu.Lock()
		defer a.ops.uciMu.Unlock()

		origDhcp, snapErr := readConfig("/etc/config/dhcp", safeops.MaxConfig)
		if snapErr != nil || len(origDhcp) == 0 {
			writeAPIError(w, http.StatusInternalServerError, httpx.CodeInternalError, "failed to snapshot /etc/config/dhcp before mutation")
			return
		}
		g := gatewayBridge{a}
		secs, err := g.inventoryUCI(r.Context(), "dhcp")
		if err != nil {
			writeAPIError(w, http.StatusServiceUnavailable, httpx.CodeServiceUnavailable, "DHCP 配置读取失败")
			return
		}
		if body.Pin {
			ledger := g.readLedger(r.Context(), secs, true, false)
			if code, msg := ledger.checkPin(targetIP, mac); code != 0 {
				writeAPIError(w, code, apiErrorCodeForStatus(code), msg)
				return
			}
		}
		var delSecs []string
		sec := "pin_" + strings.ToLower(strings.ReplaceAll(mac, ":", ""))
		for _, s := range secs {
			macs := strings.Fields(strings.ToUpper(s.options["mac"]))
			owns := s.kind == "host" && slices.Contains(macs, mac)
			if owns && len(macs) > 1 || s.id == sec && !owns && body.Pin {
				writeAPIError(w, http.StatusConflict, httpx.CodeConflict, "静态地址配置冲突")
				return
			}
			if owns {
				delSecs = append(delSecs, s.id)
			}
		}
		sort.Strings(delSecs)
		var ops [][]string
		for _, sec := range delSecs {
			ops = append(ops, []string{"delete", "dhcp." + sec})
		}
		if body.Pin {
			safeName := regexp.MustCompile(`[^A-Za-z0-9_-]`).ReplaceAllString(body.Name, "")
			if safeName == "" {
				safeName = sec
			}
			ops = append(ops, [][]string{
				{"set", "dhcp." + sec + "=host"},
				{"set", "dhcp." + sec + ".name=" + safeName},
				{"set", "dhcp." + sec + ".mac=" + mac},
				{"set", "dhcp." + sec + ".ip=" + targetIP},
			}...)
		}
		if len(ops) == 0 {
			writeJSON(w, map[string]any{"ok": true})
			return
		}
		if !cleanUCI("dhcp") {
			writeAPIError(w, http.StatusConflict, httpx.CodeConflict, "存在未提交的 DHCP 配置")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 6*time.Second)
		defer cancel()
		after, err := stageUCI(ctx, "dhcp", origDhcp, ops)
		if err != nil {
			writeAPIError(w, http.StatusInternalServerError, httpx.CodeInternalError, "DHCP 预检失败")
			return
		}
		summary := "解除 DHCP 静态绑定"
		if body.Pin {
			summary = "设置 DHCP 静态绑定 " + targetIP
		}
		a.recordAudit("operation", "notice", summary, map[string]string{
			"mac":    mac,
			"ip":     targetIP,
			"client": clientIP(r),
		})
		svc := safeops.Service{Name: "dhcp"}
		(opsBridge{a}).stageConfig(w, r, svc, svc, origDhcp, after)
	})
}
