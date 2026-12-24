package main

import (
	"homelab-agent/internal/httpx"
	"homelab-agent/internal/safeops"
	"net/http"
	"strings"
	"time"
)

type toolsRoutes struct{ a *Agent }

// Phase 3: Docker and storage detail, kernel troubleshooting, audit trail.
// Every read is on demand, every heavy job has one slot and its own cgroup.
func (h toolsRoutes) register(mux *http.ServeMux) {
	a := h.a
	db := dockerBridge{a}
	hw := hwBridge{a}
	ob := opsBridge{a}
	(auditRoutes{a}).register(mux)
	(timelineRoutes{a}).register(mux)
	mux.HandleFunc("/api/v1/tools/docker/logs/stream", db.handleDockerLogStream)
	mux.HandleFunc("/api/v1/tools/docker/history", db.handleDockerHistory)
	mux.HandleFunc("/api/v1/tools/docker/inspect", db.handleDockerInspect)
	if a.life.cfg.GatewaySSH != "" {
		return
	}
	mux.HandleFunc("/api/v1/tools/storage/usage", hw.handleUsage)
	mux.HandleFunc("/api/v1/tools/storage/wake", hw.handleDiskWake)
	mux.HandleFunc("/api/v1/tools/storage/smart", hw.handleSmart)
	mux.HandleFunc("/api/v1/tools/storage/samba", ob.handleSambaSessions)
	mux.HandleFunc("/api/v1/tools/confirm", h.handleConfirm)
	mux.HandleFunc("/api/v1/tools/caddy/routes", db.handleCaddyRoutes)
	mux.HandleFunc("/api/v1/tools/snapshots", ob.handleSnapshots)
	mux.HandleFunc("/api/v1/system/config-restore", ob.handleSnapshotRestore)
	mux.HandleFunc("/api/v1/tools/conntrack", ob.handleConntrack)
	mux.HandleFunc("/api/v1/tools/capture", ob.handleCapture)
	mux.HandleFunc("/api/v1/tools/traceroute/stream", ob.handleTraceroute)
	mux.HandleFunc("/api/v1/tools/mdns", ob.handleMDNS)
}

func (h toolsRoutes) handleConfirm(w http.ResponseWriter, r *http.Request) {
	a := h.a
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
		return
	}
	var body struct {
		Op       string   `json:"op"`
		Target   string   `json:"target"`
		Schedule string   `json:"schedule,omitempty"`
		Command  string   `json:"command,omitempty"`
		Root     string   `json:"root,omitempty"`
		Dir      string   `json:"dir,omitempty"`
		Names    []string `json:"names,omitempty"`
	}
	if err := decodeJSONBody(w, r, &body, 8192); err != nil {
		writeDecodeJSONError(w, err, "bad json")
		return
	}
	target := body.Target
	if body.Op == "cron.write" {
		if strings.TrimSpace(body.Schedule) != "" || strings.TrimSpace(body.Command) != "" {
			if strings.TrimSpace(body.Schedule) == "" || strings.TrimSpace(body.Command) == "" {
				writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "缺少计划表达式或执行命令")
				return
			}
			computed := cronCreateTarget(body.Schedule, body.Command)
			if target != "" && target != "create" && target != computed {
				writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "计划任务确认目标不匹配")
				return
			}
			target = computed
		} else if strings.HasPrefix(target, "create:") && !isValidCronCreateTarget(target) {
			writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "计划任务确认目标必须绑定命令摘要")
			return
		}
	} else if body.Op == "drive-delete" && strings.TrimSpace(body.Root) != "" && len(body.Names) > 0 {
		computed := driveDeleteTarget(body.Root, body.Dir, body.Names)
		if target != "" && target != computed {
			writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "删除目标不匹配")
			return
		}
		target = computed
	}
	token, ok := a.toolbox().confirm.issue(body.Op, target, requestClientIP(r), time.Now())
	if !ok {
		writeAPIError(w, http.StatusBadRequest, httpx.CodeBadRequest, "无效操作")
		return
	}
	resp := map[string]any{
		"token":       token,
		"notBeforeMs": int(confirmMinAge / time.Millisecond),
		"expiresIn":   int(confirmTTL / time.Second),
		"op":          body.Op,
		"target":      target,
	}
	if body.Op == "cron.write" && strings.TrimSpace(body.Command) != "" {
		resp["schedule"] = strings.TrimSpace(body.Schedule)
		resp["command"] = strings.TrimSpace(body.Command)
	}
	writeJSON(w, resp)
}

// Piggybacks on the existing background probe: one sysfs read, one stat.
func (h toolsRoutes) toolsTick(dockers []DockerTelemetry) {
	hwBridge(h).sampleDiskWake()
	h.watchSafeops()
	if dockers != nil {
		dockerBridge(h).auditContainerHealth(dockers)
	}
}

func (h toolsRoutes) noteSafeopsPending(id, name string) {
	t := h.a.toolbox()
	t.safeops.mu.Lock()
	t.safeops.pendingID, t.safeops.pendingName = id, name
	t.safeops.mu.Unlock()
}

func (h toolsRoutes) watchSafeops() {
	if !installedRouter {
		return
	}
	t := h.a.toolbox()
	store := safeops.Installed(nil)
	w := &t.safeops
	w.mu.Lock()
	defer w.mu.Unlock()
	if store.HasPending() {
		if p, err := store.Pending(); err == nil {
			w.pendingID, w.pendingName = p.ID, p.Name
		}
		return
	}
	if w.pendingID != "" && w.pendingID != w.settled {
		h.a.recordAudit("safeops", "warn", "待确认记录已结束，请核对配置与服务状态", map[string]string{"config": w.pendingName, "id": w.pendingID})
	}
	w.pendingID, w.pendingName = "", ""
}
