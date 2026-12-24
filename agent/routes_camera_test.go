package main

import (
	"encoding/json"
	"homelab-agent/internal/auth"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCameraStream(t *testing.T) {
	installTestSite(t)
	dir := t.TempDir()
	a := &Agent{}
	a.life.cfg.DataDir, a.life.cfg.GatewaySSH = dir, "gateway"
	const mac = "02:00:00:00:00:AB"
	const source = "rtsp://user:fake%23password@192.0.2.11:554/stream1"
	write := func(name, data string, mode os.FileMode) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(data), mode); err != nil {
			t.Fatal(err)
		}
	}
	write("cameras.txt", source+"\nrtsp://example.org/stream1\nrtsp://192.0.2.1/a\nrtsp://192.0.2.12:123/a\nrtsp://192.0.2.14/'\n", 0600)
	if got := a.cameraSources(); len(got) != 1 || got["192.0.2.11"] != source {
		t.Fatal("unexpected camera allowlist")
	}
	g := &gatewaySample{Neighbors: "192.0.2.11 lladdr " + mac + " REACHABLE", bindings: a.parseGatewayBindings(mac + " - 192.0.2.11 - Camera")}
	a.cache.gateway.Store(g)
	a.cache.cachedClients = a.readClients(nil)
	data, _ := json.Marshal(a.cache.cachedClients)
	if !strings.Contains(string(data), `"cameraStream":true`) || strings.Contains(string(data), "password") {
		t.Fatal("expected only the camera flag in telemetry")
	}
	mux := http.NewServeMux()
	(devicesRoutes{a}).register(mux)
	request := func(token, id string, want int) {
		t.Helper()
		r := httptest.NewRequest("GET", "/api/v1/cameras/stream?mac="+id, nil)
		r.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: token})
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != want || strings.Contains(w.Body.String(), "password") {
			t.Fatalf("unexpected camera response, status %d", w.Code)
		}
		if want == 200 && (w.Body.String() != "ftypmoovmoofmdat" || w.Header().Get("Content-Type") != "video/mp4") {
			t.Fatal("missing frame")
		}
	}
	request("", mac, 401)
	cfg, err := auth.BuildConfig("TestSecret!2026", nil)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(cfg)
	write("auth.json", string(raw), 0600)
	a.sub.auth = newAuthManager(dir)
	token, err := auth.LocalSessionToken(filepath.Join(dir, "auth.json"), time.Now())
	if err != nil {
		t.Fatal(err)
	}
	request("", mac, 401)
	request(token, "192.0.2.11", 404)
	sub := httptest.NewRequest("GET", "/api/v1/cameras/stream?mac="+mac+"&sub=1", nil)
	sub.AddCookie(&http.Cookie{Name: auth.SessionCookieName, Value: token})
	if got, status := a.cameraSource(sub); status != 200 || got != strings.TrimSuffix(source, "1")+"2" {
		t.Fatal("secondary stream did not use the configured camera")
	}
	write("ffmpeg", `#!/bin/sh
case "$*" in *rtsp*) exit 1;; esac
case "$*" in *"-c:v copy"*) ;; *) exit 1;; esac
grep -q 'fake%23password' || exit 1
printf ftypmoovmoofmdat
`, 0700)
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	request(token, mac, 200)
	g.bindings = a.parseGatewayBindings(mac + " - 192.0.2.12 - Camera")
	request(token, mac, 404)
	if a.readClients(nil)[0].CameraStream {
		t.Fatal("camera followed an address change")
	}
	if err := os.Chmod(filepath.Join(dir, "cameras.txt"), 0644); err != nil || len(a.cameraSources()) != 0 {
		t.Fatal("unsafe permissions")
	}
}
