package main

import (
	"cmp"
	"encoding/json"
	"homelab-agent/internal/config"
	"homelab-agent/internal/guardian"
	hw "homelab-agent/internal/hardware"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

func acceptsGzip(r *http.Request) bool {
	ae := r.Header.Get("Accept-Encoding")
	if ae == "" {
		return false
	}
	for _, part := range strings.Split(ae, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		segs := strings.Split(part, ";")
		enc := strings.ToLower(strings.TrimSpace(segs[0]))
		if enc != "gzip" {
			continue
		}
		q := 1.0
		for _, param := range segs[1:] {
			kv := strings.SplitN(strings.TrimSpace(param), "=", 2)
			if len(kv) == 2 && strings.ToLower(strings.TrimSpace(kv[0])) == "q" {
				if parsed, err := strconv.ParseFloat(strings.TrimSpace(kv[1]), 64); err == nil {
					q = parsed
				}
			}
		}
		if q > 0 {
			return true
		}
	}
	return false
}

func (a *Agent) ensureTelemetryCached() *cachedTelemetryPayload {
	if cached := a.cache.cachedTelem.Load(); cached != nil && cached.history != nil && time.Since(time.UnixMilli(cached.history.Timestamp)) <= 3*time.Second {
		return cached
	}
	a.cache.publishMu.Lock()
	defer a.cache.publishMu.Unlock()
	if cached := a.cache.cachedTelem.Load(); cached != nil && cached.history != nil && time.Since(time.UnixMilli(cached.history.Timestamp)) <= 3*time.Second {
		return cached
	}
	a.publishTelemetryLocked()
	return a.cache.cachedTelem.Load()
}

func (a *Agent) publishTelemetryOnce() {
	a.cache.publishMu.Lock()
	defer a.cache.publishMu.Unlock()
	a.publishTelemetryLocked()
}

func (a *Agent) conntrack() *ConntrackSnapshot {
	if a.sub.traffic != nil {
		return a.sub.traffic.LatestConntrackSnapshot()
	}
	n, byIP := readConntrackStats()
	if n < 0 {
		return &ConntrackSnapshot{PerIP: byIP}
	}
	return &ConntrackSnapshot{Total: n, PerIP: byIP, SampledAt: time.Now()}
}

func conntrackCountPtr(ct *ConntrackSnapshot) *int {
	if ct == nil || ct.SampledAt.IsZero() {
		return nil
	}
	v := ct.Total
	return &v
}

func (a *Agent) observeClients() {
	if a.life.cfg.GatewaySSH != "" && a.cache.gateway.Load() == nil {
		return // A lost SSH session is not evidence that every client disconnected.
	}
	ct := a.conntrack()
	clients := a.readClients(ct.PerIP)
	ctTotal := -1
	if ct != nil && !ct.SampledAt.IsZero() {
		ctTotal = ct.Total
	}
	var system SystemTelemetry
	if a.life.cfg.GatewaySSH == "" {
		system = a.readSystem(ctTotal)
	}
	a.cache.mu.Lock()
	a.cache.cachedClients = clients
	a.cache.cachedSystem = system
	a.cache.mu.Unlock()
	a.wireless.mu.Lock()
	apReady := !a.wireless.apLastOk.IsZero() && time.Since(a.wireless.apLastOk) < 90*time.Second
	a.wireless.mu.Unlock()
	if a.sub.audit != nil {
		a.sub.audit.ObserveWithAPState(clients, apReady)
	}
	if a.life.cfg.GatewaySSH == "" {
		a.sub.ctl.observeDevices(clients)
	}
}

func (a *Agent) publishTelemetryLocked() {
	ct := a.conntrack()
	ioRates, sataAwake := (hwBridge{a}).sampleDiskIO()
	_, sataDev := hw.TrackedBlockDevices(a.siteConfig())
	sataTemp := 0.0
	if sataAwake {
		sataTemp = hw.ReadSataDriveTempC(sataDev)
	}
	a.cache.mu.RLock()
	ts, svcs, sqm := a.cache.tailscale, a.cache.hostServices, a.cache.sqmState
	cachedDisks, dockers := a.cache.cachedDisks, a.cache.cachedDocker
	clients := append([]ClientTelemetry{}, a.cache.cachedClients...)
	sys := a.cache.cachedSystem
	a.cache.mu.RUnlock()

	// A client scan may predate a just-committed rename. Use the latest names
	// on the private snapshot, without mutating slices shared with observers.
	a.clients.mu.Lock()
	for i := range clients {
		c := &clients[i]
		c.Alias = cmp.Or(a.clients.aliases[c.MAC], c.BindingName)
		if a.clients.aliases[c.MAC] != "" {
			c.NameSource = "manual"
		} else if c.BindingName != "" {
			c.NameSource = "macip.txt"
		}
	}
	a.clients.mu.Unlock()

	disks := make([]DiskTelemetry, len(cachedDisks))
	copy(disks, cachedDisks)
	for i := range disks {
		k := blockKeyForDevice(disks[i].Device)
		disks[i].ReadMBs, disks[i].WriteMBs = nil, nil
		if r, ok := ioRates[k]; ok {
			disks[i].ReadMBs, disks[i].WriteMBs = &r.ReadMBs, &r.WriteMBs
		}
		if k == sataDev && sataAwake {
			disks[i].State = "active"
			if sataTemp > 0 {
				disks[i].TempC = sataTemp
			}
		}
	}
	if dockers == nil {
		dockers = []DockerTelemetry{}
	}
	dockers = describeContainers(a.siteConfig(), dockers)
	remote := a.life.cfg.GatewaySSH != ""
	if remote {
		if sample := a.cache.gateway.Load(); sample != nil {
			sys = sample.System
		} else {
			sys = SystemTelemetry{RemoteGateway: true, LanIP: a.siteConfig().GatewayIP}
			clients = []ClientTelemetry{}
		}
	} else {
		sys.ConntrackCount = conntrackCountPtr(ct)
	}
	a.rates.mu.Lock()
	sys.WanLatencyMs, sys.WanHopMs = a.rates.wanLatencies(time.Now())
	sys.WanOnline = sys.WanIP != "" && !a.rates.lineDown(time.Now())
	wanRates := append([]RateSample(nil), a.rates.wanRates...)
	wanHours := append([]WANHour(nil), a.rates.wanHours...)
	a.rates.mu.Unlock()
	// readSystem also runs during idle audits. Sample hardware only for an
	// active UI, including the first cache miss after waking up.
	if a.uiActive() && !remote {
		sys.HardwareIO = a.sub.hardware.readHardwareIO(a.siteConfig())
		if a.sub.fan != nil {
			sys.Fan = a.sub.fan.Read()
			if sys.Fan.Available {
				rpm := sys.Fan.RPM
				sys.FanRPM = &rpm
			} else {
				sys.FanRPM = nil
			}
		}
	}
	var mihomo MihomoTelemetry
	var apps *activeAppsSummary
	if a.sub.traffic != nil && !remote {
		mihomo = (opsBridge{a}).readMihomoCached()
		summary := a.sub.traffic.LatestSummary()
		apps = summary.ActiveApps
		for i := range clients {
			c := &clients[i]
			c.Conns = ct.PerIP[c.IP]
			c.RxMbps = max(summary.ClientRxMbps[c.MAC], summary.ClientRxMbps[c.IP], c.RxMbps)
			c.TxMbps = max(summary.ClientTxMbps[c.MAC], summary.ClientTxMbps[c.IP], c.TxMbps)
		}
	}
	ports := a.readPorts()
	if remote && a.sub.portHistory != nil {
		for _, p := range ports {
			if p.Role == "WAN1" && p.RatesValid {
				for _, s := range a.sub.portHistory.Snapshot().Ports {
					if s.ID == p.ID {
						total := s.TotalRxBytes + s.TotalTxBytes
						sys.WANBytes24h = &total
					}
				}
			}
		}
	}
	a.wireless.mu.Lock()
	radios := append([]RadioTelemetry(nil), a.wireless.cachedRadios...)
	nodes := a.wireless.acNodes
	sys.ACState = a.wireless.acState
	a.wireless.mu.Unlock()
	if sys.ACState == "" {
		nodes = buildAPNodesTelemetry(a.siteConfig(), clients, ports, radios)
	}
	snap := TelemetrySnapshot{
		Mode:           "live",
		Timestamp:      time.Now().UnixMilli(),
		APNodes:        nodes,
		System:         sys,
		Ports:          ports,
		Disks:          disks,
		Clients:        clients,
		Docker:         dockers,
		PrivateDomains: a.siteConfig().PrivateDomains,
		ProxyView:      &a.siteConfig().ProxyView,
		Mihomo:         mihomo,
		Tailscale:      ts,
		Services:       svcs,
		SQM:            sqm,
		WANRates:       wanRates,
		WANHours:       wanHours,
	}
	if a.sub.traffic != nil {
		snap.ActiveApps = apps
		snap.Traffic24h = a.sub.traffic.totals24h(time.UnixMilli(snap.Timestamp))
	}
	if payload := encodeTelemetry(snap); payload != nil {
		a.cache.cachedTelem.Store(payload)
	}
}

func compactTelemetry(snap TelemetrySnapshot) TelemetrySnapshot {
	snap.Compact = true
	snap.Mihomo.Proxies = nil
	if snap.Mihomo.Online {
		snap.Mihomo.Flows = nil
	}
	snap.Mihomo.DomainStats = nil
	snap.Mihomo.RuleProviders = nil
	return snap
}

func encodeTelemetry(snap TelemetrySnapshot) *cachedTelemetryPayload {
	// Immutable snapshots are rendered only in the format actually requested.
	return &cachedTelemetryPayload{history: &snap}
}

// The proxy values were already validated by json.Decoder. Copy those
// immutable JSON objects directly instead of parsing them again on each hit.
// Encode names with encoding/json, preserving arbitrary subscription labels.
func marshalTelemetry(snap TelemetrySnapshot) []byte {
	if apps := snap.ActiveApps; apps != nil && (apps.Ts <= 0 || apps.Ts > snap.Timestamp || snap.Timestamp-apps.Ts > activeAppsMaxAge.Milliseconds()) {
		snap.ActiveApps = nil
	}
	proxies := snap.Mihomo.Proxies
	if len(proxies) == 0 {
		data, _ := json.Marshal(snap)
		return data
	}
	outer, err := json.Marshal(struct {
		*TelemetrySnapshot
		OmitMihomo *struct{} `json:"mihomo,omitempty"`
	}{TelemetrySnapshot: &snap})
	if err != nil {
		return nil
	}
	snap.Mihomo.Proxies = nil
	core, err := json.Marshal(snap.Mihomo)
	if err != nil {
		return nil
	}
	keys := make([]string, 0, len(proxies))
	n := len(outer) + len(core) + 32
	for name, v := range proxies {
		keys = append(keys, name)
		n += len(name) + len(v) + 5
	}
	sort.Strings(keys)
	out := make([]byte, 0, n)
	out = append(out, outer[:len(outer)-1]...)
	out = append(out, `,"mihomo":`...)
	out = append(out, core[:len(core)-1]...)
	out = append(out, `,"proxies":{`...)
	for i, name := range keys {
		if i > 0 {
			out = append(out, ',')
		}
		key, _ := json.Marshal(name)
		out = append(out, key...)
		out = append(out, ':')
		out = append(out, proxies[name]...)
	}
	return append(out, '}', '}', '}')
}

func (p *cachedTelemetryPayload) render(compact, zip bool) []byte {
	once, zipOnce, raw, zipped := &p.fullOnce, &p.fullZipOnce, &p.fullJSON, &p.fullGzip
	if compact {
		once, zipOnce, raw, zipped = &p.compactOnce, &p.compactZipOnce, &p.compactJSON, &p.compactGzip
	}
	once.Do(func() {
		snap := *p.history
		snap.WANRates = recentRates(snap.WANRates, ratePollSize)
		snap.Mihomo.Rates = recentRates(snap.Mihomo.Rates, ratePollSize)
		snap.Mihomo.ProxyRates = recentRates(snap.Mihomo.ProxyRates, ratePollSize)
		if compact {
			snap = compactTelemetry(snap)
		}
		*raw = marshalTelemetry(snap)
	})
	if !zip {
		return *raw
	}
	zipOnce.Do(func() { *zipped = gzipBytes(*raw) })
	return *zipped
}

func (a *Agent) telemetryPublisher() {
	ticker := time.NewTicker(2 * time.Second)
	audit := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	defer audit.Stop()
	for {
		select {
		case <-a.life.ctx.Done():
			return
		case <-ticker.C:
			if !a.uiActive() {
				continue
			}
		case <-audit.C:
			if installedRouter {
				_ = guardian.Pulse()
			}
			if !a.uiActive() {
				a.observeClients()
			}
			continue
		case <-a.cache.refreshTelemCh:
			if !a.uiActive() && a.life.cfg.GatewaySSH == "" {
				continue
			}
		}
		a.observeClients()
		a.publishTelemetryOnce()
	}
}

func (a *Agent) portSampler() {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		a.samplePortsNow()
		select {
		case <-a.life.ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (a *Agent) backgroundProber() {
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	var last time.Time
	for {
		last = time.Now()
		a.refreshAsyncMetrics()
	wait:
		for {
			select {
			case <-a.life.ctx.Done():
				return
			case <-ticker.C:
				if a.uiActive() || time.Since(last) >= 29*time.Second {
					break wait
				}
			case <-a.cache.refreshAsyncCh:
				break wait
			}
		}
	}
}

func (a *Agent) wanProber() {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		a.probeWAN()
		select {
		case <-a.life.ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// fanGuardWorker runs thermal failsafe strictly independent of WAN probes and domain locks!
func (a *Agent) fanGuardWorker() {
	if a.sub.fan == nil {
		return
	}
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		a.sub.fan.Guard()
		select {
		case <-a.life.ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (a *Agent) refreshAsyncMetrics() {
	if a.life.ctx.Err() != nil {
		return
	}
	a.cache.mu.RLock()
	needSataCheck := a.cache.sataChecked.IsZero() || time.Since(a.cache.sataChecked) >= 60*time.Second
	a.cache.mu.RUnlock()
	a.wireless.mu.Lock()
	needRadioCheck := a.wireless.radiosChecked.IsZero() || time.Since(a.wireless.radiosChecked) >= 60*time.Second
	a.wireless.mu.Unlock()

	// Run independent probes concurrently so a slow/stalled dockerd or AP SSH
	// never blocks Tailscale, Mihomo, disks, or AP client expiry.
	var (
		wg        sync.WaitGroup
		ts        TailscaleTelemetry
		svcs      []HostServiceTelemetry
		stats     map[string]dockerStatSample
		rprovs    []MihomoRuleProvider
		sqm       SQMTelemetry
		sataPower string
		disks     []DiskTelemetry
		dockers   []DockerTelemetry
		hostOK    bool
		mihomoOK  bool
	)

	wg.Add(1)
	go func() {
		defer recoverTask("async.host")
		defer wg.Done()
		ts = readTailscaleLive()
		if a.life.cfg.GatewaySSH == "" {
			svcs = readHostServices()
			sqm = readSQMConfig()
		}
		if needSataCheck {
			sataPower = readSataPowerState()
		}
		disks = (hwBridge{a}).readDisks()
		hostOK = true
	}()

	wg.Add(1)
	go func() {
		defer recoverTask("async.docker")
		defer wg.Done()
		stats = a.fetchDockerStats()
		a.cache.mu.Lock()
		a.cache.dockerStats = stats
		a.cache.mu.Unlock()
		dockers = (dockerBridge{a}).readDocker()
		a.cache.mu.Lock()
		a.cache.cachedDocker = dockers
		a.cache.mu.Unlock()
		(toolsRoutes{a}).toolsTick(dockers)
	}()

	wg.Add(1)
	go func() {
		defer recoverTask("async.ap")
		defer wg.Done()
		if a.life.cfg.GatewaySSH != "" {
			a.refreshAC100()
			return
		}
		apMap, apOk := fetchXiaomiAPTrafficd(a.life.ctx)
		if a.life.ctx.Err() != nil {
			return
		}
		a.wireless.apFailures.observe(a.sub.notify, "ap", "主 AP", apOk)
		a.wireless.mu.Lock()
		if apOk {
			a.wireless.apClients = apMap
			a.wireless.apLastOk = time.Now()
		} else if !a.wireless.apLastOk.IsZero() && time.Since(a.wireless.apLastOk) > 60*time.Second {
			a.wireless.apClients = make(map[string]apClientInfo)
		}
		a.wireless.mu.Unlock()
		if needRadioCheck && a.life.ctx.Err() == nil {
			a.refreshRadios(false)
		}
	}()

	wg.Add(1)
	go func() {
		defer recoverTask("async.mihomo")
		defer wg.Done()
		if a.life.cfg.GatewaySSH != "" {
			return
		}
		rprovs = (opsBridge{a}).fetchMihomoRuleProviders()
		mihomoOK = true
		(opsBridge{a}).refreshMihomoMeta(false)
		if wanIP, wanOK := readWanIPv4(); wanOK && wanIP != "" {
			_, _, _ = a.resolveWanISP(wanIP)
		}
	}()

	wg.Wait()
	if a.life.ctx.Err() != nil {
		return
	}

	if hostOK {
		a.cache.mu.Lock()
		a.cache.tailscale = ts
		a.cache.hostServices = svcs
		a.cache.cachedDisks = disks
		a.cache.sqmState = sqm
		if needSataCheck && sataPower != "" {
			a.cache.sataState = sataPower
			a.cache.sataChecked = time.Now()
		}
		a.cache.mu.Unlock()
	}
	if mihomoOK {
		a.mihomo.mu.Lock()
		a.mihomo.ruleProvs = rprovs
		a.mihomo.mu.Unlock()
	}
}

func matchAPClient(cfgAP config.APNode, clients []ClientTelemetry) *ClientTelemetry {
	wantMAC := strings.ToUpper(strings.TrimSpace(cfgAP.MAC))
	wantIP := strings.TrimSpace(cfgAP.IP)
	wantPrefix := strings.ToLower(strings.TrimSpace(cfgAP.RadioMACPrefix))
	for i := range clients {
		c := &clients[i]
		if wantMAC != "" && strings.EqualFold(c.MAC, wantMAC) {
			return c
		}
		if wantIP != "" && c.IP == wantIP {
			return c
		}
		if wantPrefix != "" && strings.Contains(strings.ToLower(c.MAC), wantPrefix) {
			return c
		}
	}
	return nil
}

func formatRadioChannelLabel(r RadioTelemetry) string {
	if r.Channel <= 0 {
		return ""
	}
	if r.WidthMHz > 0 {
		return "CH " + strconv.Itoa(r.Channel) + " / " + strconv.Itoa(r.WidthMHz) + " MHz"
	}
	return "CH " + strconv.Itoa(r.Channel)
}

func buildAPNodesTelemetry(site *config.SiteConfig, clients []ClientTelemetry, ports []PortTelemetry, radios []RadioTelemetry) []APNodeTelemetry {
	if site == nil || len(site.APNodes) == 0 {
		return nil
	}
	var ch5g, ch24g string
	for _, r := range radios {
		lbl := formatRadioChannelLabel(r)
		if lbl == "" {
			continue
		}
		b := strings.ToLower(r.Band)
		if strings.Contains(b, "5") && ch5g == "" {
			ch5g = lbl
		} else if strings.Contains(b, "2.4") && ch24g == "" {
			ch24g = lbl
		}
	}
	portSpeedByID := make(map[string]int, len(ports))
	for _, p := range ports {
		if p.Status != "down" && p.SpeedMbps != nil && *p.SpeedMbps > 0 {
			portSpeedByID[strings.ToLower(strings.TrimSpace(p.ID))] = *p.SpeedMbps
		}
	}
	out := make([]APNodeTelemetry, 0, len(site.APNodes))
	for _, cfgAP := range site.APNodes {
		id := strings.TrimSpace(cfgAP.ID)
		if id == "" {
			continue
		}
		matched := matchAPClient(cfgAP, clients)
		name := strings.TrimSpace(cfgAP.Name)
		if matched != nil && strings.TrimSpace(matched.Alias) != "" {
			name = strings.TrimSpace(matched.Alias)
		}
		if name == "" {
			name = id
		}
		ip := strings.TrimSpace(cfgAP.IP)
		mac := strings.ToUpper(strings.TrimSpace(cfgAP.MAC))
		if matched != nil {
			if strings.TrimSpace(matched.IP) != "" {
				ip = strings.TrimSpace(matched.IP)
			}
			if strings.TrimSpace(matched.MAC) != "" {
				mac = strings.ToUpper(strings.TrimSpace(matched.MAC))
			}
		}
		backhaul := strings.TrimSpace(cfgAP.UplinkSSID)
		if backhaul == "" && matched != nil {
			backhaul = strings.TrimSpace(matched.SSID)
		}
		var backhaulSpeed, backhaulSignal int
		if matched != nil {
			if matched.LinkSpeedMbps > 0 {
				backhaulSpeed = matched.LinkSpeedMbps
			}
			if matched.SignalDbm < 0 {
				backhaulSignal = matched.SignalDbm
			}
		}
		if backhaulSpeed == 0 && !cfgAP.IsMesh {
			for pid, spd := range portSpeedByID {
				if strings.Contains(strings.ToLower(backhaul), pid) {
					backhaulSpeed = spd
					break
				}
			}
		}
		var c5, c24, cIot, cWired int
		for _, c := range clients {
			if !c.Online || c.UplinkNode != id || site.IsInfraMAC(c.MAC) {
				continue
			}
			switch strings.ToLower(strings.TrimSpace(c.Band)) {
			case "5g":
				c5++
			case "2.4g":
				c24++
			case "iot":
				cIot++
			case "wired":
				cWired++
			}
		}
		node := APNodeTelemetry{
			ID:                id,
			Name:              name,
			Model:             strings.TrimSpace(cfgAP.Model),
			Location:          strings.TrimSpace(cfgAP.Location),
			IP:                ip,
			MAC:               mac,
			Backhaul:          backhaul,
			BackhaulSpeedMbps: backhaulSpeed,
			BackhaulSignalDbm: backhaulSignal,
			Clients5g:         c5,
			Clients24g:        c24,
			ClientsIot:        cIot,
			ClientsWired:      cWired,
			Online:            (matched != nil && matched.Online) || (c5+c24+cIot+cWired) > 0,
		}
		if !cfgAP.IsMesh {
			node.Channel5g = ch5g
			node.Channel24g = ch24g
		}
		out = append(out, node)
	}
	return out
}

// describeContainers adds the site's own descriptions and console links to a copy of the list.
func describeContainers(site *config.SiteConfig, list []DockerTelemetry) []DockerTelemetry {
	out := make([]DockerTelemetry, len(list))
	for i, c := range list {
		info := site.Container(c.Name)
		c.Role, c.WebURL = info.Role, info.WebURL
		out[i] = c
	}
	return out
}
