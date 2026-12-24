package main

import (
	"errors"
	"homelab-agent/internal/httpx"
	"net/http"
	"time"
)

func writeDecodeJSONError(w http.ResponseWriter, err error, msg string) {
	var maxErr *http.MaxBytesError
	if errors.As(err, &maxErr) {
		writeAPIError(w, http.StatusRequestEntityTooLarge, httpx.CodePayloadTooLarge, "请求体超出大小限制")
		return
	}
	if msg == "" {
		msg = "请求参数格式错误"
	}
	writeAPIError(w, http.StatusBadRequest, httpx.CodeInvalidJSON, msg)
}

func apiErrorCodeForStatus(status int) string {
	return httpx.CodeForStatus(status)
}

func (a *Agent) registerRoutes(mux *http.ServeMux) {
	(authBridge{a}).register(mux)
	(statusRoutes{a}).register(mux)
	(dockerRoutes{a}).register(mux)
	(speedRoutes{a}).register(mux)
	(streamsRoutes{a}).register(mux)
	(historyRoutes{a}).register(mux)
	(devicesRoutes{a}).register(mux)
	(reportsRoutes{a}).register(mux)
	(floorplanRoutes{a}).register(mux)
	(toolsRoutes{a}).register(mux)
	(observeRoutes{a}).register(mux)
	(dbBridge{a}).registerDBRoutes(mux)
	(staticRoutes{a}).register(mux)
	if a.life.cfg.GatewaySSH != "" {
		return // Router operations must never target the console host.
	}
	(opsBridge{a}).registerRecovery(mux)
	(proxyRoutes{a}).register(mux)
	(nikkiRoutes{a}).register(mux)
	(lookupRoutes{a}).register(mux)
	(systemRoutes{a}).register(mux)
	(gatewayOpsRoutes{deps: agentGatewayDeps{a}}).register(mux)
	(monitoringRoutes{a}).register(mux)
	(filesRoutes{a}).register(mux)
	(fileWritesRoutes{deps: agentFileWritesDeps{a}}).register(mux)
	(controlRoutes{deps: agentPolicyDeps{a}}).register(mux)
	(opsBridge{a}).registerNotify(mux)
	(hwBridge{a}).registerBluetooth(mux)
	(policy6Routes{deps: agentPolicyDeps{a}}).register(mux)
}
func (a *Agent) routes() http.Handler {
	mux := http.NewServeMux()
	a.registerRoutes(mux)
	wrapped := (opsBridge{a}).networkChanges(gzipMiddleware(mux))
	// Never let slow readers queue unbounded disk work or starve telemetry.
	historySlots, listSlots := make(chan struct{}, 2), make(chan struct{}, 2)
	gatewaySlots := make(chan struct{}, 3)
	return securityMiddleware((authBridge{a}).middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Context().Err() != nil {
			return
		}
		var slots chan struct{}
		switch r.URL.Path {
		case "/api/v1/telemetry":
			a.life.lastUIHit.Store(time.Now().UnixMilli())
		case "/api/v1/gateway/exposure", "/api/v1/dhcp/ledger", "/api/v1/gateway/wan-events":
			slots = gatewaySlots
		case "/api/v1/analytics/traffic", "/api/v1/clients/audit", "/api/v1/security/radar":
			slots = historySlots
		case "/api/v1/files/list":
			slots = listSlots
		}
		if slots != nil {
			select {
			case slots <- struct{}{}:
				defer func() { <-slots }()
			default:
				w.Header().Set("Retry-After", "2")
				writeAPIError(w, http.StatusServiceUnavailable, httpx.CodeBusy, "读取繁忙，请稍后重试")
				return
			}
			rc := http.NewResponseController(w)
			_ = rc.SetWriteDeadline(time.Now().Add(60 * time.Second))
			defer rc.SetWriteDeadline(time.Time{})
		}
		wrapped.ServeHTTP(w, r)
	})))
}
