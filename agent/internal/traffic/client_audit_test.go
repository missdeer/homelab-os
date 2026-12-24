package traffic

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"homelab-agent/internal/model"
)

const testFixtureMAC = "02:00:00:00:01:AA"

func TestDiscoveredAuditName(t *testing.T) {
	c := model.ClientTelemetry{Hostname: "lab", DiscoveredName: "Lab Printer"}
	if ClientDisplayName(c) != "Lab Printer" {
		t.Fatal("lost discovered name")
	}
	c.Alias = "Office"
	if ClientDisplayName(c) != "Office" {
		t.Fatal("lost manual name")
	}
}

func writeTestFixture(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestClientAuditStoreAndHourlyRollup(t *testing.T) {
	dir := t.TempDir()

	// 1. Test ClientAuditStore online/ip_change persistence
	store := NewClientAuditStoreWithMode(dir, false)
	store.ObserveWithAPState([]model.ClientTelemetry{
		{MAC: "02:00:00:00:01:01", IP: "192.0.2.119", Alias: "MacBook Pro", Online: true, SSID: "LabWiFi (5G)", UplinkNode: "ap-main"},
		{MAC: "02:00:00:00:01:02", IP: "192.0.2.120", Alias: "iPhone", Online: false},
	}, true)
	// iPhone comes online, MacBook changes IP
	store.ObserveWithAPState([]model.ClientTelemetry{
		{MAC: "02:00:00:00:01:01", IP: "192.0.2.121", Alias: "MacBook Pro", Online: true, SSID: "LabWiFi (5G)", UplinkNode: "ap-main"},
		{MAC: "02:00:00:00:01:02", IP: "192.0.2.120", Alias: "iPhone", Online: true, SSID: "LabWiFi (5G)", UplinkNode: "ap-main"},
	}, true)

	evs, meta := store.QueryEvents("02:00:00:00:01:02", "", 0, 10)
	if len(evs) != 1 || evs[0].Kind != "online" {
		t.Fatalf("expected 1 online event for iPhone, got %+v", evs)
	}
	if meta.FirstSeen == 0 || meta.LastSeen == 0 {
		t.Fatalf("expected non-zero first/last seen meta, got %+v", meta)
	}

	// Reload from disk and confirm event survives restart
	store2 := NewClientAuditStoreWithMode(dir, false)
	evs2, _ := store2.QueryEvents("02:00:00:00:01:01", "", 0, 10)
	if len(evs2) != 1 || evs2[0].Kind != "ip_change" {
		t.Fatalf("expected persisted ip_change event after reload, got %+v", evs2)
	}

	// 2. Test 90-day hourly gzipped rollup + 30d query + timeline domain filter
	tc := NewCollectorWithMode(dir, false)
	pastHour := time.Now().Add(-2 * time.Hour).Truncate(time.Hour).Unix()
	bk := NewActiveBucket(pastHour + 60)
	bk.ProxyDown = 50_000_000
	bk.ProxyUp = 10_000_000
	bk.Conns = 12
	bk.Clients["02:00:00:00:01:01"] = &ClientBucketStat{ProxyDown: 50_000_000, ProxyUp: 10_000_000, Conns: 12}
	bk.ClientDomains["02:00:00:00:01:01"] = map[string]*DomainBucketStat{
		"github.com": {Down: 40_000_000, Up: 8_000_000, Conns: 9, Egress: "US2 Reality", IsProxy: true},
		"apple.com":  {Down: 10_000_000, Up: 2_000_000, Conns: 3, Egress: "DIRECT", IsProxy: false},
	}
	tc.Mu.Lock()
	tc.Sealed[bk.MinuteUnix] = bk
	tc.DirtyHours[pastHour] = true
	tc.Mu.Unlock()
	tc.FlushDirtyHours()

	dateKey := time.Unix(pastHour, 0).In(cstZone).Format("2006-01-02")
	gzPath := filepath.Join(dir, "traffic-hourly", dateKey+".json.gz")
	if _, err := os.Stat(gzPath); err != nil {
		t.Fatalf("expected gzipped hourly archive at %s: %v", gzPath, err)
	}

	// Reload fresh Collector from disk and verify 30d query & filtered timeline
	tc2 := NewCollectorWithMode(dir, false)
	res, _ := tc2.Query(t.Context(), "30d", "192.0.2.119", "02:00:00:00:01:01", "", "device", map[string]string{}, map[string]string{}, map[string]string{})
	summary, ok := res["summary"].(map[string]any)
	if !ok || summary["totalDown"].(uint64)+summary["totalUp"].(uint64) != 60_000_000 {
		t.Fatalf("expected 60MB in 30d query, got %+v", summary)
	}

	slots := tc2.QueryClientTimeline("02:00:00:00:01:01", "192.0.2.119", "30d", "github", map[string]string{}, map[string]string{}, 0, 0)
	if len(slots) != 1 || len(slots[0].Domains) != 1 || slots[0].Domains[0].Host != "github.com" {
		t.Fatalf("expected 1 filtered github.com timeline slot, got %+v", slots)
	}
}

func TestDirtyHoursDirectionalAndRetry(t *testing.T) {
	dir := t.TempDir()
	tc := NewCollectorWithMode(dir, false)
	h := time.Now().Add(-3 * time.Hour).Truncate(time.Hour).Unix()
	b := NewActiveBucket(h + 60)
	b.Clients[testFixtureMAC] = &ClientBucketStat{ProxyDown: 101, ProxyUp: 43, Conns: 6, TCPConns: 4, UDPConns: 2}
	b.ClientProxies[testFixtureMAC] = map[string]*ProxyBucketStat{"node": {Down: 101, Up: 43, Conns: 6, IsProxy: true}}
	b.ClientDomains[testFixtureMAC] = map[string]*DomainBucketStat{}
	for i := 0; i < 80; i++ {
		k := fmt.Sprint(i)
		b.Domains[k] = &DomainBucketStat{Down: uint64(i)}
		b.ClientDomains[testFixtureMAC][k] = b.Domains[k]
	}
	tc.Sealed[b.MinuteUnix] = b
	tc.DirtyHours[h] = true
	writeTestFixture(t, tc.HourlyDir(), "blocked")
	tc.FlushDirtyHours()
	if !tc.DirtyHours[h] || tc.ArchiveErr == "" {
		t.Fatal("failed archive not retried")
	}
	if err := os.Remove(tc.HourlyDir()); err != nil {
		t.Fatal(err)
	}
	tc.FlushDirtyHours()
	if tc.DirtyHours[h] || tc.ArchiveErr != "" {
		t.Fatal(tc.ArchiveErr)
	}
	if cap(tc.Hourly[h].TopDomains) != 30 || cap(tc.Hourly[h].Clients[testFixtureMAC].TopDomains) != 24 {
		t.Fatal("retained discarded rows")
	}
	path := filepath.Join(tc.HourlyDir(), time.Unix(h, 0).In(cstZone).Format("2006-01-02")+".json.gz")
	ino := func() uint64 {
		st, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		return st.Sys().(*syscall.Stat_t).Ino
	}
	first := ino()
	for i := 0; i < 3; i++ {
		cur := time.Now().Truncate(time.Hour).Unix()
		m := NewActiveBucket(cur + int64(i)*60)
		tc.Sealed[m.MinuteUnix] = m
		tc.PendingSeal = append(tc.PendingSeal, m)
		tc.DirtyHours[cur] = true
		tc.FlushPendingSealed()
		if ino() != first {
			t.Fatal("rewrote completed hour")
		}
	}
	tc = NewCollectorWithMode(dir, false)
	if ino() != first {
		t.Fatal("startup churn")
	}
	res, _ := tc.Query(t.Context(), "90d", "", testFixtureMAC, "", "device", nil, nil, nil)
	rows := res["topProxies"].([]TrafficRankRow)
	sum := res["summary"].(map[string]any)
	if len(rows) != 1 || rows[0].Down != 101 || rows[0].Up != 43 || rows[0].Conns != 6 || sum["tcpConns"] != uint32(4) || sum["udpConns"] != uint32(2) || res["topDomainsTruncated"] != true {
		t.Fatal(rows, sum)
	}
	slots := tc.QueryClientTimeline(testFixtureMAC, "", "90d", "", nil, nil, 0, 0)
	if len(slots) != 1 || !slots[0].DomainsTruncated {
		t.Fatal(slots)
	}
	for _, key := range []string{"tp", "topProxies"} {
		var c HourlyClientRollup
		if err := json.Unmarshal([]byte(fmt.Sprintf("{%q:{\"node\":400}}", key)), &c); err != nil {
			t.Fatal(err)
		}
		tc.Hourly[h].Clients[testFixtureMAC] = c
		res, _ = tc.Query(t.Context(), "90d", "", testFixtureMAC, "", "device", nil, nil, nil)
		rows = res["topProxies"].([]TrafficRankRow)
		if len(rows) != 1 || rows[0].Total != 400 || rows[0].Down != 0 || rows[0].Up != 0 || res["legacyProxyTotals"] != true {
			t.Fatal(rows)
		}
	}
}

func TestAuditLimitsAndFailedReplacement(t *testing.T) {
	s := NewClientAuditStoreWithMode(t.TempDir(), false)
	var cs []model.ClientTelemetry
	for i := 0; i < 650; i++ {
		cs = append(cs, model.ClientTelemetry{MAC: fmt.Sprintf("02:00:00:00:%02X:%02X", i/256, i%256), Online: i == 649})
	}
	s.ObserveWithAPState(cs, true)
	if len(s.Tracks) != 512 || s.Tracks[cs[649].MAC] == nil {
		t.Fatal(len(s.Tracks))
	}
	s.Tracks["old"] = &ClientLiveTrack{LastSeen: time.Now().Add(-31 * 24 * time.Hour).Unix()}
	s.ObserveWithAPState(nil, true)
	if s.Tracks["old"] != nil {
		t.Fatal("offline device retained")
	}
	writeTestFixture(t, s.path, "original")
	if err := DurableReplace(s.path, func(w io.Writer) error { _, _ = io.WriteString(w, "partial"); return errors.New("full") }); err == nil {
		t.Fatal("write error ignored")
	}
	if b, _ := os.ReadFile(s.path); string(b) != "original" {
		t.Fatal("corrupt replacement")
	}
	writeTestFixture(t, s.path, strings.Repeat("x", 600<<10))
	s.pruneDiskLocked()
	if st, err := os.Stat(s.path); err != nil || st.Size() != 600<<10 {
		t.Fatal("partial scanner prune")
	}
}

func TestRawIPFairness(t *testing.T) {
	tc := NewCollectorWithMode(t.TempDir(), false)
	b := NewActiveBucket(time.Now().Truncate(time.Minute).Unix())
	tc.Current = b
	b.ClientDomains["large"] = map[string]*DomainBucketStat{}
	for i := 1; i < 30; i++ {
		b.ClientDomains["large"][fmt.Sprintf("8.8.4.%d", i)] = &DomainBucketStat{Down: 3000}
	}
	b.ClientDomains["small"] = map[string]*DomainBucketStat{"9.9.9.9": {Down: 1}, "198.19.0.1": {Down: 50000}}
	b.DstIPs["1.1.1.1"] = &DstIPBucketStat{Down: 1}
	ips := tc.TopRawIPs(time.Hour, 5)
	if len(ips) != 5 || ips[1] != "9.9.9.9" || ips[4] != "1.1.1.1" {
		t.Fatal(ips)
	}
}

func TestFrozenMinuteParityAndColdArchive(t *testing.T) {
	dir := t.TempDir()
	tc := NewCollectorWithMode(dir, false)
	h := time.Now().Add(-10 * 24 * time.Hour).Truncate(time.Hour).Unix()
	b := NewActiveBucket(h)
	b.ProxyDown = 222
	b.ProxyUp = 17
	b.Clients[testFixtureMAC] = &ClientBucketStat{ProxyDown: 222, ProxyUp: 17, TCPConns: 2, Conns: 2}
	d := &DomainBucketStat{Down: 222, Up: 17, Egress: "node", Rule: "MATCH", Conns: 2, IsProxy: true}
	b.Domains["test"] = d
	b.ClientDomains[testFixtureMAC] = map[string]*DomainBucketStat{"test": d}
	b.ProxyDomains["node"] = map[string]*DomainBucketStat{"test": d}
	b.ClientProxies[testFixtureMAC] = map[string]*ProxyBucketStat{"node": {Down: 222, Up: 17, Conns: 2, Chain: "node", IsProxy: true}}
	b.Rules["MATCH"] = &RuleBucketStat{Down: 222, Up: 17, Conns: 2, Egress: "node", IsProxy: true}
	b.DstIPs["1.1.1.1"] = &DstIPBucketStat{Down: 222, Up: 17, Conns: 2, Egress: "node", Host: "test", Proto: "TCP", IsProxy: true}
	cold := FreezeMinute(b)
	var v minuteView
	view := v.read(cold, nil, "", true)
	if *view.Domains["test"] != *d || *view.DstIPs["1.1.1.1"] != *b.DstIPs["1.1.1.1"] || *view.ClientDomains[testFixtureMAC]["test"] != *d || *view.Rules["MATCH"] != *b.Rules["MATCH"] || *view.ClientProxies[testFixtureMAC]["node"] != *b.ClientProxies[testFixtureMAC]["node"] {
		t.Fatal("changed counters")
	}
	if *v.read(cold, nil, "node", false).ProxyDomains["node"]["test"] != *d {
		t.Fatal("proxy")
	}
	if len(v.read(FreezeMinute(NewActiveBucket(h+60)), nil, "", true).Domains) != 0 {
		t.Fatal("scratch data leaked")
	}
	tc.Sealed[h] = cold
	tc.DirtyHours[h] = true
	tc.FlushDirtyHours()
	tc = NewCollectorWithMode(dir, false)
	if len(tc.Hourly) != 0 {
		t.Fatal("cold hours resident")
	}
	res, _ := tc.Query(t.Context(), "90d", "", testFixtureMAC, "", "device", nil, nil, nil)
	if res["summary"].(map[string]any)["totalDown"] != uint64(222) {
		t.Fatal(res)
	}
	if slots := tc.QueryClientTimeline(testFixtureMAC, "", "90d", "", nil, nil, 0, 0); len(slots) != 1 || slots[0].UpBytes != 17 {
		t.Fatal(slots)
	}
}

func TestAuditWiFiReconnectIgnoresWiredFallbackAfterAPReboot(t *testing.T) {
	dir := t.TempDir()
	s := NewClientAuditStoreWithMode(dir, false)
	const (
		wifiMAC  = "02:00:00:00:01:11"
		wiredMAC = "02:00:00:00:01:22"
		newMAC   = "02:00:00:00:01:33"
	)

	// 1. Seed initial state with AP ready: wifiMAC on 5G Wi-Fi, wiredMAC offline.
	s.ObserveWithAPState([]model.ClientTelemetry{
		{MAC: wifiMAC, IP: "192.0.2.130", Alias: "Test Phone", Online: true, Band: "5g", SSID: "LabWiFi (5G)", UplinkNode: "ap-main"},
		{MAC: wiredMAC, IP: "192.0.2.119", Alias: "Lab Host", Online: false, Band: "wired", SSID: "有线直连 (ETH)", UplinkNode: "router"},
	}, true)

	// Simulate AP reboot drop -> wifiMAC marked offline after debounce.
	s.Mu.Lock()
	s.Tracks[wifiMAC].Online = false
	s.Mu.Unlock()

	// 2. ARP returns before AP-Main trafficd catches up (both apReady=false and apReady=true race).
	s.ObserveWithAPState([]model.ClientTelemetry{
		{MAC: wifiMAC, IP: "192.0.2.130", Alias: "Test Phone", Online: true, Band: "wired", SSID: "有线直连 (ETH)", UplinkNode: "router"},
		{MAC: newMAC, IP: "192.0.2.140", Alias: "Guest Phone", Online: true, Band: "wired", SSID: "有线直连 (ETH)", UplinkNode: "router"},
	}, false)

	evs, _ := s.QueryEvents(wifiMAC, "", 0, 10)
	if len(evs) != 1 || evs[0].Kind != "online" || evs[0].SSID != "LabWiFi (5G)" || strings.Contains(evs[0].Detail, "有线直连") {
		t.Fatalf("expected known Wi-Fi client to inherit LabWiFi (5G) instead of wired fallback, got %+v", evs)
	}
	newEvs, _ := s.QueryEvents(newMAC, "", 0, 10)
	if len(newEvs) != 1 || newEvs[0].Detail != "新设备上线" || newEvs[0].SSID != "" {
		t.Fatalf("expected neutral online event when AP not ready, got %+v", newEvs)
	}

	// 3. Genuine wired client coming online when AP IS ready should still log wired ETH.
	s.ObserveWithAPState([]model.ClientTelemetry{
		{MAC: wifiMAC, IP: "192.0.2.130", Alias: "Test Phone", Online: true, Band: "wired", SSID: "有线直连 (ETH)", UplinkNode: "router"},
		{MAC: wiredMAC, IP: "192.0.2.119", Alias: "Lab Host", Online: true, Band: "wired", SSID: "有线直连 (ETH)", UplinkNode: "router"},
	}, true)
	wiredEvs, _ := s.QueryEvents(wiredMAC, "", 0, 10)
	if len(wiredEvs) != 1 || !strings.Contains(wiredEvs[0].Detail, "有线直连 (ETH)") {
		t.Fatalf("expected real wired client with apReady=true to log wired ETH, got %+v", wiredEvs)
	}
	// Known Wi-Fi track must still remain LabWiFi (5G) despite temporary wired fallback while online.
	s.Mu.RLock()
	gotSSID := s.Tracks[wifiMAC].SSID
	s.Mu.RUnlock()
	if gotSSID != "LabWiFi (5G)" {
		t.Fatalf("expected wifiMAC track SSID to stay LabWiFi (5G), got %q", gotSSID)
	}
}
