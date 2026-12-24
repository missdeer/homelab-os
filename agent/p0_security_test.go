package main

import (
	"bytes"
	"context"
	"encoding/json"
	"homelab-agent/internal/config"
	"homelab-agent/internal/safeops"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestHTTPSProxyClients(t *testing.T) {
	site := installTestSite(t)
	site.HTTPSProxyClients = map[string][]string{
		"console.example":  {"fd00:1::7", "203.0.113.7"},
		"unlisted.example": {"fd00:1::7"},
	}
	mw := securityMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Forwarded-Proto") != "https" {
			t.Error("session cookies require HTTPS")
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	for _, tc := range []struct {
		host, peer, forwarded, proto, origin string
		want                                 int
	}{
		{"console.example", "127.0.0.1", "fd00:1::7", "", "https://console.example", 204},
		{"console.example", "127.0.0.1", "192.0.2.3", "https", "https://console.example", 204},
		{"console.example", "127.0.0.1", "fd00:1::7, fd00:1::8", "", "https://console.example", 403},
		{"console.example", "127.0.0.1", "203.0.113.7", "", "https://console.example", 403},
		{"console.example", "127.0.0.1", "", "", "https://console.example", 403},
		{"console.example", "fd00:1::7", "192.0.2.3", "https", "https://console.example", 403},
		{"homelab.example", "127.0.0.1", "fd00:1::7", "https", "https://homelab.example", 403},
		{"unlisted.example", "127.0.0.1", "fd00:1::7", "", "https://unlisted.example", 403},
		{"console.example", "127.0.0.1", "fd00:1::7", "http", "https://console.example", 403},
		{"console.example", "127.0.0.1", "fd00:1::7", "", "http://console.example", 403},
		{"console.example", "127.0.0.1", "fd00:1::7", "", "https://other.example", 403},
	} {
		r := httptest.NewRequest("POST", "/api/v1/auth/login", nil)
		r.Host, r.RemoteAddr = tc.host, net.JoinHostPort(tc.peer, "1234")
		r.Header.Set("Origin", tc.origin)
		r.Header.Set("X-Forwarded-For", tc.forwarded)
		r.Header.Set("X-Forwarded-Proto", tc.proto)
		w := httptest.NewRecorder()
		mw.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Errorf("%+v: got %d %s", tc, w.Code, w.Body.String())
		}
	}
	if isLANClientIP("fd00:1::7", site) {
		t.Error("console client became a LAN device")
	}
}

func TestHTTPSProxySubnets(t *testing.T) {
	site := installTestSite(t)
	if err := json.Unmarshal([]byte(`{
		"httpsProxyClients":{"console.example":["fd00:2::9"]},
		"httpsProxySubnets":{"console.example":["fd00:1::/64","fd00:3::/64"],"homelab.example":[]}
	}`), site); err != nil {
		t.Fatal(err)
	}
	mw := securityMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	for _, tc := range []struct {
		host, peer, forwarded string
		want                  int
	}{
		{"CONSOLE.example:443", "127.0.0.1", "fd00:1::1", 204},
		{"console.example", "::1", "fd00:3::fe", 204},
		{"console.example", "127.0.0.1", "fd00:2::9", 403},
		{"console.example", "127.0.0.1", "fd00:1::1, fd00:4::1", 403},
		{"console.example", "127.0.0.1", "100.64.0.7", 403},
		{"[console.example]", "127.0.0.1", "100.64.0.7", 403},
		{"[console.example:443]", "127.0.0.1", "100.64.0.7", 403},
		{"console.example", "127.0.0.1", "192.0.2.3", 403},
		{"console.example", "127.0.0.1", "127.0.0.1", 403},
		{"console.example", "127.0.0.1", "", 403},
		{"console.example", "fd00:1::1", "fd00:1::1", 403},
		{"homelab.example", "127.0.0.1", "192.0.2.3", 403},
		{"speed.example", "127.0.0.1", "100.64.0.7", 204},
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.Host, r.RemoteAddr = tc.host, net.JoinHostPort(tc.peer, "1234")
		r.Header.Set("X-Forwarded-For", tc.forwarded)
		w := httptest.NewRecorder()
		mw.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Errorf("%+v: got %d %s", tc, w.Code, w.Body.String())
		}
	}
	if isLANClientIP("fd00:1::1", site) {
		t.Error("console subnet became a LAN subnet")
	}
}

func TestSpeedHostLockoutAndRateLimit(t *testing.T) {
	installTestSite(t)
	dir := t.TempDir()
	a := &Agent{life: agentLifecycle{cfg: Config{DataDir: dir, StaticDir: dir}}, sub: agentSubsystems{traffic: NewTrafficCollector(dir)}}
	h := a.routes()

	// GET /api/v1/speed-history is allowed on speed.example
	req := httptest.NewRequest(http.MethodGet, "/api/v1/speed-history", nil)
	req.RemoteAddr = "192.0.2.88:44444"
	req.Host = "speed.example"
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("GET speed-history on speed host: got %d (%s)", w.Code, w.Body.String())
	}

	// POST /api/v1/speed-history is forbidden on speed.example
	req = httptest.NewRequest(http.MethodPost, "/api/v1/speed-history", strings.NewReader(`{"type":"lan","downMbps":500}`))
	req.RemoteAddr = "192.0.2.88:44444"
	req.Host = "speed.example"
	req.Header.Set("Origin", "http://speed.example")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusForbidden {
		t.Fatalf("POST speed-history on speed host: want 403, got %d (%s)", w.Code, w.Body.String())
	}

	// DELETE /api/v1/speed-history is forbidden on speed.example
	req = httptest.NewRequest(http.MethodDelete, "/api/v1/speed-history?all=1", nil)
	req.RemoteAddr = "192.0.2.88:44444"
	req.Host = "speed.example"
	req.Header.Set("Origin", "http://speed.example")
	w = httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusForbidden {
		t.Fatalf("DELETE speed-history on speed host: want 403, got %d (%s)", w.Code, w.Body.String())
	}

	// Rate limit on POST /api/v1/speedtest on unauthenticated speed. host
	mw := securityMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{"ok": true})
	}))
	sendSpeedtest := func(ip string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, "/api/v1/speedtest", nil)
		r.RemoteAddr = ip + ":55555"
		r.Host = "speed.example"
		r.Header.Set("Origin", "http://speed.example")
		rec := httptest.NewRecorder()
		mw.ServeHTTP(rec, r)
		return rec
	}
	if rec := sendSpeedtest("192.0.2.50"); rec.Code != http.StatusOK {
		t.Fatalf("first speedtest from .50: want 200, got %d", rec.Code)
	}
	// Second immediate request from same IP hits per-client 429 with JSON Content-Type
	rec2 := sendSpeedtest("192.0.2.50")
	if rec2.Code != http.StatusTooManyRequests {
		t.Fatalf("second speedtest from .50: want 429, got %d", rec2.Code)
	}
	if !strings.Contains(rec2.Header().Get("Content-Type"), "application/json") || rec2.Header().Get("Retry-After") == "" {
		t.Fatalf("expected json Content-Type and Retry-After on 429, got ct=%q ra=%q", rec2.Header().Get("Content-Type"), rec2.Header().Get("Retry-After"))
	}
	// Global burst across distinct IPs also trips 429 after speedHostGlobalBurst
	if rec := sendSpeedtest("192.0.2.51"); rec.Code != http.StatusOK {
		t.Fatalf("first speedtest from .51: want 200, got %d", rec.Code)
	}
	if rec := sendSpeedtest("192.0.2.52"); rec.Code != http.StatusTooManyRequests {
		t.Fatalf("global burst speedtest from .52: want 429, got %d", rec.Code)
	}
}

func TestAliasesCorruptBackupAndWriteLockout(t *testing.T) {
	dir := t.TempDir()
	aliasPath := filepath.Join(dir, "aliases.json")
	if err := os.WriteFile(aliasPath, []byte(`{corrupt json`), 0o644); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	a := &Agent{life: agentLifecycle{cfg: Config{DataDir: dir}, ctx: ctx, cancel: cancel}, clients: agentClientIdentity{aliases: map[string]string{}}}
	a.loadAliases()

	if !a.clients.aliasesCorrupt.Load() {
		t.Fatal("expected aliasesCorrupt flag to be set after corrupt JSON")
	}
	if _, err := os.Stat(aliasPath); !os.IsNotExist(err) {
		t.Fatalf("expected original corrupt aliases.json to be renamed away, stat err=%v", err)
	}
	backups, err := filepath.Glob(aliasPath + ".corrupt-*")
	if err != nil || len(backups) != 1 {
		t.Fatalf("expected 1 corrupt backup file, got %v (err=%v)", backups, err)
	}
	rawBackup, err := os.ReadFile(backups[0])
	if err != nil || string(rawBackup) != `{corrupt json` {
		t.Fatalf("unexpected backup contents: %q (%v)", string(rawBackup), err)
	}

	// Refuses to silently overwrite corrupted data
	if err := a.setClientAlias("02:00:00:00:01:EE", "MyPhone"); err == nil {
		t.Fatal("expected setClientAlias to refuse overwrite when aliasesCorrupt is set")
	}
	if _, err := os.Stat(aliasPath); !os.IsNotExist(err) {
		t.Fatalf("aliases.json must not be recreated while locked, stat err=%v", err)
	}

	// HTTP endpoint returns 500 with proper application/json Content-Type
	mux := http.NewServeMux()
	(devicesRoutes{a}).register(mux)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/clients/alias", strings.NewReader(`{"mac":"02:00:00:00:01:EE","alias":"Phone"}`))
	req.RemoteAddr = "192.0.2.10:12345"
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 on corrupt alias write, got %d", rec.Code)
	}
	if !strings.Contains(rec.Header().Get("Content-Type"), "application/json") || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("missing JSON headers on 500 response: ct=%q cc=%q", rec.Header().Get("Content-Type"), rec.Header().Get("Cache-Control"))
	}
}

func TestDangerousOpsRequireConfirmAndAudit(t *testing.T) {
	ms := newMockMihomoServer()
	defer ms.srv.Close()
	a := ms.newTestAgent(t)
	mux := http.NewServeMux()
	(systemRoutes{a}).register(mux)
	(nikkiRoutes{a}).register(mux)
	(proxyRoutes{a}).register(mux)
	(toolsRoutes{a}).register(mux)

	post := func(path, body, token string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		req.RemoteAddr = "192.0.2.119:40000"
		if token != "" {
			req.Header.Set("X-HL-Confirm", token)
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	// Unconfirmed dangerous ops must return 428
	for _, tc := range []struct {
		path, body string
	}{
		{"/api/v1/system/reboot", `{}`},
		{"/api/v1/system/wan-reconnect", `{}`},
		{"/api/v1/service", `{"name":"sqm","action":"stop"}`},
		{"/api/v1/service", `{"name":"sqm","action":"restart"}`},
		{"/api/v1/nikki/action", `{"action":"stop"}`},
		{"/api/v1/nikki/action", `{"action":"restart"}`},
		{"/api/v1/mihomo/mode", `{"mode":"direct"}`},
	} {
		rec := post(tc.path, tc.body, "")
		if rec.Code != http.StatusPreconditionRequired {
			t.Fatalf("%s %s without confirm: want 428, got %d (%s)", tc.path, tc.body, rec.Code, rec.Body.String())
		}
	}

	// Confirmed proxy-mode succeeds and records audit
	tok, ok := a.toolbox().confirm.issue("proxy-mode", "direct", "192.0.2.119", time.Now().Add(-time.Second))
	if !ok {
		t.Fatal("failed to issue proxy-mode confirm token")
	}
	if rec := post("/api/v1/mihomo/mode", `{"mode":"direct"}`, tok); rec.Code != http.StatusOK {
		t.Fatalf("confirmed proxy-mode failed: %d %s", rec.Code, rec.Body.String())
	}
	// Proxy select also records audit
	if rec := post("/api/v1/mihomo/select", `{"group":"Core","name":"🇺🇸 US2"}`, ""); rec.Code != http.StatusOK {
		t.Fatalf("proxy select failed: %d %s", rec.Code, rec.Body.String())
	}

	events := drainAudit(a)
	var sawMode, sawSelect bool
	for _, ev := range events {
		if strings.Contains(ev.Summary, "切换代理模式为 direct") {
			sawMode = true
		}
		if strings.Contains(ev.Summary, "切换代理分组") {
			sawSelect = true
		}
	}
	if !sawMode || !sawSelect {
		t.Fatalf("expected proxy mode and select audit entries, got: %+v", events)
	}
}

func TestWriteJSONStatusPreservesHeaders(t *testing.T) {
	rec := httptest.NewRecorder()
	writeJSONStatus(rec, http.StatusConflict, map[string]any{"ok": false, "error": "conflict"})
	if rec.Code != http.StatusConflict {
		t.Fatalf("status=%d", rec.Code)
	}
	if got := rec.Header().Get("Content-Type"); got != "application/json; charset=utf-8" {
		t.Fatalf("Content-Type=%q", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control=%q", got)
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body["ok"] != false {
		t.Fatalf("unexpected body: %s (%v)", rec.Body.String(), err)
	}
}

func TestAutopilotWanOfflineUsesExplicitProbeFlag(t *testing.T) {
	ms := newMockMihomoServer()
	defer ms.srv.Close()
	a := ms.newTestAgent(t)
	ap := a.sub.autopilot
	ap.prober = newMockProber()

	// Case 1: Restored wanHours with wanLatencyMs == 0 and zero wanProbeAt must NOT falsely freeze.
	a.rates.wanLatencyMs = 0
	a.rates.wanProbeAt = time.Time{}
	a.rates.wanProbeOnline = false
	a.rates.wanHours = []WANHour{{Hour: time.Now().UnixMilli() / 3600000, Samples: 10, Online: 10}}
	ap.runCycle(context.Background(), a, false, false, false)
	ap.mu.Lock()
	frozen1 := ap.frozen
	ap.mu.Unlock()
	if frozen1 {
		t.Fatal("autopilot falsely froze when wanProbeAt is zero")
	}

	// Case 2: Explicit online probe with rounded-zero latency must NOT freeze.
	a.rates.wanProbeAt = time.Now()
	a.rates.wanProbeOnline = true
	a.rates.wanLatencyMs = 0
	ap.runCycle(context.Background(), a, false, false, false)
	ap.mu.Lock()
	frozen2 := ap.frozen
	ap.mu.Unlock()
	if frozen2 {
		t.Fatal("autopilot falsely froze when wanProbeOnline is true and latency is 0")
	}

	// Case 3: Explicit offline probe MUST freeze autopilot.
	a.rates.wanProbeAt = time.Now()
	a.rates.wanProbeOnline = false
	ap.runCycle(context.Background(), a, false, false, false)
	ap.mu.Lock()
	frozen3 := ap.frozen
	reason3 := ap.freezeReason
	ap.mu.Unlock()
	if !frozen3 || !strings.Contains(reason3, "WAN") {
		t.Fatalf("expected autopilot freeze on offline WAN probe, got frozen=%v reason=%q", frozen3, reason3)
	}
}

func TestReadCPUTempCDoesNotSubstituteNonCPUSensor(t *testing.T) {
	dir := t.TempDir()
	z0 := filepath.Join(dir, "thermal_zone0")
	if err := os.MkdirAll(z0, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(z0, "type"), []byte("acpitz\n"), 0o644)
	_ = os.WriteFile(filepath.Join(z0, "temp"), []byte("51200\n"), 0o644)

	if got := readCPUTempCPtr(filepath.Join(dir, "thermal_zone*")); got != nil {
		t.Fatalf("expected nil when x86_pkg_temp is absent, got %.1f", *got)
	}

	z1 := filepath.Join(dir, "thermal_zone1")
	if err := os.MkdirAll(z1, 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(z1, "type"), []byte("x86_pkg_temp\n"), 0o644)
	_ = os.WriteFile(filepath.Join(z1, "temp"), []byte("43600\n"), 0o644)

	if got := readCPUTempCPtr(filepath.Join(dir, "thermal_zone*")); got == nil || *got != 43.6 {
		t.Fatalf("expected 43.6 from x86_pkg_temp, got %v", got)
	}
}

func TestEagerAuditWorkerShutdownNoRace(t *testing.T) {
	dir := t.TempDir()
	ctx, cancel := context.WithCancel(context.Background())
	a := &Agent{life: agentLifecycle{cfg: Config{DataDir: dir}, ctx: ctx, cancel: cancel}}
	(opsBridge{a}).startAuditWorker()
	a.recordAudit("operation", "info", "before shutdown", nil)
	cancel()
	// Recording an audit event concurrently with shutdown wait must never panic/race on workers.Add.
	done := make(chan struct{})
	go func() {
		a.life.workers.Wait()
		close(done)
	}()
	a.recordAudit("operation", "info", "during shutdown", nil)
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("audit worker did not exit after cancel")
	}
	_ = bytes.Buffer{}
}

func TestHardenedDriveDenylistReadAndList(t *testing.T) {
	origRoots := allowedDriveRoots
	t.Cleanup(func() { allowedDriveRoots = origRoots })
	tmp := t.TempDir()
	nvme := filepath.Join(tmp, "nvme")
	sata := filepath.Join(tmp, "sata")
	for _, rel := range []string{
		"apps/openlist/data/data.db",
		"apps/openlist/config.json",
		"media/movie.mp4",
		"media/.env",
		"media/secret.db",
		"media/id_rsa",
		"media/config.json",
		"backups/notes.txt",
		"downloads/archive.tar.gz",
	} {
		full := filepath.Join(nvme, rel)
		if err := os.MkdirAll(filepath.Dir(full), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte("payload"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	for _, rel := range []string{".env", ".env.prod", "secret.db", "id_rsa", "id_ed25519", "cert.p12", "config.json", "notes.txt"} {
		full := filepath.Join(sata, rel)
		if err := os.MkdirAll(filepath.Dir(full), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte("payload"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	allowedDriveRoots = []driveFileRoot{
		{ID: "nvme", MountPoint: nvme, Label: "NVMe", Filesystem: "ext4"},
		{ID: "sata", MountPoint: sata, Label: "SATA", Filesystem: "ext4"},
	}

	a := &Agent{life: agentLifecycle{cfg: Config{DataDir: t.TempDir(), StaticDir: t.TempDir()}}}
	mux := http.NewServeMux()
	(filesRoutes{a}).register(mux)
	get := func(url string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, url, nil)
		r.RemoteAddr = "127.0.0.1:41000"
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}

	for _, blocked := range []string{
		"/api/v1/files/list?root=nvme&path=/apps&hidden=1",
		"/api/v1/files/list?root=nvme&path=/apps/openlist&hidden=1",
		"/api/v1/files/raw?root=nvme&path=/apps/openlist/data/data.db",
		"/api/v1/files/raw?root=nvme&path=/apps/openlist/config.json",
		"/api/v1/files/raw?root=nvme&path=/media/.env",
		"/api/v1/files/raw?root=nvme&path=/media/secret.db",
		"/api/v1/files/raw?root=nvme&path=/media/id_rsa",
		"/api/v1/files/raw?root=nvme&path=/media/config.json",
		"/api/v1/files/raw?root=sata&path=/.env",
		"/api/v1/files/raw?root=sata&path=/secret.db",
		"/api/v1/files/raw?root=sata&path=/id_rsa",
		"/api/v1/files/raw?root=sata&path=/config.json",
	} {
		if rec := get(blocked); rec.Code != http.StatusNotFound {
			t.Fatalf("GET %s: want 404, got %d (%s)", blocked, rec.Code, rec.Body.String())
		}
	}

	// Root listing on nvme hides /apps; /media listing hides secrets while keeping movie.mp4.
	nvmeRootBody := get("/api/v1/files/list?root=nvme&path=/&hidden=1").Body.String()
	if strings.Contains(nvmeRootBody, `"apps"`) {
		t.Fatalf("nvme root list leaked apps: %s", nvmeRootBody)
	}
	mediaBody := get("/api/v1/files/list?root=nvme&path=/media&hidden=1").Body.String()
	for _, hidden := range []string{`".env"`, `"secret.db"`, `"id_rsa"`, `"config.json"`} {
		if strings.Contains(mediaBody, hidden) {
			t.Fatalf("media list leaked %s: %s", hidden, mediaBody)
		}
	}
	if !strings.Contains(mediaBody, `"movie.mp4"`) {
		t.Fatalf("media list missing movie.mp4: %s", mediaBody)
	}

	for _, safe := range []string{
		"/api/v1/files/raw?root=nvme&path=/media/movie.mp4",
		"/api/v1/files/raw?root=nvme&path=/backups/notes.txt",
		"/api/v1/files/raw?root=nvme&path=/downloads/archive.tar.gz",
		"/api/v1/files/raw?root=sata&path=/notes.txt",
	} {
		if rec := get(safe); rec.Code != http.StatusOK {
			t.Fatalf("GET safe %s: want 200, got %d", safe, rec.Code)
		}
	}
}

func TestPortForwardConfirmAndAudit(t *testing.T) {
	prevSite := activeSite()
	site := &config.SiteConfig{GatewayIP: "192.0.2.1", LANSubnet: "192.0.2.0/24", AllowedHosts: []string{"router.example"}}
	site.Normalize()
	setActiveSite(site)
	t.Cleanup(func() { setActiveSite(prevSite) })

	tmp := t.TempDir()
	fwPath := filepath.Join(tmp, "firewall")
	origFW := []byte("config defaults\n\toption input 'ACCEPT'\n")
	if err := os.WriteFile(fwPath, origFW, 0o600); err != nil {
		t.Fatal(err)
	}
	store := &safeops.Store{
		Dir:     filepath.Join(tmp, "safeops"),
		Config:  map[string]string{"firewall": fwPath},
		Boot:    "test-boot-1",
		Elapsed: func() time.Duration { return 10 * time.Second },
		Restore: func(safeops.Service) error { return nil },
	}
	origFWPath, origInstalled, origFactory := firewallConfigPath, configInstalledRouter, configStoreFactory
	origAlive, origReload, origVerify := configGuardianAlive, configGuardianReload, configGuardianVerify
	origUCIRun, origUCIOut := configUCIExecRun, configUCIExecOutput
	t.Cleanup(func() {
		firewallConfigPath, configInstalledRouter, configStoreFactory = origFWPath, origInstalled, origFactory
		configGuardianAlive, configGuardianReload, configGuardianVerify = origAlive, origReload, origVerify
		configUCIExecRun, configUCIExecOutput = origUCIRun, origUCIOut
	})
	firewallConfigPath = fwPath
	configInstalledRouter = func() bool { return true }
	configStoreFactory = func() *safeops.Store { return store }
	configGuardianAlive = func() bool { return true }
	configGuardianReload = func(context.Context, safeops.Service, bool) error { return nil }
	configGuardianVerify = func(string) bool { return true }
	configUCIExecRun = func(context.Context, ...string) error { return nil }
	configUCIExecOutput = func(context.Context, ...string) ([]byte, error) { return nil, nil }

	ms := newMockMihomoServer()
	defer ms.srv.Close()
	a := ms.newTestAgent(t)
	a.toolbox().run = func(_ context.Context, _ toolCmd) ([]byte, error) {
		return []byte("firewall.cfg01=defaults\n"), nil
	}
	mux := http.NewServeMux()
	(gatewayOpsRoutes{deps: agentGatewayDeps{a}}).register(mux)
	(toolsRoutes{a}).register(mux)

	payload := portForwardReq{Action: "create", Name: "WebApp", Proto: "tcp", SrcDport: "8443", DestIP: "192.0.2.20", DestPort: "443"}
	bodyBytes, _ := json.Marshal(payload)
	post := func(body []byte, tok string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, "/api/v1/system/port-forwards", bytes.NewReader(body))
		r.RemoteAddr = "192.0.2.10:50000"
		if tok != "" {
			r.Header.Set("X-HL-Confirm", tok)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}

	// 1. Missing confirm fails with 428 and returns bound target hash.
	rec := post(bodyBytes, "")
	if rec.Code != http.StatusPreconditionRequired {
		t.Fatalf("without confirm: want 428, got %d (%s)", rec.Code, rec.Body.String())
	}
	wantTarget := portForwardConfirmTarget(payload)
	if !strings.Contains(rec.Body.String(), wantTarget) {
		t.Fatalf("expected confirmTarget %q in 428 body, got %s", wantTarget, rec.Body.String())
	}

	// 2. /api/v1/tools/confirm rejects invalid target and accepts hashed rules target.
	badConfirm := httptest.NewRequest(http.MethodPost, "/api/v1/tools/confirm", strings.NewReader(`{"op":"port-forward","target":"create"}`))
	badConfirm.RemoteAddr = "192.0.2.10:50000"
	recBad := httptest.NewRecorder()
	mux.ServeHTTP(recBad, badConfirm)
	if recBad.Code != http.StatusBadRequest {
		t.Fatalf("unhashed port-forward confirm: want 400, got %d", recBad.Code)
	}
	okConfirm := httptest.NewRequest(http.MethodPost, "/api/v1/tools/confirm", strings.NewReader(`{"op":"port-forward","target":"`+wantTarget+`"}`))
	okConfirm.RemoteAddr = "192.0.2.10:50000"
	recOK := httptest.NewRecorder()
	mux.ServeHTTP(recOK, okConfirm)
	if recOK.Code != http.StatusOK {
		t.Fatalf("valid port-forward confirm: want 200, got %d (%s)", recOK.Code, recOK.Body.String())
	}

	// 3. Mismatched rule hash fails with 428.
	tampered := payload
	tampered.DestIP = "192.0.2.99"
	tamperedBytes, _ := json.Marshal(tampered)
	tokMismatch, _ := a.toolbox().confirm.issue("port-forward", wantTarget, "192.0.2.10", time.Now().Add(-time.Second))
	if rec := post(tamperedBytes, tokMismatch); rec.Code != http.StatusPreconditionRequired {
		t.Fatalf("mismatched rule hash: want 428, got %d (%s)", rec.Code, rec.Body.String())
	}

	// 4. Matching confirmation succeeds (202) and writes audit entry.
	tokMatch, ok := a.toolbox().confirm.issue("port-forward", wantTarget, "192.0.2.10", time.Now().Add(-time.Second))
	if !ok {
		t.Fatal("issue port-forward token failed")
	}
	if rec := post(bodyBytes, tokMatch); rec.Code != http.StatusAccepted {
		t.Fatalf("confirmed port-forward: want 202, got %d (%s)", rec.Code, rec.Body.String())
	}
	events := drainAudit(a)
	found := false
	for _, ev := range events {
		if strings.Contains(ev.Summary, "端口转发") && ev.Fields["target"] == wantTarget {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("expected port-forward audit event with target %q, got %+v", wantTarget, events)
	}
}

func TestAutopilotAndFileWritesAudited(t *testing.T) {
	for _, path := range []string{
		"/api/v1/system/port-forwards",
		"/api/v1/autopilot/mode",
		"/api/v1/autopilot/lane-lock",
		"/api/v1/files/delete",
		"/api/v1/files/mkdir",
		"/api/v1/files/move",
		"/api/v1/files/batch-rename",
		"/api/v1/files/upload",
	} {
		if _, ok := auditedWrites[path]; !ok {
			t.Fatalf("auditedWrites missing %s", path)
		}
	}

	origRoots, origRename := allowedDriveRoots, fileRenameNoReplace
	t.Cleanup(func() {
		allowedDriveRoots = origRoots
		fileRenameNoReplace = origRename
	})
	ms := newMockMihomoServer()
	defer ms.srv.Close()
	a := ms.newTestAgent(t)
	sata := t.TempDir()
	allowedDriveRoots = []driveFileRoot{{ID: "sata", MountPoint: sata, Label: "SATA", Filesystem: "ext4"}}
	fileRenameNoReplace = os.Rename

	mux := http.NewServeMux()
	(monitoringRoutes{a}).register(mux)
	(fileWritesRoutes{deps: agentFileWritesDeps{a}}).register(mux)
	post := func(path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		r.RemoteAddr = "192.0.2.11:50000"
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}

	if rec := post("/api/v1/autopilot/mode", `{"mode":"paused"}`); rec.Code != http.StatusOK {
		t.Fatalf("autopilot mode: got %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := post("/api/v1/autopilot/lane-lock", `{"lane":"core","locked":true}`); rec.Code != http.StatusOK {
		t.Fatalf("autopilot lane-lock: got %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := post("/api/v1/files/mkdir", `{"root":"sata","dir":"/","name":"inbox"}`); rec.Code != http.StatusOK {
		t.Fatalf("files mkdir: got %d (%s)", rec.Code, rec.Body.String())
	}
	// Upload a file into /
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	part, err := mw.CreateFormFile("file", "note.txt")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = part.Write([]byte("hello"))
	_ = mw.Close()
	upReq := httptest.NewRequest(http.MethodPost, "/api/v1/files/upload?root=sata&dir=/", &buf)
	upReq.Header.Set("Content-Type", mw.FormDataContentType())
	upReq.RemoteAddr = "192.0.2.11:50000"
	upRec := httptest.NewRecorder()
	mux.ServeHTTP(upRec, upReq)
	if upRec.Code != http.StatusOK {
		t.Fatalf("files upload: got %d (%s)", upRec.Code, upRec.Body.String())
	}
	if rec := post("/api/v1/files/move", `{"root":"sata","fromDir":"/","toDir":"/inbox","names":["note.txt"]}`); rec.Code != http.StatusOK {
		t.Fatalf("files move: got %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := post("/api/v1/files/batch-rename", `{"root":"sata","dir":"/inbox","items":[{"from":"note.txt","to":"renamed.txt"}]}`); rec.Code != http.StatusOK {
		t.Fatalf("files batch-rename: got %d (%s)", rec.Code, rec.Body.String())
	}

	events := drainAudit(a)
	needles := []string{"代理自动切换模式", "代理自动切换线路", "新建文件夹", "上传 1 项文件", "移动 1 项文件", "批量重命名 1 项文件"}
	for _, needle := range needles {
		found := false
		for _, ev := range events {
			if strings.Contains(ev.Summary, needle) {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("missing audit entry containing %q; events=%+v", needle, events)
		}
	}
}

func TestCorruptSiteConfigFailsClosedMiddleware(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "site.json"), []byte(`{broken json`), 0o600); err != nil {
		t.Fatal(err)
	}
	corrupt := config.Load(dir)
	if !corrupt.IsCorrupt() {
		t.Fatal("expected config.Load on broken site.json to set IsCorrupt()=true")
	}
	prev := activeSite()
	setActiveSite(corrupt)
	t.Cleanup(func() { setActiveSite(prev) })

	mw := securityMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{"ok": true})
	}))

	// /api/v1/health remains reachable on GET.
	reqHealth := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	reqHealth.RemoteAddr = "127.0.0.1:42000"
	reqHealth.Host = "router.example"
	recHealth := httptest.NewRecorder()
	mw.ServeHTTP(recHealth, reqHealth)
	if recHealth.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/health under corrupt site.json: want 200, got %d (%s)", recHealth.Code, recHealth.Body.String())
	}

	// Management /api/v1/ endpoints fail closed with HTTP 503 and site_config_corrupt JSON.
	for _, p := range []string{"/api/v1/telemetry", "/api/v1/audit", "/api/v1/files/roots"} {
		req := httptest.NewRequest(http.MethodGet, p, nil)
		req.RemoteAddr = "127.0.0.1:42000"
		req.Host = "router.example"
		rec := httptest.NewRecorder()
		mw.ServeHTTP(rec, req)
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("GET %s under corrupt site.json: want 503, got %d (%s)", p, rec.Code, rec.Body.String())
		}
		var resp map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("invalid JSON on 503: %v (%s)", err, rec.Body.String())
		}
		if resp["ok"] != false || resp["code"] != "site_config_corrupt" || resp["error"] != "站点配置文件损坏，已拒绝访问" {
			t.Fatalf("unexpected 503 payload: %+v", resp)
		}
	}
}
