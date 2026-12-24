package main

import (
	"errors"
	"fmt"
	gw "homelab-agent/internal/gateway"
	"homelab-agent/internal/httpx"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type speedRoutes struct{ a *Agent }

func (h speedRoutes) register(mux *http.ServeMux) {
	mux.HandleFunc("/api/v1/lan-speed/ping", h.handleLANSpeedPing)
	mux.HandleFunc("/api/v1/lan-speed/down", h.handleLANSpeedDown)
	mux.HandleFunc("/api/v1/lan-speed/up", h.handleLANSpeedUp)
	mux.HandleFunc("/api/v1/speedtest", h.handleWANSpeedtest)
	if h.a.life.cfg.GatewaySSH == "" {
		mux.HandleFunc("/api/v1/proxy-speedtest", h.handleProxySpeedtest)
	}
}

func (h speedRoutes) handleLANSpeedPing(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
		return
	}
	w.Header().Set("Cache-Control", "no-store, no-transform")
	w.WriteHeader(http.StatusNoContent)
}

func (h speedRoutes) handleLANSpeedDown(w http.ResponseWriter, r *http.Request) {
	a := h.a
	if r.Method != http.MethodGet {
		writeAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
		return
	}
	select {
	case a.ops.lanSpeedSem <- struct{}{}:
		defer func() { <-a.ops.lanSpeedSem }()
	default:
		writeAPIError(w, http.StatusTooManyRequests, httpx.CodeBusy, "too many concurrent speedtests")
		return
	}
	bytesParam, _ := strconv.Atoi(r.URL.Query().Get("bytes"))
	if bytesParam <= 0 {
		bytesParam = 32 * 1024 * 1024
	}
	if bytesParam > 64*1024*1024 {
		bytesParam = 64 * 1024 * 1024
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Cache-Control", "no-store, no-transform")
	w.Header().Set("Content-Length", strconv.Itoa(bytesParam))
	rem := bytesParam
	for rem > 0 {
		select {
		case <-r.Context().Done():
			return
		default:
		}
		n := len(lanSpeedChunk)
		if rem < n {
			n = rem
		}
		if _, err := w.Write(lanSpeedChunk[:n]); err != nil {
			return
		}
		rem -= n
	}
}

func (h speedRoutes) handleLANSpeedUp(w http.ResponseWriter, r *http.Request) {
	a := h.a
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
		return
	}
	extendUploadReadDeadline(w, r)
	select {
	case a.ops.lanSpeedSem <- struct{}{}:
		defer func() { <-a.ops.lanSpeedSem }()
	default:
		writeAPIError(w, http.StatusTooManyRequests, httpx.CodeBusy, "too many concurrent speedtests")
		return
	}
	start := time.Now()
	n, copyErr := io.Copy(io.Discard, io.LimitReader(r.Body, 64*1024*1024))
	if copyErr != nil {
		writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "upload stream interrupted")
		return
	}
	dur := time.Since(start).Seconds()
	mbps := 0.0
	if dur > 0.005 {
		mbps = round1(float64(n) * 8.0 / 1e6 / dur)
	}
	writeJSON(w, map[string]any{"ok": true, "bytes": n, "seconds": round2(dur), "mbps": mbps})
}

func (h speedRoutes) handleWANSpeedtest(w http.ResponseWriter, r *http.Request) {
	a := h.a
	if r.Method == http.MethodGet {
		writeJSON(w, loadSpeedTest(a))
		return
	}
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
		return
	}
	res, _, err := (gatewayBridge{a}).runWAN(r.Context(), nil)
	if err != nil {
		log.Printf("speed: wan speedtest failed: %v", err)
		code, msg := httpx.CodeServiceUnavailable, "外网测速未完成，请稍后重试"
		if strings.Contains(err.Error(), "正在进行中") {
			code, msg = httpx.CodeBusy, "已有测速或探测正在进行中，请稍候"
		}
		writeJSONStatus(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "code": code, "error": msg, "last": res})
		return
	}
	writeJSON(w, res)
}

func (h speedRoutes) handleProxySpeedtest(w http.ResponseWriter, r *http.Request) {
	a := h.a
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
		return
	}
	var body struct {
		Node  string `json:"node"`
		Group string `json:"group"`
	}
	if err := decodeJSONBody(w, r, &body, 4096); err != nil {
		writeDecodeJSONError(w, err, "missing node")
		return
	}
	target := strings.TrimSpace(body.Node)
	if target == "" {
		writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "missing node")
		return
	}
	select {
	case a.ops.proxyTestSem <- struct{}{}:
		defer func() { <-a.ops.proxyTestSem }()
	case <-r.Context().Done():
		return
	}

	speedGroup := a.siteConfig().SpeedTest.ProxyGroup
	sh := streamsRoutes{a}
	resolvedLeaf, speedTarget, prevSel := sh.resolveProxySpeedTarget(target, speedGroup)
	latencyMs, aborted := sh.measureProxyLatency(r.Context(), resolvedLeaf)
	if aborted {
		return
	}
	latencyOk := latencyMs > 0

	var downRes proxyDownResult
	var upBytes int64
	inSpeedGroup := speedTarget != ""
	if inSpeedGroup {
		if restore, switched := sh.switchSpeedtestGroup(speedGroup, speedTarget, prevSel); switched {
			defer restore()
			proxyURL, proxyErr := readNikkiMixedProxyURL()
			if proxyErr != nil || proxyURL == nil {
				writeJSONStatus(w, http.StatusBadGateway, map[string]any{"ok": false, "error": "无法解析本地 Nikki 代理地址，已中止测速防止误走直连"})
				return
			}
			runRes, runErr := (gatewayBridge{a}).runProxy(r.Context(), gw.ProxyWorkerConfig{
				ProxyURL:   proxyURL.String(),
				Streams:    6,
				SourcePref: "cachefly",
				SkipMeta:   true,
				SkipUpload: true,
			}, nil)
			if r.Context().Err() != nil {
				return
			}
			if runErr != nil {
				log.Printf("speed: proxy speedtest failed: %v", runErr)
				code, msg := httpx.CodeServiceUnavailable, "代理测速未完成，请稍后重试"
				if errors.Is(runErr, gw.ErrProxySpeedBusy) {
					code, msg = httpx.CodeBusy, gw.ErrProxySpeedBusy.Error()
				}
				writeJSONStatus(w, http.StatusServiceUnavailable, map[string]any{"ok": false, "code": code, "error": msg})
				return
			}
			downRes, upBytes = runRes.Down, runRes.Up.TotalBytes
		}
	}

	label := target
	if resolvedLeaf != "" && resolvedLeaf != target {
		label = fmt.Sprintf("%s → %s", target, resolvedLeaf)
	}
	historySaved := false
	if downRes.ThroughputOK {
		srcTag := "cloudflare-proxy"
		if downRes.UsedSource != "" {
			srcTag = downRes.UsedSource + "-proxy"
		}
		if _, herr := a.appendSpeedHistory(SpeedHistoryItem{
			Type:        "proxy",
			DownMbps:    downRes.DownMbps,
			UpMbps:      nil,
			LatencyMs:   float64(latencyMs),
			JitterMs:    0,
			Target:      label,
			Device:      a.siteConfig().GatewayDeviceLabel(),
			Source:      srcTag,
			DownBytes:   downRes.TotalBytes,
			UpBytes:     upBytes,
			DownSamples: downRes.Samples,
		}); herr == nil {
			historySaved = true
		}
	}
	writeJSON(w, map[string]any{
		"ok":           latencyOk || downRes.ThroughputOK,
		"latencyOk":    latencyOk,
		"throughputOk": downRes.ThroughputOK,
		"downloadOk":   downRes.ThroughputOK,
		"uploadOk":     false,
		"historySaved": historySaved,
		"routed":       inSpeedGroup,
		"node":         target,
		"resolvedNode": resolvedLeaf,
		"latencyMs":    latencyMs,
		"downMbps":     downRes.DownMbps,
		"bytes":        downRes.BytesRead,
		"timestamp":    time.Now().In(cstZone).Format("15:04:05"),
	})
}
