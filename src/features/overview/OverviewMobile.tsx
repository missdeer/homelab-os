import { tr } from "../../i18n/index.ts";
import {
  IconChevronRight as ChevronRight,
  IconTimeMachine as TimeMachine,
  IconContainer as Container,
  IconCpu as Cpu,
  IconSpeed as Speed,
  IconHardDrive as HardDrive,
  IconLaptop as Laptop,
  IconSearch as Search,
  IconTopology as Topology,
  IconWifi as Wifi,
} from "../../components/v5/KubaiIcons";
import type { ClientDevice, NetworkSnapshot } from "../../types/network";
import type { PingProbeItem } from "../../engine/policy6Api";
import { IspCarrierLogo } from "../../components/IspCarrierLogo";
import {
  DualAreaChart,
  VendorLatencyGrid,
  WifiSignalRuler,
  fmtGb,
  fmtMbps,
  fmtUptimeZh,
} from "../../components/v5/UniFiPrimitives";
import { FreshnessBadge, IspHealthBar, type OverviewChartSeries } from "./OverviewWanSection";
import { MobileActiveClientsSection, type SignalDot } from "./OverviewClientsSection";
import { ControllerAPs } from "../hardware/ControllerAPs";

export interface OverviewMobileProps {
  snap: NetworkSnapshot;
  pings: PingProbeItem[] | null;
  onlineCount: number;
  activeTiles: ClientDevice[];
  upPorts: number;
  runningDocker: number;
  chartSeries: OverviewChartSeries;
  total24hGb: number;
  proxySharePct: number;
  signalDots: SignalDot[];
  nvmeDrive: NetworkSnapshot["storage"][number] | undefined;
  sataDrive: NetworkSnapshot["storage"][number] | undefined;
  usLatency: number | undefined;
  weakWifiCount: number;
  clientVolume: (c: ClientDevice) => number;
  volumeText: (c: ClientDevice) => string;
  onOpenClients: () => void;
  onOpenClientDetail: (id: string) => void;
  onOpenTopology: () => void;
  onOpenFloorplan: () => void;
  onOpenHardware: () => void;
  onOpenRadio: () => void;
  onOpenProxy: () => void;
  onOpenSpeed: () => void;
  onOpenDocker: () => void;
  onOpenDrive: () => void;
  onOpenEvents: () => void;
}

export function OverviewMobile({
  snap,
  pings,
  onlineCount,
  activeTiles,
  upPorts,
  runningDocker,
  chartSeries,
  total24hGb,
  proxySharePct,
  signalDots,
  nvmeDrive,
  sataDrive,
  usLatency,
  weakWifiCount,
  clientVolume,
  volumeText,
  onOpenClients,
  onOpenClientDetail,
  onOpenTopology,
  onOpenFloorplan,
  onOpenHardware,
  onOpenRadio,
  onOpenProxy,
  onOpenSpeed,
  onOpenDocker,
  onOpenDrive,
  onOpenEvents,
}: OverviewMobileProps) {
  const shortcuts = [
    { id: "topo", label: tr("拓扑"), icon: Topology, onClick: onOpenTopology },
    { id: "docker", label: tr("容器"), icon: Container, onClick: onOpenDocker },
    { id: "drive", label: tr("存储"), icon: HardDrive, onClick: onOpenDrive },
  ] as const;

  const isStale = snap.freshness === "stale";
  const isPaused = snap.freshness === "paused";
  const dotClass = isStale
    ? "bg-[var(--u5-warn)] shadow-[0_0_0_3px_var(--u5-warn-soft)]"
    : isPaused
      ? "bg-[var(--u5-ink-3)]"
      : "bg-[var(--u5-ok)] shadow-[0_0_0_3px_var(--u5-ok-soft)]";

  return (
    <div className="flex flex-col gap-4 bg-[var(--u5-m-bg)] px-4 pt-2 pb-6">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if ("serviceWorker" in navigator) {
                void navigator.serviceWorker
                  .getRegistration()
                  .then((reg) => reg?.update())
                  .catch((err: unknown) => {
                    if (!(err instanceof DOMException && err.name === "AbortError")) {
                      console.warn("[OverviewMobile] SW update failed:", err);
                    }
                  });
              }
              window.location.reload();
            }}
            aria-label={tr("刷新页面")}
            className="u5-glass-pill !px-3.5 !gap-2 active:scale-[0.97]"
          >
            <span className={`h-2.5 w-2.5 rounded-full ${dotClass}`} />
            <span className="text-[length:var(--u5-fs-md)] font-semibold tracking-[-0.01em] text-[var(--u5-ink)]">HomeLab</span>
          </button>
          <FreshnessBadge freshness={snap.freshness} />
        </div>

        <div className="u5-glass-pill">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("homelab:open-search"))}
            aria-label={tr("全局搜索")}
          >
            <Search size={17} strokeWidth={1.9} />
          </button>
          <button type="button" onClick={onOpenEvents} aria-label={tr("系统与连接日志")}>
            <TimeMachine size={17} strokeWidth={1.9} />
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 px-1">
        <button type="button" onClick={onOpenHardware} className="flex min-w-0 items-center gap-2 text-left active:opacity-75">
          <span className="u5-mono truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink-2)]">
            {snap.router.gatewayIp || "—"}
          </span>
        </button>

        <div className="u5-mono flex shrink-0 items-center gap-3 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]">
          <button type="button" onClick={onOpenHardware} className="inline-flex items-center gap-1 active:opacity-70" aria-label={tr("在线网口")}>
            <Cpu size={14} className="text-[var(--u5-ink-3)]" />
            <span>{upPorts}</span>
          </button>
          <button type="button" onClick={onOpenRadio} className="inline-flex items-center gap-1 active:opacity-70" aria-label={tr("无线 AP")}>
            <Wifi size={14} className="text-[var(--u5-ink-3)]" />
            <span>{snap.router.remoteGateway && snap.router.acState !== "online" ? "—" : snap.apNodes.length}</span>
          </button>
          <button type="button" onClick={onOpenClients} className="inline-flex items-center gap-1 active:opacity-70" aria-label={tr("在线终端")}>
            <Laptop size={14} className="text-[var(--u5-ink-3)]" />
            <span>{onlineCount}</span>
          </button>
          <button type="button" onClick={onOpenDocker} className="inline-flex items-center gap-1 active:opacity-70" aria-label={tr("运行容器")}>
            <Container size={14} className="text-[var(--u5-ink-3)]" />
            <span>{runningDocker}</span>
          </button>
        </div>
      </div>

      <section className="u5-m-card flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <span className="text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">{tr("网络活动")}</span>
            <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{chartSeries.span || "24H"}</span>
          </div>
          <button type="button" onClick={onOpenProxy} className="inline-flex items-center gap-0.5 text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-blue)]">
            <span>{tr("查看全部")}</span>
          </button>
        </div>

        <div className="u5-mono flex items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-3.5 text-[length:var(--u5-fs-md)] font-semibold">
            <span className="text-[var(--rate-up)]">↑ {fmtMbps(snap.router.wan1UpMbps)}</span>
            <span className="text-[var(--rate-down)]">↓ {fmtMbps(snap.router.wan1DownMbps)}</span>
          </div>
          <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-2)]">24h {fmtGb(total24hGb)}</span>
        </div>

        <DualAreaChart
          downSeries={chartSeries.down}
          upSeries={chartSeries.up}
          xLabels={chartSeries.labels}
          height={146}
        />
      </section>

      <section className="u5-m-card flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">{tr("ISP 健康")}</span>
          <span className="u5-mono shrink-0 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{snap.router.wanIp || "—"}</span>
        </div>

        <div className="flex items-center gap-2">
          <IspCarrierLogo carrierId={snap.router.ispCarrierId} size={18} />
          <span className="truncate text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">
            {snap.router.ispDisplay || snap.router.ispName}
          </span>
        </div>

        <IspHealthBar timeline={snap.ispTimeline} emptyTone="ok" />

        <VendorLatencyGrid
          pings={pings}
          fallbackDirectMs={snap.router.wan1LatencyMs}
          fallbackProxyMs={usLatency}
        />

        <button
          type="button"
          onClick={onOpenSpeed}
          className="mt-0.5 flex h-[42px] w-full items-center justify-center gap-2 rounded-[var(--u5-r-panel)] bg-[var(--u5-subtle)] text-[length:var(--u5-fs-md)] font-medium text-[var(--u5-blue)] transition active:bg-[var(--u5-hover)]"
        >
          <Speed size={16} strokeWidth={1.9} />
          <span>{tr("一键测速")}</span>
        </button>
      </section>

      {snap.router.acState && <ControllerAPs snap={snap} onOpen={onOpenRadio} />}
      {!snap.router.remoteGateway && <section className="u5-m-card flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <span className="text-[length:var(--u5-fs-lg)] font-semibold text-[var(--u5-ink)]">{tr("无线覆盖")}</span>
            <span className={`text-[length:var(--u5-fs-sm)] font-medium ${weakWifiCount === 0 ? "text-[var(--u5-ok)]" : "text-[var(--u5-warn)]"}`}>
              {weakWifiCount === 0 ? tr("5G 良好") : tr("5G {0} 台弱信号", weakWifiCount)}
            </span>
          </div>
          <button type="button" onClick={onOpenFloorplan} className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-blue)]">
            {tr("户型图")}
          </button>
        </div>

        <WifiSignalRuler dots={signalDots} compact />
      </section>}

      <section className="grid grid-cols-3 gap-2.5">
        {shortcuts.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="flex items-center justify-center gap-2 rounded-[var(--u5-r-panel)] bg-[var(--u5-surface)] py-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)] transition active:bg-[var(--u5-hover)] dark:shadow-none"
            >
              <Icon size={17} strokeWidth={1.8} className="text-[var(--u5-ink-2)]" />
              <span className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">{item.label}</span>
            </button>
          );
        })}
      </section>

      <MobileActiveClientsSection
        activeTiles={snap.router.remoteGateway ? snap.clients.filter((c) => c.online) : activeTiles}
        onlineCount={onlineCount}
        clientVolume={clientVolume}
        volumeText={volumeText}
        onOpenClients={onOpenClients}
        onOpenClientDetail={onOpenClientDetail}
      />

      <section className="u5-m-card divide-y divide-[var(--u5-hairline)] text-[length:var(--u5-fs-base)]">
        {!snap.router.remoteGateway && <button type="button" onClick={onOpenProxy} className="flex min-h-[48px] w-full items-center justify-between px-4 py-2.5 text-left active:bg-[var(--u5-hover)]">
          <span className="text-[var(--u5-ink)]">{tr("代理分流")}</span>
          <span className="u5-mono inline-flex items-center gap-1.5 text-[length:var(--u5-fs-base)] text-[var(--u5-ink-2)]">
            <span>{snap.mihomo.mode === "rule" ? tr("规则") : snap.mihomo.mode === "global" ? tr("全局") : tr("直连")} {proxySharePct}%</span>
            <ChevronRight size={14} className="text-[var(--u5-ink-3)]" />
          </span>
        </button>}
        <div className="flex min-h-[48px] items-center justify-between px-4 py-2.5">
          <span className="text-[var(--u5-ink)]">Tailscale</span>
          <span className={`u5-mono text-[length:var(--u5-fs-base)] ${snap.tailscale.online ? "text-[var(--u5-ok)]" : "text-[var(--u5-ink-3)]"}`}>
            {snap.tailscale.online ? snap.tailscale.subnet || tr("在线") : tr("离线")}
          </span>
        </div>
        <button type="button" onClick={onOpenHardware} className="flex min-h-[48px] w-full items-center justify-between px-4 py-2.5 text-left active:bg-[var(--u5-hover)]">
          <span className="text-[var(--u5-ink)]">{tr("网关负载与温控")}</span>
          <span className="u5-mono inline-flex items-center gap-1.5 text-[length:var(--u5-fs-base)] text-[var(--u5-ink-2)]">
            <span>
              {typeof snap.router.cpuLoadPct === "number" ? `${snap.router.cpuLoadPct.toFixed(0)}%` : "—"}{" "}
              {typeof snap.router.memUsedGb === "number" && typeof snap.router.memTotalGb === "number"
                ? `${snap.router.memUsedGb.toFixed(1)}/${snap.router.memTotalGb.toFixed(0)}G`
                : "—"}
              {typeof snap.router.tempC === "number" && snap.router.tempC > 0 ? `  ${Math.round(snap.router.tempC)}°C` : ""}
            </span>
            <ChevronRight size={14} className="text-[var(--u5-ink-3)]" />
          </span>
        </button>
        <button type="button" onClick={onOpenDrive} className="flex min-h-[48px] w-full items-center justify-between px-4 py-2.5 text-left active:bg-[var(--u5-hover)]">
          <span className="text-[var(--u5-ink)]">{tr("存储与运行时间")}</span>
          <span className="u5-mono inline-flex items-center gap-1.5 text-[length:var(--u5-fs-base)] text-[var(--u5-ink-2)]">
            <span>
              {nvmeDrive?.tempC ? `${Math.round(nvmeDrive.tempC)}°C` : "—"}
              {sataDrive?.state === "standby" ? tr(" 休眠") : ""}  {fmtUptimeZh(snap.router.uptimeSec)}
            </span>
            <ChevronRight size={14} className="text-[var(--u5-ink-3)]" />
          </span>
        </button>
      </section>
    </div>
  );
}
