import { tr } from "../../i18n/index.ts";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { NetworkSnapshot } from "../../types/network";
import { activeAppsOf, createLiveBaseSnapshot } from "../../engine/liveAdapter";
import { fetchObservePings, type PingProbeItem } from "../../engine/policy6Api";
import { pollVisible } from "../../engine/visiblePolling";
import { dayBytesOf, useClientDayBytes } from "../clients/ClientUi";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import "../n150.css";
import { classifyWifiRssi, isWeakWifiRssi, wifiSignalColorVar } from "../../lib/signalTone";
import { fmtGb, rateSpanLabel } from "./UniFiPrimitives";
import { OverviewDesktop } from "../../features/overview/OverviewDesktop";
import { OverviewMobile } from "../../features/overview/OverviewMobile";

interface OverviewV5Props {
  snap?: NetworkSnapshot;
  onOpenClients: () => void;
  onOpenClientDetail: (id: string) => void;
  onOpenTopology: () => void;
  onOpenFloorplan: () => void;
  onOpenHardware: () => void;
  onOpenRadio: () => void;
  onOpenProxy: () => void;
  onOpenPolicy?: () => void;
  onOpenSpeed: () => void;
  onOpenDocker: () => void;
  onOpenDrive: () => void;
  onOpenEvents: () => void;
}

type OverviewClient = NetworkSnapshot["clients"][number];
const clientRate = (c: OverviewClient) => (c.rxMbps ?? 0) + (c.txMbps ?? 0);

const BASE_SNAP: NetworkSnapshot = createLiveBaseSnapshot();
const CHART_TIME_FMT = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatChartTime(at?: number): string {
  if (typeof at !== "number" || !Number.isFinite(at)) return "";
  return CHART_TIME_FMT.format(at);
}

const selectOverviewSlice = (s: TelemetryState) => ({
  router: s.snap.router,
  ports: s.snap.ports,
  apNodes: s.snap.apNodes,
  clients: s.snap.clients,
  docker: s.snap.docker,
  storage: s.snap.storage,
  mihomo: s.snap.mihomo,
  wanRates: s.snap.wanRates,
  throughputHistory: s.snap.throughputHistory,
  ispTimeline: s.snap.ispTimeline,
  wanOnline: s.snap.wanOnline,
  wanUptime: s.snap.wanUptime,
  traffic24h: s.snap.traffic24h,
  activeApps: s.snap.activeApps,
  sampledAt: s.snap.sampledAt,
  appTraffic: s.snap.appTraffic,
  tailscale: s.snap.tailscale,
  dns: s.snap.dns,
  adBlock: s.snap.adBlock,
  firewallRules: s.snap.firewallRules,
  ruleProviders: s.snap.ruleProviders,
  usNodes: s.snap.usNodes,
  systemEvents: s.snap.systemEvents,
  freshness: s.snap.freshness,
});

export function OverviewV5(props: OverviewV5Props) {
  const storeSlice = useTelemetrySlice(selectOverviewSlice, shallowEqual);
  const snap = useMemo<NetworkSnapshot>(
    () => props.snap ?? { ...BASE_SNAP, ...storeSlice },
    [props.snap, storeSlice],
  );
  const compact = useCompactLayout();
  const [sidebarTab, setSidebarTab] = useState<"wan1" | "tailscale">("wan1");
  const [wifiBand, setWifiBand] = useState<"2.4G" | "5G">("5G");
  const [pings, setPings] = useState<PingProbeItem[] | null>(null);

  useEffect(() => {
    let ctl: AbortController | undefined;
    let quickTimer: number | undefined;
    let firstRound = true;
    const stopPoll = pollVisible(
      async () => {
        ctl = new AbortController();
        const next = await fetchObservePings(ctl.signal);
        if (next && !ctl.signal.aborted) {
          setPings(next);
          if (firstRound && next.some((p) => typeof p.latencyMs !== "number" && !p.lost)) {
            firstRound = false;
            quickTimer = window.setTimeout(async () => {
              const followCtl = new AbortController();
              ctl = followCtl;
              const second = await fetchObservePings(followCtl.signal);
              if (second && !followCtl.signal.aborted) setPings(second);
            }, 3200);
          } else {
            firstRound = false;
          }
        }
      },
      () => {
        ctl?.abort();
        if (quickTimer !== undefined) {
          window.clearTimeout(quickTimer);
          quickTimer = undefined;
        }
      },
      30000,
      true,
    );
    return () => {
      if (quickTimer !== undefined) window.clearTimeout(quickTimer);
      stopPoll();
    };
  }, []);

  // Counted by the gateway over a real 24 hours. The AP totals start when a device joins and
  // do not cover wired devices at all.
  const dayBytes = useClientDayBytes(!snap.router.remoteGateway);
  const clientVolume = useCallback((c: OverviewClient) => dayBytesOf(dayBytes, c) ?? 0, [dayBytes]);
  const volumeText = useCallback((c: OverviewClient) => {
    const bytes = dayBytesOf(dayBytes, c);
    if (bytes === undefined) return "—";
    return bytes > 0 && bytes < 1048576 ? "<1 MB" : fmtGb(bytes / 1073741824);
  }, [dayBytes]);

  const onlineClients = useMemo(() => snap.clients.filter((c) => c.online), [snap.clients]);
  const wifiClients = useMemo(() => onlineClients.filter((c) => c.band === "5g" || c.band === "2.4g" || c.band === "iot"), [onlineClients]);
  const upPorts = useMemo(() => snap.ports.filter((p) => p.status !== "down").length, [snap.ports]);
  const runningDocker = useMemo(() => snap.docker.filter((d) => d.status === "running").length, [snap.docker]);
  const liveApps = useMemo(
    () =>
      (activeAppsOf(snap) ?? []).filter(
        (a) => Boolean(a && typeof a.id === "string" && typeof a.label === "string"),
      ),
    [snap],
  );

  const chartSeries = useMemo(() => {
    const useWan = snap.wanRates.length >= snap.throughputHistory.length && snap.wanRates.length >= 2;
    if (useWan) {
      const recent = snap.wanRates.slice(-360);
      const down = new Array<number>(recent.length);
      const up = new Array<number>(recent.length);
      for (let i = 0; i < recent.length; i++) {
        down[i] = (recent[i].down * 8) / 1e6;
        up[i] = (recent[i].up * 8) / 1e6;
      }
      const labels =
        recent.length >= 5
          ? [
              formatChartTime(recent[0]?.at) || "-",
              formatChartTime(recent[Math.floor(recent.length * 0.25)]?.at),
              formatChartTime(recent[Math.floor(recent.length * 0.5)]?.at),
              formatChartTime(recent[Math.floor(recent.length * 0.75)]?.at),
              tr("现在"),
            ]
          : [formatChartTime(recent[0]?.at), tr("现在")];
      return { down, up, labels, span: rateSpanLabel(recent) };
    }
    const pts = snap.throughputHistory;
    const fmt = (t?: string) => (t ? t.slice(0, 5) : "");
    const labels =
      pts.length >= 5
        ? [fmt(pts[0]?.time) || "-", fmt(pts[Math.floor(pts.length * 0.25)]?.time), fmt(pts[Math.floor(pts.length * 0.5)]?.time), fmt(pts[Math.floor(pts.length * 0.75)]?.time), tr("现在")]
        : [pts[0]?.time || "", tr("现在")];
    return { down: pts.map((p) => p.downMbps), up: pts.map((p) => p.upMbps), labels, span: "" };
  }, [snap.throughputHistory, snap.wanRates]);

  const proxyGb = snap.mihomo.proxyTrafficGb;
  const directGb = snap.mihomo.directTrafficGb;
  const fallbackTotal =
    typeof proxyGb === "number" && typeof directGb === "number" ? proxyGb + directGb : 0;
  const total24hGb = snap.router.remoteGateway
    ? (snap.router.wanBytes24h ?? NaN) / 1073741824
    : snap.traffic24h && snap.traffic24h.total > 0 ? snap.traffic24h.total / 1073741824 : fallbackTotal;
  const proxySharePct =
    snap.traffic24h && snap.traffic24h.total > 0
      ? Math.round((snap.traffic24h.proxy / snap.traffic24h.total) * 1000) / 10
      : fallbackTotal > 0 && typeof proxyGb === "number"
        ? Math.round((proxyGb / fallbackTotal) * 1000) / 10
        : 0;

  const bandClients = useMemo(
    () => wifiClients.filter((c) => (wifiBand === "5G" ? c.band === "5g" : c.band !== "5g")),
    [wifiClients, wifiBand],
  );

  const signalDots = useMemo(
    () =>
      bandClients
        .filter((c) => typeof c.signalDbm === "number" && c.signalDbm < 0)
        .slice(0, 14)
        .map((c) => {
          const dbm = Math.max(-90, Math.min(-30, c.signalDbm ?? -60));
          return {
            id: c.id,
            name: c.alias || c.name,
            dbm,
            x: ((dbm + 90) / 60) * 100,
            col: wifiSignalColorVar(dbm),
          };
        }),
    [bandClients],
  );

  const activeTiles = useMemo(
    () => onlineClients.filter((c) => clientVolume(c) > 0 || clientRate(c) > 0).sort((a, b) => clientVolume(b) - clientVolume(a) || clientRate(b) - clientRate(a)).slice(0, 10),
    [onlineClients, clientVolume],
  );
  const topRateClients = useMemo(
    () => [...onlineClients].filter((c) => clientRate(c) > 0 || clientVolume(c) > 0).sort((a, b) => clientRate(b) - clientRate(a)).slice(0, 4),
    [onlineClients, clientVolume],
  );

  const nvmeDrive = snap.storage.find((d) => d.interface.includes("NVMe")) ?? snap.storage[0];
  const sataDrive = snap.storage.find((d) => d.interface.includes("SATA")) ?? snap.storage[1];
  const usLatency = snap.usNodes[0]?.latencyMs;
  const measured = useMemo(
    () => bandClients.filter((c) => typeof c.signalDbm === "number" && c.signalDbm < 0),
    [bandClients],
  );
  const excellentWifiCount = measured.filter((c) => classifyWifiRssi(c.signalDbm) === "excellent").length;
  const goodWifiCount = measured.filter((c) => classifyWifiRssi(c.signalDbm) === "good").length;
  const mediumWifiCount = measured.filter((c) => classifyWifiRssi(c.signalDbm) === "fair").length;
  const weakWifiCount = measured.filter((c) => classifyWifiRssi(c.signalDbm) === "poor").length;
  const bandWeakCount = measured.filter((c) => isWeakWifiRssi(c.signalDbm)).length;

  const shared = {
    ...props, snap, pings, activeTiles, upPorts, runningDocker, chartSeries, total24hGb, proxySharePct,
    signalDots, nvmeDrive, sataDrive, usLatency, weakWifiCount: bandWeakCount, clientVolume, volumeText,
  };
  if (compact) return <OverviewMobile {...shared} onlineCount={onlineClients.length} />;
  return (
    <OverviewDesktop
      {...shared}
      sidebarTab={sidebarTab}
      onSidebarTabChange={setSidebarTab}
      wifiBand={wifiBand}
      onWifiBandChange={setWifiBand}
      onlineClients={onlineClients}
      wifiClients={wifiClients}
      topRateClients={topRateClients}
      liveApps={liveApps}
      measuredWifiCount={measured.length}
      excellentWifiCount={excellentWifiCount}
      goodWifiCount={goodWifiCount}
      mediumWifiCount={mediumWifiCount}
      criticalWifiCount={weakWifiCount}
      clientRate={clientRate}
    />
  );
}
