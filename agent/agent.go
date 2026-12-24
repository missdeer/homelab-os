package main

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"homelab-agent/internal/config"
	gw "homelab-agent/internal/gateway"
	"homelab-agent/internal/guardian"
	"homelab-agent/internal/ops"
	"homelab-agent/internal/store"
)

var (
	activeSiteCfg    atomic.Pointer[config.SiteConfig]
	activeDataDirVal atomic.Value // string
)

func activeSite() *config.SiteConfig {
	if s := activeSiteCfg.Load(); s != nil {
		return s
	}
	return config.Default()
}

func setActiveSite(s *config.SiteConfig) {
	if s == nil {
		s = config.Default()
	}
	activeSiteCfg.Store(s)
}

func activeDataDir() string {
	if v, ok := activeDataDirVal.Load().(string); ok {
		return v
	}
	return ""
}

func setActiveDataDir(dir string) {
	activeDataDirVal.Store(strings.TrimSpace(dir))
}

func (a *Agent) siteConfig() *config.SiteConfig {
	if a != nil && a.life.site != nil {
		return a.life.site
	}
	return activeSite()
}

func (a *Agent) agentBaseContext() context.Context {
	if a != nil && a.life.ctx != nil {
		return a.life.ctx
	}
	return context.Background()
}

func syncSiteGlobals(site *config.SiteConfig) {
	if site == nil {
		return
	}
	if site.GatewayIP != "" {
		rescueHost = site.RescueAddr()
	}
	if len(site.DriveRoots) > 0 {
		allowedDriveRoots = driveRootsFromSite(site)
	}
}

// agentLifecycle holds process context, configuration, shared HTTP clients,
// and worker lifecycle state. Fields are immutable after NewAgent except
// lastUIHit (atomic) and workers (WaitGroup).
type agentLifecycle struct {
	ctx                      context.Context
	cancel                   context.CancelFunc
	workers                  sync.WaitGroup
	lastUIHit                atomic.Int64
	cfg                      Config
	site                     *config.SiteConfig
	dockerClient             *http.Client
	dockerActionClient       *http.Client
	httpClient               *http.Client
	kernelVersion, osVersion string
}

// agentSubsystems holds long-lived stores and domain controllers initialized
// once in NewAgent. Each subsystem manages its own internal synchronization.
type agentSubsystems struct {
	db           *store.Store
	traffic      *TrafficCollector
	audit        *ClientAuditStore
	health       *HealthHistory
	notify       *notifier
	bluetooth    bluetoothStore
	fan          *FanController
	hardware     hardwareCollector
	ipVendors    *IPVendorResolver
	radioHistory *RadioHistoryStore
	portHistory  *PortHistoryStore
	autopilot    *ProxyAutopilot
	ctl          *controlPlane
	tools        toolsState // phase 3 tools and the audit trail, see tools_state.go
	gatewayOps   gatewayOpsState
	policy6      *policy6State
	presence     haPresenceCache
	auth         *AuthManager
}

// agentRateState holds CPU/RAPL/port/WAN rate samples and WAN probe health.
// Protected by mu, except wanAddress which uses atomic.Pointer.
type agentRateState struct {
	mu              sync.Mutex
	prevCPUTotal    uint64
	prevCPUIdle     uint64
	prevCoreTotal   [4]uint64
	prevCoreIdle    [4]uint64
	prevRaplUJ      uint64
	prevRaplTime    time.Time
	prevPortSamples map[string]prevPortState
	wanRates        []RateSample
	wanHours        []WANHour
	wanAddress      atomic.Pointer[wanAddressSummary]
	wanLatencyMs    float64
	wanProbeAt      time.Time
	wanProbeOnline  bool
	wanHopMs        *float64    // to the carrier gateway, nil when it does not answer
	wanPing         gw.PingFunc // nil: ICMP
	wanISPCache     wanISPCache
	wanISPAttempts  map[string]time.Time
}

// agentClientIdentity holds client aliases, device models, IP/MAC lookup tables,
// and sparkline caches. Alias writes are serialized by aliasMu (never acquire
// while holding mu); lookup maps and lastIPv6OK are protected by mu;
// aliasesCorrupt is atomic.
type agentClientIdentity struct {
	mu               sync.Mutex
	aliasMu          sync.Mutex // serializes alias writers; never acquire while holding mu
	aliases          map[string]string
	aliasesCorrupt   atomic.Bool
	clientModels     map[string]string
	discovery        ops.Discovery
	ipToName         map[string]string
	ipToMac          map[string]string
	macToIPv4        map[string]string
	clientSparklines map[string]store.ClientSparkline
	lastIPv6OK       time.Time
}

// agentTelemetryCaches holds async probe snapshots so /api/v1/telemetry stays <5ms.
// Snapshot fields are protected by mu; telemetry publication is serialized by
// publishMu and published atomically via cachedTelem.
type agentTelemetryCaches struct {
	gateway        atomic.Pointer[gatewaySample]
	mu             sync.RWMutex
	cachedClients  []ClientTelemetry
	cachedSystem   SystemTelemetry
	cachedPorts    []PortTelemetry
	cachedDisks    []DiskTelemetry
	cachedDocker   []DockerTelemetry
	tailscale      TailscaleTelemetry
	dockerStats    map[string]dockerStatSample
	dockerPrevCPU  map[string][2]uint64
	hostServices   []HostServiceTelemetry
	nvmeHeat       diskHeat
	sataHeat       diskHeat
	sqmState       SQMTelemetry
	sataState      string
	sataChecked    time.Time
	sataLastIO     time.Time
	diskIOPrev     map[string]diskIOSample
	diskIORates    map[string]diskIORate
	publishMu      sync.Mutex
	cachedTelem    atomic.Pointer[cachedTelemetryPayload]
	refreshTelemCh chan struct{}
	refreshAsyncCh chan struct{}
}

// agentWirelessState holds wireless AP client tables, radio caches, and survey
// capture state. apClients/apLastOk/cachedRadios/radiosChecked/radiosSampled/
// radiosUpdatedAt are protected by mu; radiosMu serializes AP radio fetches
// (acquired before mu); lastSurveyAt is protected by surveyMu.
type agentWirelessState struct {
	ac              acCollector // only accessed by backgroundProber
	acNodes         []APNodeTelemetry
	acState         string
	mu              sync.Mutex
	apClients       map[string]apClientInfo
	apLastOk        time.Time
	apFailures      failureStreak
	radiosMu        sync.Mutex
	cachedRadios    []RadioTelemetry
	radiosChecked   time.Time
	radiosSampled   time.Time
	radiosUpdatedAt string
	surveyMu        sync.Mutex
	lastSurveyAt    time.Time
	sampleAPStation func(ctx context.Context, ifname, mac string) (apStationSample, bool)
}

// agentMihomoState holds Mihomo proxy metadata and selection caches.
// All cached metadata, proxies, selections, RSS, and rule providers are
// protected by mu; mihomoMetaMu serializes upstream metadata refreshes
// (acquired before mu).
type agentMihomoState struct {
	mu               sync.Mutex
	mihomoMetaMu     sync.Mutex
	mihomoVersion    string
	mihomoMode       string
	mihomoProxies    map[string]json.RawMessage
	mihomoMetaTime   time.Time
	mihomoSelections map[string]string
	mihomoRSSMB      float64
	ruleProvs        []MihomoRuleProvider
}

// agentOpsLocks holds mutexes and semaphores that serialize mutating router
// operations, local history/pins persistence (mu), and expensive probe concurrency.
type agentOpsLocks struct {
	mu           sync.Mutex
	speedMu      sync.Mutex
	speedTesting bool
	proxyTestSem chan struct{}
	nikkiMu      sync.Mutex
	uciMu        sync.Mutex
	lanSpeedSem  chan struct{}
}

// Agent coordinates telemetry collection, control-plane operations, and HTTP routes
// via explicit non-embedded domain composition.
type Agent struct {
	life     agentLifecycle
	sub      agentSubsystems
	rates    agentRateState
	clients  agentClientIdentity
	cache    agentTelemetryCaches
	wireless agentWirelessState
	mihomo   agentMihomoState
	ops      agentOpsLocks
}

type prevPortState struct {
	ts      time.Time
	rxB     uint64
	txB     uint64
	rxValid bool
	txValid bool
}

func NewAgent(cfg Config) *Agent {
	dockerTransport := &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{Timeout: 2 * time.Second}).DialContext(ctx, "unix", cfg.DockerSocket)
		},
	}
	site := config.Load(cfg.DataDir)
	setActiveSite(site)
	setActiveDataDir(cfg.DataDir)
	syncSiteGlobals(site)

	a := &Agent{
		life: agentLifecycle{
			cfg:                cfg,
			site:               site,
			dockerClient:       &http.Client{Timeout: 4 * time.Second, Transport: dockerTransport},
			dockerActionClient: &http.Client{Timeout: 20 * time.Second, Transport: dockerTransport},
			httpClient:         &http.Client{Timeout: 2500 * time.Millisecond},
		},
		sub: agentSubsystems{
			ipVendors:    NewIPVendorResolver(cfg.DataDir),
			radioHistory: NewRadioHistoryStore(cfg.DataDir),
			portHistory:  NewPortHistoryStore(cfg.DataDir),
			autopilot:    NewProxyAutopilot(cfg.DataDir, site.Autopilot),
			fan:          NewFanController(cfg.DataDir),
			auth:         newAuthManager(cfg.DataDir),
		},
		rates: agentRateState{
			prevPortSamples: make(map[string]prevPortState),
		},
		clients: agentClientIdentity{
			aliases:   make(map[string]string),
			ipToName:  make(map[string]string),
			ipToMac:   make(map[string]string),
			macToIPv4: make(map[string]string),
		},
		cache: agentTelemetryCaches{
			dockerStats:    make(map[string]dockerStatSample),
			dockerPrevCPU:  make(map[string][2]uint64),
			sataState:      "unknown",
			refreshTelemCh: make(chan struct{}, 1),
			refreshAsyncCh: make(chan struct{}, 1),
		},
		wireless: agentWirelessState{
			apClients: make(map[string]apClientInfo),
		},
		ops: agentOpsLocks{
			proxyTestSem: make(chan struct{}, 1),
			lanSpeedSem:  make(chan struct{}, 6),
		},
	}
	a.initRuntime(cfg)
	a.startBackgroundWorkers()
	return a
}

func (a *Agent) initRuntime(cfg Config) {
	dbb := dbBridge{a}
	dbb.initSQLiteStore(cfg.DataDir)
	sqlitePrimary := a.sub.db != nil
	a.sub.traffic = NewTrafficCollectorWithMode(cfg.DataDir, sqlitePrimary)
	a.sub.audit = NewClientAuditStoreWithMode(cfg.DataDir, sqlitePrimary)
	dbb.wireSQLiteHooks()
	a.sub.health = NewHealthHistory(cfg.DataDir, cfg.DataDir == routerDataDir && installedRouter)
	a.sub.notify = newNotifier(notifyPath(cfg.DataDir))
	a.sub.bluetooth.aliasPath = dataFile(cfg.DataDir, "bluetooth-aliases.json")
	if installedRouter && cfg.DataDir == routerDataDir {
		a.sub.bluetooth.haDir = a.siteConfig().HAStorageDir()
	}
	a.life.ctx, a.life.cancel = context.WithCancel(context.Background())
	(opsBridge{a}).startAuditWorker()
	a.sub.auth.onAuthMissing = func(path string) {
		a.recordAudit("security", "warn", "鉴权配置文件缺失，管理功能已锁定", map[string]string{
			"path": path,
		})
	}
	_ = a.sub.auth.currentConfig(time.Now())
	a.sub.autopilot.onEvent = (auditRoutes{a}).auditAutopilot
	a.loadAliases()
	a.clients.clientModels = loadClientModels(cfg.DataDir)
	a.restoreRates()
	if cfg.GatewaySSH == "" {
		a.sub.fan.RestorePersisted()
		(opsBridge{a}).recoverPendingNikkiRollback()
	}
	a.life.kernelVersion = readTrim("/proc/sys/kernel/osrelease")
	a.life.osVersion = ""
	for _, line := range strings.Split(readTrim("/etc/openwrt_release"), "\n") {
		if desc, ok := strings.CutPrefix(line, "DISTRIB_DESCRIPTION="); ok {
			a.life.osVersion = strings.Trim(desc, `"' `)
		}
	}
	// Seed the IP maps before either collector starts. No shell commands are
	// needed on an HTTP cache miss.
	a.sub.ctl = newControlPlane(a)
	a.sub.policy6 = newPolicy6State(a)
	if a.sub.db != nil {
		dbb.hydrateFromSQLite(a.life.ctx)
	}
	a.observeClients()
}

func (a *Agent) startBackgroundWorkers() {
	dbb := dbBridge{a}
	if a.sub.db != nil {
		a.startWorker(func() { dbb.migrateLegacyToSQLite(a.life.ctx) })
		a.startWorker(func() { a.sub.db.RunMaintenanceLoop(a.life.ctx) })
		a.startWorker(func() { dbb.refreshClientSparklinesLoop(a.life.ctx) })
	}
	a.startWorker(func() { a.sub.notify.run(a.life.ctx) })
	a.startWorker(a.backgroundProber)
	a.startWorker(a.wanProber)
	a.startWorker(a.telemetryPublisher)
	if a.life.cfg.GatewaySSH != "" {
		a.startWorker(a.gatewaySampler)
		a.startWorker(func() {
			a.clients.discovery.Run(a.life.ctx, a.life.cfg.DataDir, a.siteConfig().GatewayIP, func() map[string]string {
				if s := a.cache.gateway.Load(); s != nil {
					return s.owners
				}
				return nil
			}, a.cache.nameOwners)
		})
		return
	}
	if installedRouter {
		a.startWorker(func() { (opsBridge{a}).listenForRestores(guardian.RestoreSocket) })
		a.startWorker(func() { a.sub.policy6.runReconciler(a.life.ctx) })
	}
	a.startWorker(a.portSampler)
	a.startWorker(a.fanGuardWorker)
	a.startWorker((gatewayBridge{a}).watchWANAddresses)
	if a.life.cfg.DataDir == routerDataDir {
		a.startWorker(func() { a.sub.traffic.watchCountryDB(a.life.ctx) })
	}
	a.startWorker(func() { a.sub.traffic.Run(a.life.ctx, a) })
	a.startWorker(func() { a.sub.traffic.flushLoop(a.life.ctx) })
	a.startWorker(func() { a.sub.ipVendors.Run(a.life.ctx, a.sub.traffic) })
	a.startWorker(func() { a.sub.autopilot.Run(a.life.ctx, a) })
}

func (a *Agent) uiActive() bool {
	return time.Since(time.UnixMilli(a.life.lastUIHit.Load())) < 20*time.Second
}

func (a *Agent) triggerTelemetryRefresh() {
	select {
	case a.cache.refreshTelemCh <- struct{}{}:
	default:
	}
}

var telemetryGzipPool = sync.Pool{New: func() any {
	gz, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
	return gz
}}
