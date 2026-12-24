import { tr } from "../../i18n/index.ts";
import { useMemo, useState } from "react";
import {
  IconCable as Cable,
  IconChevronRight as ChevronRight,
  IconHome as Home,
  IconLaptop as Laptop,
  IconTv as Tv,
  IconWifi as Wifi,
} from "../v5/KubaiIcons";
import type { ApRadioNode, ClientDevice, NetworkSnapshot } from "../../types/network";
import { formatClientRate } from "../../engine/formatters";
import { wifiSignalTextClass } from "../../lib/signalTone";
import { IspCarrierLogo } from "../IspCarrierLogo";
import { HardwareGlyph } from "../HardwareGlyph";
import { TopologyCanvasView } from "../../features/topology/TopologyCanvasView";
import { formatCompactApLabel } from "../../features/topology/floorplan/floorplanCalc";
import {
  buildBuckets,
  filterTopologyClients,
  formatClientLinkTag,
  groupTopologyClients,
  measuredRates,
  rateLabel,
  type LivingBucketModel,
  type TopologyGroupBy,
} from "../../features/topology/topologyTypes";

export interface MobileTopologyTreeProps {
  snap: NetworkSnapshot;
  groupBy?: TopologyGroupBy;
  bandFilter: "all" | "wired" | "5g" | "2.4g" | "iot";
  query: string;
  onSelectClient: (clientId: string) => void;
  spotlightId?: string | null;
  onSpotlight?: (clientId: string | null) => void;
  showOnline?: boolean;
  showOffline?: boolean;
  onlyActiveRate?: boolean;
  uplinkFilter?: "all" | "bedroom";
}

interface MobileApBranch {
  ap: ApRadioNode;
  clients: ClientDevice[];
  buckets: LivingBucketModel[];
  rxMbps?: number;
  txMbps?: number;
  isMesh: boolean;
}

function shortApTitle(ap: ApRadioNode): string {
  const raw = (ap.name || ap.id || "").trim();
  if (!raw) return tr("无线节点");
  if (raw.length <= 10) return raw;
  return formatCompactApLabel(ap);
}

function shortBucketLabel(bucket: LivingBucketModel, groupBy: TopologyGroupBy): string {
  if (groupBy === "link") return bucket.badge || bucket.label;
  return bucket.label.replace(/ (?:\(.*\)|IoT)$/, "").replace(tr("影音与音箱"), tr("影音音箱"));
}

function BucketGlyph({ icon }: { icon?: LivingBucketModel["icon"] }) {
  if (icon === "personal") return <Laptop size={12} strokeWidth={2.2} />;
  if (icon === "media") return <Tv size={12} strokeWidth={2.2} />;
  if (icon === "iot") return <Home size={12} strokeWidth={2.2} />;
  if (icon === "wired") return <Cable size={12} strokeWidth={2.2} />;
  return <Wifi size={12} strokeWidth={2.2} />;
}

const LINK_W = 40;
const LINK_H = 34;

function FlowVerticalConnector({ txMbps, rxMbps }: { txMbps?: number; rxMbps?: number }) {
  const edges = useMemo(
    () => [{ id: "wan", from: "isp", to: "gateway", x1: LINK_W / 2, y1: -12, x2: LINK_W / 2, y2: LINK_H + 12, rxMbps, txMbps }],
    [rxMbps, txMbps],
  );
  return (
    <div className="relative mx-auto shrink-0" style={{ width: LINK_W, height: LINK_H }} aria-hidden="true">
      <TopologyCanvasView edges={edges} canvasW={LINK_W} canvasH={LINK_H} animating orientation="vertical" spotEdges={null} />
    </div>
  );
}

function MobileClientList({
  clients,
  onSelectClient,
}: {
  clients: ClientDevice[];
  onSelectClient: (clientId: string) => void;
}) {
  return (
    <div className="divide-y divide-[var(--u5-hairline)] border-t border-[var(--u5-hairline)]">
      {clients.map((c) => {
        const hasRate = (c.rxMbps ?? 0) + (c.txMbps ?? 0) > 0.0005;
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => onSelectClient(c.id)}
            className="flex min-h-[48px] w-full items-center gap-2.5 px-3.5 py-2 text-left transition-colors active:bg-[var(--u5-hover)]"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--u5-r-xs)] bg-[var(--u5-subtle)]">
              <HardwareGlyph kind={c.kind} size="xs" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">
                {c.alias || c.name}
              </div>
              <div className="u5-mono flex items-center gap-1.5 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                <span className="truncate">{formatClientLinkTag(c)}</span>
                {typeof c.signalDbm === "number" && c.signalDbm < 0 && (
                  <span className={`shrink-0 font-medium ${wifiSignalTextClass(c.signalDbm)}`}>
                    {c.signalDbm} dBm
                  </span>
                )}
              </div>
            </div>
            <div className="u5-mono shrink-0 text-right text-[length:var(--u5-fs-xs)]">
              {hasRate ? (
                <div className="flex flex-col items-end leading-tight">
                  <span className="text-[var(--rate-up)]">↑{rateLabel(c.txMbps, true)}</span>
                  <span className="text-[var(--rate-down)]">↓{rateLabel(c.rxMbps, true)}</span>
                </div>
              ) : (
                <span className="text-[var(--u5-ink-3)]">{c.ip}</span>
              )}
            </div>
            <ChevronRight size={14} className="shrink-0 text-[var(--u5-ink-3)]" />
          </button>
        );
      })}
    </div>
  );
}

function MobileBucketGrid({
  buckets,
  groupBy,
  expandedKeys,
  onToggleKey,
  onSelectClient,
}: {
  buckets: LivingBucketModel[];
  groupBy: TopologyGroupBy;
  expandedKeys: Record<string, boolean>;
  onToggleKey: (key: string) => void;
  onSelectClient: (clientId: string) => void;
}) {
  if (buckets.length === 0) return null;
  const colsCls =
    buckets.length === 1 ? "grid-cols-1" : buckets.length === 2 ? "grid-cols-2" : "grid-cols-3";
  const openBuckets = buckets.filter((b) => expandedKeys[b.key]);

  return (
    <>
      <div className={`grid ${colsCls} gap-2 px-3 pb-3`}>
        {buckets.map((bucket) => {
          const isOpen = Boolean(expandedKeys[bucket.key]);
          const label = shortBucketLabel(bucket, groupBy);
          return (
            <button
              key={bucket.key}
              type="button"
              aria-expanded={isOpen}
              onClick={() => onToggleKey(bucket.key)}
              className={`flex min-h-[52px] min-w-0 flex-col justify-between gap-1 rounded-[var(--u5-r-sm)] border px-2 py-2 text-left transition-colors ${
                isOpen
                  ? "border-[var(--u5-blue)] bg-[var(--u5-selected)]"
                  : "border-[var(--u5-hairline)] bg-[var(--u5-subtle)]/80 active:bg-[var(--u5-hover)]"
              }`}
            >
              <div className="flex w-full items-center justify-between gap-1">
                <span
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white"
                  style={{ backgroundColor: bucket.color || "var(--u5-blue)" }}
                >
                  <BucketGlyph icon={bucket.icon} />
                </span>
                <span className="u5-mono text-[length:var(--u5-fs-sm)] font-semibold text-[var(--u5-ink)]">
                  {bucket.clients.length}
                </span>
              </div>
              <span className="w-full truncate text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">
                {label}
              </span>
            </button>
          );
        })}
      </div>

      {openBuckets.map((bucket) => (
        <div key={`${bucket.key}-list`}>
          <div className="flex items-center justify-between border-t border-[var(--u5-hairline)] bg-[var(--u5-subtle)]/50 px-3.5 py-1.5 text-[length:var(--u5-fs-xs)]">
            <span className="font-semibold text-[var(--u5-ink-2)]">
              {shortBucketLabel(bucket, groupBy)} ({bucket.clients.length})
            </span>
            <button
              type="button"
              onClick={() => onToggleKey(bucket.key)}
              className="font-medium text-[var(--u5-blue)]"
            >
              {tr("收起")}
            </button>
          </div>
          <MobileClientList clients={bucket.clients} onSelectClient={onSelectClient} />
        </div>
      ))}
    </>
  );
}

function MobileApBranchCard({
  branch,
  groupBy,
  expandedKeys,
  onToggleKey,
  onSelectClient,
}: {
  branch: MobileApBranch;
  groupBy: TopologyGroupBy;
  expandedKeys: Record<string, boolean>;
  onToggleKey: (key: string) => void;
  onSelectClient: (clientId: string) => void;
}) {
  const active = (branch.rxMbps ?? 0) + (branch.txMbps ?? 0) > 0.0005;
  const apTitle = shortApTitle(branch.ap);
  const channelText = [branch.ap.channel5g, branch.ap.channel24g].filter(Boolean).join(" / ");
  const meshMeta = [
    typeof branch.ap.backhaulSpeedMbps === "number" && branch.ap.backhaulSpeedMbps > 0
      ? `${Math.round(branch.ap.backhaulSpeedMbps)} Mbps`
      : "",
    typeof branch.ap.backhaulSignalDbm === "number" ? `${branch.ap.backhaulSignalDbm} dBm` : "",
  ]
    .filter(Boolean)
    .join(" / ");
  const subtitle = branch.isMesh
    ? meshMeta
      ? `Mesh ${meshMeta}`
      : branch.ap.backhaul || tr("无线 Mesh")
    : channelText || branch.ap.backhaul || tr("有线回程");

  return (
    <div className="relative">
      <span
        aria-hidden="true"
        className={`absolute -left-[13px] top-[27px] h-[6px] w-[6px] rounded-full ${
          active ? "bg-[var(--u5-blue)]" : "bg-[var(--u5-border-strong)]"
        }`}
      />
      <span
        aria-hidden="true"
        className={
          branch.isMesh
            ? "absolute -left-[9px] top-[29px] w-[9px] border-t-[1.5px] border-dashed border-[var(--u5-blue)]/60"
            : "absolute -left-[9px] top-[29.5px] h-[1.5px] w-[9px] bg-[var(--u5-border-strong)]"
        }
      />

      <div className="u5-m-card">
        <div className="flex min-h-[60px] items-center gap-2.5 px-3.5 py-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center">
            <HardwareGlyph kind={branch.isMesh ? "mesh" : "ap"} size="sm" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span
                className="truncate text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]"
                title={branch.ap.name}
              >
                {apTitle}
              </span>
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  branch.ap.online ? "bg-[var(--u5-ok)]" : "bg-[var(--u5-offline)]"
                }`}
              />
            </div>
            <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
              {subtitle}
            </div>
          </div>
          <div className="u5-mono shrink-0 text-right">
            <div className="text-[length:var(--u5-fs-sm)] font-semibold text-[var(--u5-ink)]">
              {tr("{0} 台", branch.clients.length)}
            </div>
            <div className="flex items-center justify-end gap-1 text-[length:var(--u5-fs-xs)]">
              <span className={active ? "text-[var(--rate-up)]" : "text-[var(--u5-ink-3)]/70"}>
                ↑{rateLabel(branch.txMbps, true)}
              </span>
              <span className={active ? "text-[var(--rate-down)]" : "text-[var(--u5-ink-3)]/70"}>
                ↓{rateLabel(branch.rxMbps, true)}
              </span>
            </div>
          </div>
        </div>

        {branch.buckets.length > 0 ? (
          <MobileBucketGrid
            buckets={branch.buckets}
            groupBy={groupBy}
            expandedKeys={expandedKeys}
            onToggleKey={onToggleKey}
            onSelectClient={onSelectClient}
          />
        ) : (
          <div className="border-t border-[var(--u5-hairline)] px-3.5 py-2 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
            {tr("当前暂无在线接入终端")}
          </div>
        )}
      </div>
    </div>
  );
}

export function MobileTopologyTree({
  snap,
  groupBy = "type",
  bandFilter,
  query,
  onSelectClient,
  showOnline = true,
  showOffline = false,
  onlyActiveRate = false,
  uplinkFilter = "all",
}: MobileTopologyTreeProps) {
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  const onlineClients = useMemo(
    () =>
      filterTopologyClients(snap.clients, {
        showOnline,
        showOffline,
        onlyActiveRate,
        uplinkFilter,
        bandFilter,
        query,
      }),
    [snap.clients, showOnline, showOffline, onlyActiveRate, uplinkFilter, bandFilter, query],
  );

  const { wiredDirect, apBranches, directBuckets } = useMemo(() => {
    const { livingGroups, wiredDirect: wired, bedroomClients } = groupTopologyClients(onlineClients, groupBy);
    const allWireless = [...livingGroups.flatMap((g) => g.clients), ...bedroomClients];
    const apNodes = snap.apNodes ?? [];
    if (apNodes.length === 0) {
      return {
        wiredDirect: wired,
        apBranches: [] as MobileApBranch[],
        directBuckets: buildBuckets(allWireless, groupBy),
      };
    }
    const clientsByAp = new Map<string, ClientDevice[]>();
    const unassigned: ClientDevice[] = [];
    const apIds = new Set(apNodes.map((a) => a.id));
    for (const c of allWireless) {
      if (c.uplinkNodeId && apIds.has(c.uplinkNodeId)) {
        const list = clientsByAp.get(c.uplinkNodeId) ?? [];
        list.push(c);
        clientsByAp.set(c.uplinkNodeId, list);
      } else {
        unassigned.push(c);
      }
    }
    const branches: MobileApBranch[] = apNodes.map((ap, idx) => {
      const clients = clientsByAp.get(ap.id) ?? [];
      const buckets = buildBuckets(clients, groupBy).map((b) => ({
        ...b,
        key: idx === 0 ? b.key : `${ap.id}:${b.key}`,
      }));
      const rates = measuredRates(clients);
      const isMesh = /mesh|无线/i.test(`${ap.model} ${ap.backhaul}`);
      return { ap, clients, buckets, ...rates, isMesh };
    });
    return {
      wiredDirect: wired,
      apBranches: branches,
      directBuckets: buildBuckets(unassigned, groupBy),
    };
  }, [onlineClients, groupBy, snap.apNodes]);

  const forceExpand =
    Boolean(query.trim()) ||
    bandFilter !== "all" ||
    uplinkFilter !== "all" ||
    onlyActiveRate ||
    (showOffline && !showOnline);

  const allToggleableKeys = useMemo(() => {
    const keys: string[] = [];
    if (wiredDirect.length > 0) keys.push("router-wired");
    for (const b of apBranches) {
      for (const bucket of b.buckets) keys.push(bucket.key);
    }
    for (const bucket of directBuckets) keys.push(bucket.key);
    return keys;
  }, [wiredDirect.length, apBranches, directBuckets]);

  const effectiveExpanded = useMemo(() => {
    if (!forceExpand) return expandedKeys;
    const all: Record<string, boolean> = {};
    for (const k of allToggleableKeys) all[k] = true;
    return all;
  }, [forceExpand, expandedKeys, allToggleableKeys]);

  const anyExpanded = allToggleableKeys.some((k) => effectiveExpanded[k]);
  const toggleKey = (key: string) => {
    if (forceExpand) return;
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };
  const toggleAll = () => {
    if (forceExpand) return;
    if (anyExpanded) {
      setExpandedKeys({});
    } else {
      const next: Record<string, boolean> = {};
      for (const k of allToggleableKeys) next[k] = true;
      setExpandedKeys(next);
    }
  };

  const wiredRates = useMemo(() => measuredRates(wiredDirect), [wiredDirect]);
  const wiredActive = (wiredRates.rxMbps ?? 0) + (wiredRates.txMbps ?? 0) > 0.0005;
  const upPortCount = snap.ports.filter((p) => p.status !== "down").length;
  const gwTitle = snap.router.model ? snap.router.model.split(" ")[0] : tr("主路由");

  return (
    <>
      <div
        role="region"
        aria-label={tr("网络拓扑结构")}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-[var(--u5-m-bg)] px-4 pt-1 pb-6"
      >
        {/* Top WAN Node */}
        <div className="u5-m-card flex min-h-[54px] items-center justify-between gap-3 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <IspCarrierLogo carrierId={snap.router.ispCarrierId} size={26} />
            <div className="min-w-0">
              <div className="truncate text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">
                {snap.router.ispDisplay || snap.router.ispName || tr("WAN 互联网")}
              </div>
              <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                {snap.router.wanIp || (snap.wanOnline ? tr("WAN1 在线") : tr("WAN 未连接"))}
              </div>
            </div>
          </div>
          <div className="u5-mono flex shrink-0 items-center gap-1.5 text-[length:var(--u5-fs-sm)]">
            <span
              className={`h-2 w-2 rounded-full ${
                snap.wanOnline ? "bg-[var(--u5-ok)]" : "bg-[var(--u5-bad)]"
              }`}
            />
            <span className={snap.wanOnline ? "font-medium text-[var(--u5-ok)]" : "font-medium text-[var(--u5-bad)]"}>
              {snap.wanOnline ? tr("在线") : tr("离线")}
            </span>
            {typeof snap.router.wan1LatencyMs === "number" && snap.router.wan1LatencyMs > 0 && (
              <span className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                {Math.round(snap.router.wan1LatencyMs)} ms
              </span>
            )}
          </div>
        </div>

        {/* Animated Vertical Flow Link: WAN -> Gateway */}
        <FlowVerticalConnector txMbps={snap.router.wan1UpMbps} rxMbps={snap.router.wan1DownMbps} />

        {/* Gateway Node */}
        <div className="u5-m-card flex min-h-[72px] items-center gap-3 px-3.5 py-3">
          <div className="shrink-0">
            <HardwareGlyph kind="gateway" ports={snap.ports} size="md" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">
              {gwTitle}
            </div>
            <div className="u5-mono truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
              {tr("{0} 台在线 / {1}/{2} 网口", onlineClients.length, upPortCount, snap.ports.length)}
            </div>
          </div>
          <div className="u5-mono flex shrink-0 flex-col items-end gap-0.5 text-right text-[length:var(--u5-fs-sm)] font-semibold leading-tight">
            <span className="text-[var(--rate-up)]">↑ {formatClientRate(snap.router.wan1UpMbps)}</span>
            <span className="text-[var(--rate-down)]">↓ {formatClientRate(snap.router.wan1DownMbps)}</span>
          </div>
        </div>

        {/* Vertical Backbone & All Top-Level Branches */}
        <div className="relative mt-3 flex flex-col gap-3 pl-5">
          <span
            aria-hidden="true"
            className="absolute bottom-7 left-[9px] -top-3 w-[1.5px] bg-[var(--u5-border-strong)]"
          />

          {/* Wired Direct Branch */}
          {wiredDirect.length > 0 && (
            <div className="relative">
              <span
                aria-hidden="true"
                className={`absolute -left-[13px] top-[25px] h-[6px] w-[6px] rounded-full ${
                  wiredActive ? "bg-[var(--u5-blue)]" : "bg-[var(--u5-border-strong)]"
                }`}
              />
              <span
                aria-hidden="true"
                className="absolute -left-[9px] top-[27.5px] h-[1.5px] w-[9px] bg-[var(--u5-border-strong)]"
              />
              <div className="u5-m-card">
                <button
                  type="button"
                  aria-expanded={Boolean(effectiveExpanded["router-wired"])}
                  onClick={() => toggleKey("router-wired")}
                  className="flex min-h-[56px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors active:bg-[var(--u5-hover)]"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--u5-r-sm)] bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]">
                    <Cable size={16} strokeWidth={2.1} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">
                      {tr("有线直连 (ETH)")}
                    </div>
                    <div className="u5-mono text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                      {tr("{0} 台直连网关", wiredDirect.length)}
                    </div>
                  </div>
                  <div className="u5-mono shrink-0 text-right text-[length:var(--u5-fs-xs)]">
                    <div className={wiredActive ? "text-[var(--rate-up)]" : "text-[var(--u5-ink-3)]/70"}>
                      ↑{rateLabel(wiredRates.txMbps, true)}
                    </div>
                    <div className={wiredActive ? "text-[var(--rate-down)]" : "text-[var(--u5-ink-3)]/70"}>
                      ↓{rateLabel(wiredRates.rxMbps, true)}
                    </div>
                  </div>
                  <ChevronRight
                    size={15}
                    className={`shrink-0 text-[var(--u5-ink-3)] transition-transform ${
                      effectiveExpanded["router-wired"] ? "rotate-90" : ""
                    }`}
                  />
                </button>
                {effectiveExpanded["router-wired"] && (
                  <MobileClientList clients={wiredDirect} onSelectClient={onSelectClient} />
                )}
              </div>
            </div>
          )}

          {/* AP & Mesh Branches */}
          {apBranches.map((branch) => (
            <MobileApBranchCard
              key={branch.ap.id}
              branch={branch}
              groupBy={groupBy}
              expandedKeys={effectiveExpanded}
              onToggleKey={toggleKey}
              onSelectClient={onSelectClient}
            />
          ))}

          {/* Unassigned Wireless Fallback Branch */}
          {directBuckets.length > 0 && (
            <div className="relative">
              <span
                aria-hidden="true"
                className="absolute -left-[13px] top-[25px] h-[6px] w-[6px] rounded-full bg-[var(--u5-border-strong)]"
              />
              <span
                aria-hidden="true"
                className="absolute -left-[9px] top-[27.5px] h-[1.5px] w-[9px] bg-[var(--u5-border-strong)]"
              />
              <div className="u5-m-card">
                <div className="flex min-h-[52px] items-center justify-between px-3.5 py-2.5">
                  <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">
                    {snap.router.remoteGateway ? tr("其他终端") : tr("其他无线终端")}
                  </span>
                  <span className="u5-mono text-[length:var(--u5-fs-sm)] font-semibold text-[var(--u5-ink)]">
                    {tr("{0} 台", directBuckets.reduce((sum, b) => sum + b.clients.length, 0))}
                  </span>
                </div>
                <MobileBucketGrid
                  buckets={directBuckets}
                  groupBy={groupBy}
                  expandedKeys={effectiveExpanded}
                  onToggleKey={toggleKey}
                  onSelectClient={onSelectClient}
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer Legend & Expand/Collapse Action */}
        <div className="mt-3 flex min-h-[44px] items-center justify-between px-1 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[var(--rate-up)]" />
              <span>{tr("↑ 上行")}</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[var(--rate-down)]" />
              <span>{tr("↓ 下行")}</span>
            </span>
          </div>
          {!forceExpand && allToggleableKeys.length > 0 && (
            <button
              type="button"
              onClick={toggleAll}
              className="min-h-[44px] px-1 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)]"
            >
              {anyExpanded ? tr("收起明细") : tr("展开全部 ({0})", onlineClients.length)}
            </button>
          )}
        </div>
      </div>
    </>
  );
}
