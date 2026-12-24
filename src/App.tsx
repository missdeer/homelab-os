import { tr } from "./i18n/index.ts";
import { Suspense, lazy, memo, useCallback, useEffect, useState, type ReactNode } from "react";
import { keepPageFor } from "./engine/pageUpdate.ts";
import { LiveRefresh } from "./engine/visiblePolling";
import type { MihomoMode } from "./types/network";
import {
  closeLiveMihomoConnection,
  sendLiveClientAlias,
  sendLiveDhcpStatic,
  sendLiveDockerAction,
  sendLiveMihomoDelay,
  sendLiveMihomoMode,
  sendLiveMihomoSelect,
  updateLiveMihomoRules,
} from "./engine/liveAdapter";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { StatusPulseDot } from "./components/ui/Primitives";
import { ControlStatusBar } from "./components/control/ControlStatusBar";
import { N150Defs } from "./components/N150Defs";
import type { SearchTarget } from "./components/GlobalSearch";
import { UniFiShell, type TopTabItem, type V5Module } from "./components/v5/UniFiShell";
import { AuthGate } from "./components/v5/AuthGate";
import { CapsuleSeg, OutlineSeg } from "./components/v5/UniFiPrimitives";
import type { TopologySubTab } from "./components/v5/TopologyV5";
import type { ClientsSubTab } from "./components/v5/ClientsV5";
import type { HardwareSubTab } from "./components/v5/HardwareRadioV5";
import type { ProxySubTab } from "./components/v5/ProxyV5";
import type { PolicySubTab } from "./components/v5/PolicyV5";
import type { SpeedMode } from "./components/v5/SpeedV5";
import type { DockerV5Props } from "./components/v5/DockerDriveV5";
import type { ConsoleDestination } from "./components/v5/MobileConsoleV6";
import { useCompactLayout } from "./hooks/useCompactLayout";
import { useAuth } from "./hooks/useAuth";
import { useTheme } from "./hooks/useTheme";
import { useRouter, type AppRoute } from "./hooks/useRouter";
import type { DriveSection } from "./features/drive/DriveView";
import type { SettingKey } from "./features/settings/SettingsNavConfig";
import { telemetryStore, useTelemetryControl, useTelemetrySlice } from "./store/telemetryStore";
import type { ThemePreference } from "./utils/theme";

// Route-level code splitting for every heavy console module
const loadOverview = () => import("./components/v5/OverviewV5");
const loadTopology = () => import("./components/v5/TopologyV5");
const loadClients = () => import("./components/v5/ClientsV5");
const loadHardware = () => import("./components/v5/HardwareRadioV5");
const loadTimeline = () => import("./features/timeline/TimelineView");
const loadProxy = () => import("./components/v5/ProxyV5");
const loadPolicy = () => import("./components/v5/PolicyV5");
const loadConsole = () => import("./components/v5/MobileConsoleV6");
const loadSpeed = () => import("./components/v5/SpeedV5");
const loadDocker = () => import("./features/docker/DockerView");
const loadDrive = () => import("./features/drive/DriveView");
const loadSettings = () => import("./components/v5/SettingsV5");

const MODULE_PRELOADERS: Record<V5Module, () => Promise<unknown>> = {
  overview: loadOverview,
  topology: loadTopology,
  clients: loadClients,
  hardware: loadHardware,
  timeline: loadTimeline,
  proxy: loadProxy,
  policy: loadPolicy,
  console: loadConsole,
  speed: loadSpeed,
  docker: loadDocker,
  drive: loadDrive,
  settings: loadSettings,
};

const OverviewV5 = lazy(() => loadOverview().then((m) => ({ default: m.OverviewV5 })));
const TopologyV5 = lazy(() => loadTopology().then((m) => ({ default: m.TopologyV5 })));
const ClientsV5 = lazy(() => loadClients().then((m) => ({ default: m.ClientsV5 })));
const HardwareRadioV5 = lazy(() => loadHardware().then((m) => ({ default: m.HardwareRadioV5 })));
const TimelineView = lazy(() => loadTimeline().then((m) => ({ default: m.TimelineView })));
const ProxyV5 = lazy(() => loadProxy().then((m) => ({ default: m.ProxyV5 })));
const PolicyV5 = lazy(() => loadPolicy().then((m) => ({ default: m.PolicyV5 })));
const MobileConsoleV6 = lazy(() => loadConsole().then((m) => ({ default: m.MobileConsoleV6 })));
const SpeedV5 = lazy(() => loadSpeed().then((m) => ({ default: m.SpeedV5 })));
const DockerV5 = lazy(() => loadDocker().then((m) => ({ default: m.DockerV5 })));
const DriveV5 = lazy(() => loadDrive().then((m) => ({ default: m.DriveV5 })));
const SettingsV5 = lazy(() => loadSettings().then((m) => ({ default: m.SettingsV5 })));

const MODULE_TABS: Record<V5Module, TopTabItem[]> = {
  overview: [{ id: "dashboard", label: tr("网络概览") }],
  topology: [
    { id: "flow", label: tr("拓扑图") },
    { id: "floorplan", label: tr("户型图") },
  ],
  clients: [
    { id: "list", label: tr("网络终端") },
    { id: "bluetooth", label: tr("蓝牙终端") },
  ],
  hardware: [
    { id: "ports", label: tr("端口与硬件") },
    { id: "radio", label: tr("射频与信道") },
  ],
  timeline: [{ id: "main", label: tr("时光机") }],
  proxy: [
    { id: "overview", label: tr("全球流向") },
    { id: "policy", label: tr("分流策略") },
    { id: "flows", label: tr("实时连接") },
  ],
  policy: [
    { id: "zones", label: tr("安全域矩阵") },
    { id: "unified", label: tr("策略总表") },
    { id: "device", label: tr("设备限速") },
  ],
  console: [{ id: "main", label: tr("控制台") }],
  speed: [{ id: "main", label: tr("即时测速") }],
  docker: [{ id: "main", label: tr("容器服务") }],
  drive: [{ id: "usage", label: tr("共享存储") }],
  settings: [{ id: "main", label: tr("网关设置") }],
};

const SPEED_MODE_OPTIONS: Array<{ id: SpeedMode; label: string }> = [
  { id: "wan", label: tr("外网") },
  { id: "lan", label: tr("内网") },
  { id: "proxy", label: tr("代理") },
];

interface ActiveModuleViewProps {
  route: AppRoute;
  liveActive: boolean;
  flowInitialQuery: string;
  speedMode: SpeedMode;
  speedModes: ReactNode;
  themePref: ThemePreference;
  onChangeThemePref: (pref: ThemePreference) => void;
  onNavigate: (next: Partial<AppRoute>) => void;
  onSelectModule: (mod: V5Module, tab?: string) => void;
  onSelectTab: (tab: string) => void;
  onOpenClient: (id: string) => void;
  onCloseClient: () => void;
  onCloseSettingsSection: () => void;
  onOpenDevicePolicy: (mac: string) => void;
  onOpenTimeline: (mac?: string) => void;
  onSetFlowInitialQuery: (q: string) => void;
  onMobileConsoleNav: (dest: ConsoleDestination) => void;
  onSpeedRunningChange: (running: boolean) => void;
  onDockerAction: DockerV5Props["onDockerAction"];
}

const ActiveModuleView = memo(function ActiveModuleView({
  route,
  liveActive,
  flowInitialQuery,
  speedMode,
  speedModes,
  themePref,
  onChangeThemePref,
  onNavigate,
  onSelectModule,
  onSelectTab,
  onOpenClient,
  onCloseClient,
  onCloseSettingsSection,
  onOpenDevicePolicy,
  onOpenTimeline,
  onSetFlowInitialQuery,
  onMobileConsoleNav,
  onSpeedRunningChange,
  onDockerAction,
}: ActiveModuleViewProps) {
  const activeModule = route.module;
  const remote = useTelemetrySlice((s) => s.snap.router.remoteGateway);
  if (remote && (activeModule === "policy" || activeModule === "proxy" || (activeModule === "speed" && speedMode === "proxy"))) {
    return (
      <div role="status" className="flex flex-col items-center gap-4 p-5 text-sm text-[var(--u5-ink-2)]">
        {speedModes}
        {activeModule === "policy" ? tr("远程网关仅支持只读监测") : tr("未连接 Mihomo")}
      </div>
    );
  }

  switch (activeModule) {
    case "overview":
      return (
        <OverviewV5
          onOpenClients={() => onSelectModule("clients")}
          onOpenClientDetail={onOpenClient}
          onOpenTopology={() => onSelectModule("topology", "flow")}
          onOpenFloorplan={() => onSelectModule("topology", "floorplan")}
          onOpenHardware={() => onSelectModule("hardware", "ports")}
          onOpenRadio={() => onSelectModule("hardware", "radio")}
          onOpenProxy={() => onSelectModule("proxy")}
          onOpenPolicy={() => onSelectModule("policy", "zones")}
          onOpenSpeed={() => onSelectModule("speed")}
          onOpenDocker={() => onSelectModule("docker")}
          onOpenDrive={() => onSelectModule("drive")}
          onOpenEvents={() => onOpenTimeline()}
        />
      );
    case "topology":
      return (
        <TopologyV5
          subTab={route.tab as TopologySubTab}
          onSubTabChange={(t) => onSelectTab(t)}
          onSelectClient={onOpenClient}
        />
      );
    case "clients":
      return (
        <ClientsV5
          live={liveActive}
          subTab={route.tab as ClientsSubTab}
          onSubTabChange={(t) => onSelectTab(t)}
          selectedClientId={route.clientId}
          onSelectClient={onOpenClient}
          onCloseClient={onCloseClient}
          onOpenPolicy={onOpenDevicePolicy}
          onOpenTimeline={onOpenTimeline}
          onToggleFixedIp={(id) => {
            const target = telemetryStore.getSnapshot().clients.find((c) => c.id === id);
            if (target) {
              void sendLiveDhcpStatic(target.mac, target.ip, target.name, !target.fixedIp).then((ok) => {
                if (ok) void telemetryStore.refreshNow();
              });
            }
          }}
          onUpdateAlias={async (id, alias) => {
            const target = telemetryStore.getSnapshot().clients.find((c) => c.id === id);
            if (!target?.mac) return false;
            const ok = await sendLiveClientAlias(target.mac, alias);
            if (ok) void telemetryStore.refreshNow();
            return ok;
          }}
          onOpenFlows={(clientQuery?: string) => {
            onSetFlowInitialQuery(clientQuery ?? "");
            onNavigate({ module: "proxy", tab: "flows", clientId: null });
          }}
        />
      );
    case "hardware":
      return (
        <HardwareRadioV5
          subTab={route.tab as HardwareSubTab}
          onSubTabChange={(t) => onSelectTab(t)}
          onSelectClient={onOpenClient}
          onNavigateMobileHub={(dest) => {
            if (dest === "radio") onSelectTab("radio");
            else onSelectModule(dest);
          }}
        />
      );
    case "timeline":
      return (
        <TimelineView
          mac={route.policyMac}
          onSelectMac={onOpenTimeline}
          onSelectClient={onOpenClient}
          onBack={() => onSelectModule("console")}
        />
      );
    case "proxy":
      return (
        <ProxyV5
          subTab={route.tab as ProxySubTab}
          initialFlowQuery={flowInitialQuery}
          onSubTabChange={(t) => onSelectTab(t)}
          onChangeMode={async (mode: MihomoMode) => {
            const ok = await keepPageFor(sendLiveMihomoMode(mode));
            if (ok) await telemetryStore.refreshNow(true);
          }}
          onSelectProxy={async (group, node) => {
            const ok = await keepPageFor(sendLiveMihomoSelect(group, node));
            if (ok) await telemetryStore.refreshNow(true);
          }}
          onTestDelay={async (node) => {
            const result = await keepPageFor(sendLiveMihomoDelay(node));
            if (result !== "failed") await telemetryStore.refreshNow(true);
          }}
          onUpdateRules={async () => {
            const ok = await keepPageFor(updateLiveMihomoRules());
            if (ok) await telemetryStore.refreshNow(true);
          }}
          onTerminateFlow={async (id) => {
            const ok = await keepPageFor(closeLiveMihomoConnection(id));
            if (ok) await telemetryStore.refreshNow(true);
          }}
        />
      );
    case "policy":
      return (
        <PolicyV5
          subTab={route.tab as PolicySubTab}
          initialMac={route.policyMac}
          onSubTabChange={(t) => onSelectTab(t)}
        />
      );
    case "console":
      return <MobileConsoleV6 onNavigate={onMobileConsoleNav} />;
    case "speed":
      return (
        <SpeedV5
          mode={speedMode}
          modePicker={speedModes}
          onRunningChange={onSpeedRunningChange}
        />
      );
    case "docker":
      return <DockerV5 onDockerAction={onDockerAction} />;
    case "drive":
      return <DriveV5 section={route.tab as DriveSection} onSelectSection={onSelectTab} />;
    case "settings":
      return (
        <SettingsV5
          section={route.tab as SettingKey | "main"}
          onSelectSection={onSelectTab}
          onCloseSection={onCloseSettingsSection}
          live={liveActive}
          themePref={themePref}
          onChangeThemePref={onChangeThemePref}
        />
      );
  }
});

export function App() {
  const compact = useCompactLayout();
  const { authState, unlock, retry } = useAuth(true);
  const { route, routeKey, navigate, selectModule, selectTab, openClient, closeClient, closeSettingsSection, openDevicePolicy, openTimeline } = useRouter();
  const { liveReady, liveOffline, live, pausedForSpeed, freshness } = useTelemetryControl();
  const remote = useTelemetrySlice((s) => s.snap.router.remoteGateway);
  const disconnected = useTelemetrySlice((s) => s.snap.router.remoteGateway && !s.snap.ports.length);
  const [flowInitialQuery, setFlowInitialQuery] = useState("");

  const activeModule = route.module;
  const { themePref, setThemePref, dark, toggleTheme } = useTheme();

  const needsFullTelemetry = activeModule === "proxy" || activeModule === "clients";
  useEffect(() => {
    telemetryStore.setNeedsFull(needsFullTelemetry);
  }, [needsFullTelemetry]);

  useEffect(() => {
    return telemetryStore.startPolling(authState === "authenticated" && live && !pausedForSpeed);
  }, [authState, live, pausedForSpeed]);

  useEffect(() => {
    if (authState !== "authenticated") return;
    const preload = async () => {
      try {
        await MODULE_PRELOADERS[activeModule]();
      } catch (err) {
        void err;
      }
    };
    void preload();
  }, [authState, activeModule]);

  const goToSearchTarget = useCallback(
    (target: SearchTarget) => {
      if (target.kind === "device") {
        openClient(target.clientId);
        return;
      }
      selectModule(target.module, target.tab);
    },
    [openClient, selectModule],
  );

  const handleMobileConsoleNav = useCallback(
    (dest: ConsoleDestination) => {
      if (dest === "floorplan") selectModule("topology", "floorplan");
      else if (dest === "hardware") selectModule("hardware", "ports");
      else if (dest === "radio") selectModule("hardware", "radio");
      else if (dest === "policy-zones") selectModule("policy", "zones");
      else if (dest === "policy-device") selectModule("policy", "device");
      else selectModule(dest);
    },
    [selectModule],
  );

  const handleOpenDeviceByMac = useCallback(
    (mac: string) => {
      const hit = telemetryStore
        .getSnapshot()
        .clients.find((c) => c.mac.toUpperCase() === mac.toUpperCase());
      if (!hit) return false;
      openClient(hit.id);
      return true;
    },
    [openClient],
  );

  const handleSpeedRunningChange = useCallback((running: boolean) => {
    telemetryStore.setPausedForSpeed(running);
  }, []);

  const handleDockerAction: DockerV5Props["onDockerAction"] = useCallback(async (id, action, token) => {
    const ok = await keepPageFor(sendLiveDockerAction(id, action, token));
    if (ok) void telemetryStore.refreshNow();
    return ok;
  }, []);

  const speedMode = (route.module === "speed" ? route.tab : "wan") as SpeedMode;
  const speedModes =
    activeModule === "speed" &&
    (compact ? (
      <OutlineSeg<SpeedMode>
        ariaLabel={tr("测速模式")}
        className="u5-speed-modes"
        value={speedMode}
        onChange={(m) => selectTab(m)}
        options={SPEED_MODE_OPTIONS}
      />
    ) : (
      <CapsuleSeg<SpeedMode>
        className="u5-speed-modes"
        value={speedMode}
        onChange={(m) => selectTab(m)}
        options={SPEED_MODE_OPTIONS}
      />
    ));

  if (authState === "checking") {
    return <div className="min-h-dvh w-full bg-[var(--u5-canvas)]" />;
  }
  if (authState === "locked") {
    return <AuthGate onUnlocked={unlock} />;
  }
  if (authState === "offline") {
    return (
      <div className="flex min-h-dvh w-full flex-col items-center justify-center gap-3 bg-[var(--u5-canvas)] px-6 text-center text-[var(--u5-ink)]">
        <div className="text-[length:var(--u5-fs-md)] font-semibold">{tr("无法连接网关")}</div>
        <button type="button" onClick={retry} className="u5-btn u5-btn-primary">
          {tr("重试连接")}
        </button>
      </div>
    );
  }

  const liveActive = live && !liveOffline && !pausedForSpeed;

  return (
    <>
      <N150Defs />
      <UniFiShell
        activeModule={activeModule}
        onSelectModule={(mod) => selectModule(mod)}
        tabs={MODULE_TABS[activeModule]}
        activeTab={MODULE_TABS[activeModule].length === 1 ? MODULE_TABS[activeModule][0].id : route.tab}
        onSelectTab={(tab) => selectTab(tab)}
        live={live}
        liveOffline={liveOffline}
        freshness={freshness}
        pausedForSpeed={pausedForSpeed}
        onToggleLive={telemetryStore.toggleLive}
        dark={dark}
        onToggleTheme={toggleTheme}
        onSearchGo={goToSearchTarget}
        statusBar={liveReady && (remote ? (
          disconnected && <div role="status" className="p-2 text-center text-sm text-[var(--u5-warn)]">{tr("无法连接主路由，正在重试…")}</div>
        ) : <ControlStatusBar onOpenDevice={handleOpenDeviceByMac} />)}
      >
        {!liveReady ? (
          <div className="flex min-h-[60vh] flex-col items-center justify-center gap-2 p-8 text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">
            <StatusPulseDot tone={liveOffline ? "amber" : "green"} pulse={!liveOffline} />
            <span>{liveOffline ? tr("无法连接主路由，正在重试…") : tr("正在读取实时遥测…")}</span>
          </div>
        ) : (
          <LiveRefresh.Provider value={liveActive}>
            <ErrorBoundary key={activeModule} resetKey={routeKey}>
              <Suspense
                fallback={
                  <div className="flex min-h-[40vh] items-center justify-center text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">
                    {tr("加载中…")}
                  </div>
                }
              >
                <div
                  role="tabpanel"
                  aria-label={MODULE_TABS[activeModule].find((t) => t.id === route.tab)?.label ?? MODULE_TABS[activeModule][0].label}
                  className="flex min-h-0 min-w-0 flex-1 flex-col"
                >
                  <ActiveModuleView
                    route={route}
                    liveActive={liveActive}
                    flowInitialQuery={flowInitialQuery}
                    speedMode={speedMode}
                    speedModes={speedModes}
                    themePref={themePref}
                    onChangeThemePref={setThemePref}
                    onNavigate={navigate}
                    onSelectModule={selectModule}
                    onSelectTab={selectTab}
                    onOpenClient={openClient}
                    onCloseClient={closeClient}
                    onCloseSettingsSection={closeSettingsSection}
                    onOpenDevicePolicy={openDevicePolicy}
                    onOpenTimeline={openTimeline}
                    onSetFlowInitialQuery={setFlowInitialQuery}
                    onMobileConsoleNav={handleMobileConsoleNav}
                    onSpeedRunningChange={handleSpeedRunningChange}
                    onDockerAction={handleDockerAction}
                  />
                </div>
              </Suspense>
            </ErrorBoundary>
          </LiveRefresh.Provider>
        )}
      </UniFiShell>
    </>
  );
}

export default App;
