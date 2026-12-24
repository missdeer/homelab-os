import { tr } from "../../i18n/index.ts";
import React from "react";
import { LiveRefresh, pollVisible } from "../../engine/visiblePolling";
import { httpGet } from "../../lib/http";
import {
  IconSpeed as Speed,
  IconBell as Bell,
  IconChevronRight as ChevronRight,
  IconClock as Clock,
  IconContainer as Box,
  IconCpu as Cpu,
  IconHardDrive as HardDrive,
  IconTimeMachine as TimeMachine,
  IconRadio as Radio,
  IconSearch as Search,
  IconSettings as Settings,
  IconShieldCheck as ShieldCheck,
  IconWifi as Wifi,
} from "./KubaiIcons";
import type { NetworkSnapshot } from "../../types/network";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { MobileGlassHeader } from "./UniFiPrimitives";

function isAbortError(err: unknown): boolean {
  return (err instanceof DOMException || err instanceof Error) && err.name === "AbortError";
}

const selectConsoleSlice = (s: TelemetryState) => ({
  ports: s.snap.ports,
  docker: s.snap.docker,
  tempC: s.snap.router.tempC,
  ispPeakMbps: s.snap.router.ispPeakMbps,
  clients: s.snap.clients,
  storage: s.snap.storage,
  apNodes: s.snap.apNodes,
  systemEvents: s.snap.systemEvents,
});

export type ConsoleDestination =
  | "speed"
  | "floorplan"
  | "hardware"
  | "radio"
  | "policy-device"
  | "policy-zones"
  | "timeline"
  | "docker"
  | "drive"
  | "settings";

interface MobileConsoleV6Props {
  snap?: NetworkSnapshot;
  unreadAlarms?: number;
  onNavigate: (dest: ConsoleDestination) => void;
}

export function recoveryLabel(data: { pending?: boolean; manual?: boolean; restoring?: boolean; guardianAlive?: boolean } | null) {
  if (data?.manual) return tr("需要人工检查");
  if (data?.restoring) return tr("正在还原");
  if (data?.pending === true) return tr("变更待确认");
  if (data?.guardianAlive === false) return tr("守护失联");
  if (data?.pending === false && data.guardianAlive === true) return tr("正常");
  return data?.pending === false ? tr("无待确认变更，守护状态未知") : tr("状态未知");
}

export function RecoveryStatus() {
  const live = React.useContext(LiveRefresh);
  const [alertText, setAlertText] = React.useState<string | null>(null);
  React.useEffect(() => {
    let controller: AbortController | undefined;
    const refresh = async () => {
      controller?.abort();
      if (document.hidden) return;
      controller = new AbortController();
      const { signal } = controller;
      const current = controller;
      const timeout = window.setTimeout(() => current.abort(), 5000);
      try {
        const data = await httpGet<{ pending?: boolean; manual?: boolean; restoring?: boolean; guardianAlive?: boolean }>("/api/v1/recovery", {
          signal,
          cache: "no-store",
          credentials: "same-origin",
          timeoutMs: 5000,
        });
        if (!signal.aborted) {
          const actionable = Boolean(data?.manual || data?.restoring || data?.pending === true || data?.guardianAlive === false);
          setAlertText(actionable ? recoveryLabel(data) : null);
        }
      } catch (err) {
        if (!isAbortError(err)) console.warn("Failed to load recovery status", err);
        if (signal === controller?.signal) setAlertText(null);
      } finally {
        window.clearTimeout(timeout);
      }
    };
    return pollVisible(
      refresh,
      () => {
        controller?.abort();
        controller = undefined;
      },
      15000,
      live,
    );
  }, [live]);
  if (!alertText) return null;
  return <span role="status" className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-warn)]">SafeOps {alertText}</span>;
}

interface ConsoleListRow {
  dest: ConsoleDestination;
  title: string;
  value?: string;
  tileCls: string;
  icon: React.ReactNode;
}

/**
 * Mobile Console Hub (Target of right 4+1 Orb).
 * - Shows top alert banner ONLY when unreadAlarms > 0 (never an alarming orange card when healthy).
 * - 2x2 quick-access grid for high-frequency tools + clean grouped single-line settings rows.
 */
export function MobileConsoleV6({ snap, unreadAlarms, onNavigate }: MobileConsoleV6Props) {
  const storeSlice = useTelemetrySlice(selectConsoleSlice, shallowEqual);
  const ports = snap ? snap.ports : storeSlice.ports;
  const docker = snap ? snap.docker : storeSlice.docker;
  const tempC = snap ? snap.router.tempC : storeSlice.tempC;
  const ispPeakMbps = snap ? snap.router.ispPeakMbps : storeSlice.ispPeakMbps;
  const clients = snap ? snap.clients : storeSlice.clients;
  const storage = snap ? snap.storage : storeSlice.storage;
  const apNodes = snap ? snap.apNodes : storeSlice.apNodes;
  const systemEvents = snap ? snap.systemEvents : storeSlice.systemEvents;
  const resolvedUnreadAlarms =
    unreadAlarms ??
    systemEvents.filter((e) => e.severity === "warning" || e.severity === "critical").length;

  const upPorts = ports.filter((p) => p.status !== "down").length;
  const runningDocker = docker.filter((d) => d.status === "running").length;
  const tempStr = typeof tempC === "number" && tempC > 0 ? `${Math.round(tempC)}°C` : "";
  const wirelessCount = clients.filter((c) => c.online && (c.band === "5g" || c.band === "2.4g" || c.band === "iot")).length;
  const storageUsedPct = (() => {
    const dataDrives = storage.filter((d) => !d.mountPoint || d.mountPoint !== "/");
    const total = dataDrives.reduce((s, d) => s + (d.totalGb || 0), 0);
    const used = dataDrives.reduce((s, d) => s + (d.usedGb || 0), 0);
    return total > 0 ? `${Math.round((used / total) * 100)}%` : "";
  })();

  const quickTiles: Array<{
    dest: ConsoleDestination;
    title: string;
    metric: string;
    tileCls: string;
    icon: React.ReactNode;
  }> = [
    {
      dest: "speed",
      title: tr("即时测速"),
      metric: ispPeakMbps && ispPeakMbps > 0 ? tr("带宽 {0} Mbps", Math.round(ispPeakMbps)) : "",
      tileCls: "bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]",
      icon: <Speed size={18} strokeWidth={1.9} variant="line-duo" />,
    },
    {
      dest: "floorplan",
      title: tr("户型与信号"),
      metric: apNodes.length > 0 ? tr("{0} 个 AP", apNodes.length) : "",
      tileCls: "bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]",
      icon: <Wifi size={18} strokeWidth={1.9} variant="line-duo" />,
    },
    {
      dest: "hardware",
      title: tr("硬件与网口"),
      metric: [tempStr, tr("{0} 口", upPorts)].filter(Boolean).join(" / "),
      tileCls: "bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]",
      icon: <Cpu size={18} strokeWidth={1.9} variant="line-duo" />,
    },
    {
      dest: "radio",
      title: tr("无线与射频"),
      metric: wirelessCount > 0 ? tr("{0} 终端", wirelessCount) : tr("{0} 个 AP", apNodes.length),
      tileCls: "bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]",
      icon: <Radio size={18} strokeWidth={1.9} variant="line-duo" />,
    },
  ];

  const securityRows: ConsoleListRow[] = [
    {
      dest: "policy-device",
      title: tr("设备限速与排期"),
      tileCls: "bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]",
      icon: <Clock size={17} strokeWidth={1.85} variant="line-duo" />,
    },
    {
      dest: "policy-zones",
      title: tr("安全域与防火墙"),
      tileCls: "bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]",
      icon: <ShieldCheck size={17} strokeWidth={1.85} variant="line-duo" />,
    },
  ];

  const serviceRows: ConsoleListRow[] = [
    {
      dest: "timeline",
      title: tr("时光机"),
      tileCls: "bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]",
      icon: <TimeMachine size={17} strokeWidth={1.85} variant="line-duo" />,
    },
    {
      dest: "docker",
      title: tr("容器服务"),
      value: docker.length > 0 ? `${runningDocker}/${docker.length}` : undefined,
      tileCls: "bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]",
      icon: <Box size={17} strokeWidth={1.85} variant="line-duo" />,
    },
    {
      dest: "drive",
      title: tr("共享存储"),
      value: storageUsedPct || undefined,
      tileCls: "bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]",
      icon: <HardDrive size={17} strokeWidth={1.85} variant="line-duo" />,
    },
    {
      dest: "settings",
      title: tr("系统设置"),
      tileCls: "bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]",
      icon: <Settings size={17} strokeWidth={1.85} variant="line-duo" />,
    },
  ];

  const renderGroup = (label: string, rows: ConsoleListRow[]) => (
    <section className="flex flex-col gap-2">
      <h2 className="px-1 text-[length:var(--u5-fs-sm)] font-medium tracking-wide text-[var(--u5-ink-3)]">{label}</h2>
      <div className="u5-m-card divide-y divide-[var(--u5-hairline)] overflow-hidden">
        {rows.map((item) => (
          <button
            key={item.dest}
            type="button"
            onClick={() => onNavigate(item.dest)}
            className="flex min-h-[48px] w-full items-center justify-between px-4 py-3 text-left transition-colors active:bg-[var(--u5-hover)]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] ${item.tileCls}`}>
                {item.icon}
              </div>
              <span className="truncate text-[length:var(--u5-fs-md)] font-medium text-[var(--u5-ink)]">{item.title}</span>
            </div>
            <span className="u5-mono inline-flex shrink-0 items-center gap-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
              {item.value && <span>{item.value}</span>}
              <ChevronRight size={14} />
            </span>
          </button>
        ))}
      </div>
    </section>
  );

  return (
    <div className="flex flex-col gap-5 px-4 pt-2 pb-6">
      <MobileGlassHeader
        title={tr("控制台")}
        right={
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("homelab:open-search"))}
            aria-label={tr("全局搜索")}
            className="u5-glass-btn"
          >
            <Search size={17} strokeWidth={1.9} />
          </button>
        }
      />

      {/* Top Group: Active Alert (only when >0) + High-Frequency 2x2 Grid */}
      <div className="flex flex-col gap-3">
        {/* Only surface amber alert card when real unread alarms exist */}
        {resolvedUnreadAlarms > 0 && (
          <button
            type="button"
            onClick={() => onNavigate("settings")}
            className="u5-m-card flex w-full items-center justify-between border border-[var(--u5-warn)]/35 bg-[var(--u5-warn-soft)] px-4 py-3 text-left active:opacity-85"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-surface)] text-[var(--u5-warn)]">
                <Bell size={17} strokeWidth={1.9} />
              </div>
              <span className="text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{tr("网关告警")}</span>
            </div>
            <span className="u5-mono inline-flex items-center gap-1 text-[length:var(--u5-fs-sm)] font-semibold text-[var(--u5-warn)]">
              <span>{tr("{0} 条待处理", resolvedUnreadAlarms)}</span>
              <ChevronRight size={14} />
            </span>
          </button>
        )}

        {/* High-Frequency 2x2 Quick Access Grid */}
        <section className="grid grid-cols-2 gap-3">
          {quickTiles.map((tile) => (
            <button
              key={tile.dest}
              type="button"
              onClick={() => onNavigate(tile.dest)}
              className="u5-m-card flex flex-col gap-3 p-4 text-left transition active:bg-[var(--u5-hover)]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] ${tile.tileCls}`}>
                  {tile.icon}
                </div>
                {tile.metric && (
                  <span className="u5-mono truncate text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-3)]">{tile.metric}</span>
                )}
              </div>
              <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tile.title}</span>
            </button>
          ))}
        </section>
      </div>

      {renderGroup(tr("安全与管控"), securityRows)}
      {renderGroup(tr("服务与系统"), serviceRows)}
    </div>
  );
}
