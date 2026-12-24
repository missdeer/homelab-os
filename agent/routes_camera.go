package main

import (
	"context"
	"homelab-agent/internal/httpx"
	"homelab-agent/internal/safeops"
	"homelab-agent/internal/sysx"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func (a *Agent) cameraSources() map[string]string {
	path := filepath.Join(a.life.cfg.DataDir, "cameras.txt")
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
		return nil
	}
	raw, err := safeops.Read(path, 8192)
	if err != nil {
		return nil
	}
	sources := make(map[string]string)
	for line := range strings.SplitSeq(string(raw), "\n") {
		line = strings.TrimSpace(line)
		u, err := url.Parse(line)
		if err != nil || u.Scheme != "rtsp" || strings.ContainsAny(line, "'\\\r\x00") ||
			!a.siteConfig().IsLANHostIP(net.ParseIP(u.Hostname())) || (u.Port() != "" && u.Port() != "554") {
			continue
		}
		sources[u.Hostname()] = line
	}
	return sources
}

func (a *Agent) cameraSource(r *http.Request) (string, int) {
	dec := a.sub.auth.mgr().Evaluate(r, (authBridge{a}).deps())
	if !dec.AuthEnabled || !dec.Authenticated {
		return "", http.StatusUnauthorized
	}
	mac := strings.ToUpper(r.URL.Query().Get("mac"))
	if gateway := a.cache.gateway.Load(); gateway != nil {
		ip := gateway.bindings[mac].ip
		if source := a.cameraSources()[ip]; source != "" {
			a.cache.mu.RLock()
			defer a.cache.mu.RUnlock()
			for _, c := range a.cache.cachedClients {
				if c.MAC == mac && c.IP == ip && c.CameraStream {
					if r.URL.Query().Get("sub") == "1" {
						if !strings.HasSuffix(source, "/stream1") {
							return "", http.StatusNotFound
						}
						source = strings.TrimSuffix(source, "/stream1") + "/stream2"
					}
					return source, http.StatusOK
				}
			}
		}
	}
	return "", http.StatusNotFound
}

func (h devicesRoutes) registerCameraStream(mux *http.ServeMux) {
	slots := make(chan struct{}, 4)
	mux.HandleFunc("/api/v1/cameras/stream", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store, no-transform")
		if r.Method != http.MethodGet {
			writeAPIError(w, http.StatusMethodNotAllowed, httpx.CodeMethodNotAllowed, "method not allowed")
			return
		}
		source, status := h.a.cameraSource(r)
		if status != http.StatusOK {
			writeAPIError(w, status, apiErrorCodeForStatus(status), "摄像头不可用")
			return
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		default:
			writeAPIError(w, http.StatusServiceUnavailable, httpx.CodeBusy, "摄像头繁忙")
			return
		}
		h.a.streamCamera(w, r, source)
	})
}

func (a *Agent) streamCamera(w http.ResponseWriter, r *http.Request, source string) {
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	cmd := sysx.Command(ctx, "ffmpeg", "-nostdin", "-loglevel", "error",
		"-f", "concat", "-safe", "0", "-protocol_whitelist", "pipe,tcp,rtp", "-threads", "1", "-i", "pipe:0",
		"-map", "0:v:0", "-c:v", "copy", "-map_metadata", "-1", "-f", "mp4",
		"-movflags", "+frag_keyframe+empty_moov+default_base_moof", "-frag_duration", "250000", "-flush_packets", "1", "pipe:1")
	// Feed credentials through stdin so neither process listings nor logs contain the URL.
	cmd.Stdin = strings.NewReader("ffconcat version 1.0\nfile '" + source + "'\noption rtsp_transport tcp\noption timeout 6000000\n")
	out, err := cmd.StdoutPipe()
	if err != nil || cmd.Start() != nil {
		writeAPIError(w, http.StatusBadGateway, httpx.CodeBadGateway, "摄像头不可用")
		return
	}
	defer func() {
		cancel()
		_ = cmd.Wait()
	}()
	w.Header().Set("Content-Type", "video/mp4")
	w.Header().Set("X-Accel-Buffering", "no")
	rc := http.NewResponseController(w)
	idle := time.AfterFunc(15*time.Second, cancel)
	defer idle.Stop()
	buf := make([]byte, 32<<10)
	recheck := time.Now().Add(5 * time.Second)
	for {
		n, err := out.Read(buf)
		if err != nil {
			return
		}
		idle.Reset(15 * time.Second)
		if time.Now().After(recheck) {
			if current, _ := a.cameraSource(r); current != source {
				return
			}
			recheck = time.Now().Add(5 * time.Second)
		}
		_ = rc.SetWriteDeadline(time.Now().Add(5 * time.Second))
		if _, err := w.Write(buf[:n]); err != nil || rc.Flush() != nil {
			return
		}
		_ = rc.SetWriteDeadline(time.Time{})
	}
}
