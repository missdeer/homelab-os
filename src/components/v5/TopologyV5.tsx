import { tr } from "../../i18n/index.ts";
import { useMemo, useState } from "react";
import { IconSearch as Search } from "./KubaiIcons";
import type { ClientDevice, NetworkSnapshot } from "../../types/network";
import { createLiveBaseSnapshot } from "../../engine/liveAdapter";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { HomeFloorplan } from "../HomeFloorplan";
import { UniFiFlowTopology, type TopologyGroupBy } from "../UniFiFlowTopology";
import { CapsuleSeg, UniFiCheckbox } from "./UniFiPrimitives";

export type TopologySubTab = "flow" | "floorplan";

const BASE_SNAP = createLiveBaseSnapshot();

const selectTopologySlice = (s: TelemetryState) => ({
  router: s.snap.router,
  apNodes: s.snap.apNodes,
  clients: s.snap.clients,
  flows: s.snap.flows,
  ports: s.snap.ports,
  wanOnline: s.snap.wanOnline,
  freshness: s.snap.freshness,
});

interface TopologyV5Props {
  snap?: NetworkSnapshot;
  subTab: TopologySubTab;
  onSubTabChange: (tab: TopologySubTab) => void;
  onSelectClient: (id: string) => void;
}

type ScopeFilter = "all" | "wired" | "5g" | "2.4g" | "iot" | `ap:${string}`;

function isApInfra(c: ClientDevice): boolean {
  return c.kind === "router-ap" || c.kind === "mesh-ap";
}

/**
 * Unified Topology Module:
 * - Restores the full battle-tested 3.0/4.0 UniFiFlowTopology engine on BOTH Desktop & Mobile:
 *   grouped by device category (个人终端 / 影音与音箱 / 智能家居) or link band,
 *   live flowing throughput particles, auto-fit viewport, default hand-pan + trackpad pinch zoom.
 * - Pairs with the 6.0 UniFi 11 left filter sidebar (grouping toggle, band scope, dual Online/Offline checkboxes, search).
 */
export function TopologyV5({ snap: snapProp, subTab, onSubTabChange, onSelectClient }: TopologyV5Props) {
  const storeSlice = useTelemetrySlice(selectTopologySlice, shallowEqual);
  const snap = useMemo<NetworkSnapshot>(
    () => snapProp ?? { ...BASE_SNAP, ...storeSlice },
    [snapProp, storeSlice],
  );
  const compact = useCompactLayout();
  const [query, setQuery] = useState("");
  const [groupBy, setGroupBy] = useState<TopologyGroupBy>("type");
  const [scope, setScope] = useState<ScopeFilter>("all");
  const [showOnline, setShowOnline] = useState(true);
  const [showOffline, setShowOffline] = useState(false);
  const [onlyActiveRate, setOnlyActiveRate] = useState(false);

  const nonInfraClients = useMemo(() => snap.clients.filter((c) => !isApInfra(c)), [snap.clients]);

  const counts = useMemo(() => {
    const visible = nonInfraClients.filter((c) => (c.online ? showOnline : showOffline));
    const apCounts: Record<string, number> = {};
    for (const ap of snap.apNodes) {
      apCounts[ap.id] = visible.filter((c) => c.uplinkNodeId === ap.id).length;
    }
    return {
      onlineTotal: nonInfraClients.filter((c) => c.online).length,
      offlineTotal: nonInfraClients.filter((c) => !c.online).length,
      all: visible.length,
      g5: visible.filter((c) => c.band === "5g").length,
      g24: visible.filter((c) => c.band === "2.4g").length,
      iot: visible.filter((c) => c.band === "iot").length,
      wired: visible.filter((c) => c.band === "wired").length,
      apCounts,
    };
  }, [nonInfraClients, snap.apNodes, showOnline, showOffline]);

  const scopeOptions = useMemo(
    () => [
      { id: "all" as ScopeFilter, label: tr("全部终端"), count: counts.all },
      { id: "5g" as ScopeFilter, label: "5 GHz", count: counts.g5 },
      { id: "2.4g" as ScopeFilter, label: "2.4 GHz", count: counts.g24 },
      { id: "iot" as ScopeFilter, label: tr("IoT 专网"), count: counts.iot },
      { id: "wired" as ScopeFilter, label: snap.router.remoteGateway ? tr("有线") : tr("有线直连"), count: counts.wired },
      ...snap.apNodes.map((ap) => ({
        id: `ap:${ap.id}` as ScopeFilter,
        label: ap.name || ap.id,
        count: counts.apCounts[ap.id] ?? 0,
      })),
    ],
    [counts, snap.apNodes, snap.router.remoteGateway],
  );

  const selectedApId = scope.startsWith("ap:") ? scope.slice(3) : null;
  const bandFilter: "all" | "wired" | "5g" | "2.4g" | "iot" = selectedApId ? "all" : (scope as "all" | "wired" | "5g" | "2.4g" | "iot");
  const scopedSnap = useMemo(() => {
    if (!selectedApId) return snap;
    return {
      ...snap,
      clients: snap.clients.filter((c) => isApInfra(c) || c.uplinkNodeId === selectedApId),
    };
  }, [snap, selectedApId]);

  return (
    <div className={`flex flex-col ${subTab === "flow" && !compact ? "min-h-0 flex-1 overflow-hidden" : ""}`}>
      {/* Mobile Mode & Grouping Strip */}
      <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-2 md:hidden">
        <CapsuleSeg
          value={subTab}
          onChange={onSubTabChange}
          options={[
            { id: "flow", label: tr("拓扑图") },
            { id: "floorplan", label: tr("户型图") },
          ]}
        />
        {subTab === "flow" && (
          <CapsuleSeg
            value={groupBy}
            onChange={setGroupBy}
            options={[
              { id: "type", label: tr("按类型") },
              { id: "link", label: tr("按链路") },
            ]}
          />
        )}
      </div>

      {subTab === "floorplan" ? (
        <div className="mx-auto w-full max-w-[1440px]">
          <HomeFloorplan snap={snap} onSelectClient={onSelectClient} />
        </div>
      ) : !compact ? (
        /* ===================== DESKTOP: 6.0 LEFT SIDEBAR + REAL 3.0/4.0 UNIFI FLOW TOPOLOGY ===================== */
        <div className="flex min-h-0 flex-1 overflow-hidden bg-[var(--u5-canvas)]">
          {/* Left Pure-White Filter Sidebar */}
          <aside className="u5-pane-scroll flex w-[184px] lg:w-[224px] shrink-0 flex-col gap-4 border-r border-[var(--u5-border)] bg-[var(--u5-surface)] p-4">
            <div className="u5-search">
              <Search size={14} className="shrink-0 text-[var(--u5-ink-3)]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tr("筛选终端名称 / IP")}
                aria-label={tr("筛选拓扑终端")}
              />
            </div>

            {/* Grouping Mode Toggle (Category Clusters vs Physical Band Links) */}
            <div className="flex flex-col gap-1.5 px-1">
              <div className="px-2 text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-ink-3)]">{tr("聚合方式")}</div>
              <CapsuleSeg
                className="w-full [&>button]:flex-1"
                value={groupBy}
                onChange={setGroupBy}
                options={[
                  { id: "type", label: tr("按设备类型") },
                  { id: "link", label: tr("按链路频段") },
                ]}
              />
            </div>

            {/* Scope Filter */}
            <div className="flex flex-col gap-0.5">
              <div className="px-3 pb-1 text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-ink-3)]">{tr("接入范围")}</div>
              {scopeOptions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setScope(item.id)}
                  className={`u5-side-item ${scope === item.id ? "active" : ""}`}
                >
                  <span className="truncate">{item.label}</span>
                  <span className="u5-mono ml-auto text-[length:var(--u5-fs-sm)] opacity-75">{item.count}</span>
                </button>
              ))}
            </div>

            {/* Dual Online / Offline Checkboxes + Active Flow */}
            <div className="flex flex-col gap-2.5 border-t border-[var(--u5-border)] px-2 pt-3">
              <div className="text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-ink-3)]">{tr("设备状态")}</div>
              <div
                onClick={() => setShowOnline((v) => !v)}
                className="flex cursor-pointer select-none items-center justify-between text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] hover:text-[var(--u5-ink)]"
              >
                <span className="inline-flex items-center gap-2">
                  <UniFiCheckbox checked={showOnline} onChange={setShowOnline} ariaLabel={tr("显示在线设备")} />
                  <span>{tr("在线设备 ({0})", counts.onlineTotal)}</span>
                </span>
                <span className="h-2 w-2 rounded-full bg-[var(--u5-ok)]" />
              </div>
              <div
                onClick={() => setShowOffline((v) => !v)}
                className="flex cursor-pointer select-none items-center justify-between text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] hover:text-[var(--u5-ink)]"
              >
                <span className="inline-flex items-center gap-2">
                  <UniFiCheckbox checked={showOffline} onChange={setShowOffline} ariaLabel={tr("显示离线设备")} />
                  <span>{tr("离线设备 ({0})", counts.offlineTotal)}</span>
                </span>
                <span className="h-2 w-2 rounded-full bg-[var(--u5-offline)]" />
              </div>
              <div
                onClick={() => setOnlyActiveRate((v) => !v)}
                className="flex cursor-pointer select-none items-center justify-between pt-1 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] hover:text-[var(--u5-ink)]"
              >
                <span className="inline-flex items-center gap-2">
                  <UniFiCheckbox checked={onlyActiveRate} onChange={setOnlyActiveRate} ariaLabel={tr("仅看实时活跃流量")} />
                  <span>{tr("仅看实时活跃流量")}</span>
                </span>
              </div>
            </div>

            <div className="mt-auto space-y-1.5 border-t border-[var(--u5-border)] px-2 pt-3 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[var(--rate-up)]" />
                <span>{tr("上行流速粒子")}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[var(--rate-down)]" />
                <span>{tr("下行流速粒子")}</span>
              </div>
            </div>
          </aside>

          {/* Right Full-Viewport Interactive Flow Topology Canvas */}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--u5-canvas)]">
            <UniFiFlowTopology
              snap={scopedSnap}
              groupBy={groupBy}
              bandFilter={bandFilter}
              query={query}
              showOnline={showOnline}
              showOffline={showOffline}
              onlyActiveRate={onlyActiveRate}
              onSelectClient={onSelectClient}
            />
          </div>
        </div>
      ) : (
        /* ===================== MOBILE TOPOLOGY VIEW ===================== */
        <div className="flex h-[calc(100dvh-132px-env(safe-area-inset-top)-env(safe-area-inset-bottom))] min-h-[420px] flex-col bg-[var(--u5-canvas)]">
          <UniFiFlowTopology
            snap={snap}
            groupBy={groupBy}
            bandFilter="all"
            query=""
            onSelectClient={onSelectClient}
          />
        </div>
      )}
    </div>
  );
}
