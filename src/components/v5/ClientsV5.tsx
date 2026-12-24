import { tr } from "../../i18n/index.ts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AliasForm } from "./AliasForm";
import type { ClientDevice, NetworkSnapshot } from "../../types/network";
import type { AuditWindow } from "../../features/clients/useClientLogs";
import { createLiveBaseSnapshot } from "../../engine/liveAdapter";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { BluetoothPanel } from "../gateway/BluetoothPanel";
import { DetailPolicy, managedDevices, useDevicePolicies } from "./DevicePolicyEditor";
import { useControlStatus } from "../control/controlHooks";
import type { ClientModalTab } from "./ClientDetailLogsPanel";
import { MobileGlassHeader } from "./UniFiPrimitives";
import { ClientListView } from "../../features/clients/ClientListView";
import { ClientDetailView } from "../../features/clients/ClientDetailView";
import { useClientsHistory } from "../../features/clients/useClientsHistory";

export type ClientsSubTab = "list" | "bluetooth";

interface ClientsV5Props {
  snap?: NetworkSnapshot;
  live: boolean;
  subTab: ClientsSubTab;
  onSubTabChange: (tab: ClientsSubTab) => void;
  selectedClientId: string | null;
  onSelectClient: (id: string) => void;
  onCloseClient: () => void;
  onToggleFixedIp: (id: string) => void;
  onUpdateAlias: (id: string, alias: string) => Promise<boolean>;
  onOpenPolicy?: (mac: string) => void;
  onOpenTimeline?: (mac?: string) => void;
  onOpenFlows?: (clientQuery?: string) => void;
}

const BASE_SNAP = createLiveBaseSnapshot();

const selectClientsSlice = (s: TelemetryState) => ({
  clients: s.snap.clients,
  apNodes: s.snap.apNodes,
  ports: s.snap.ports,
  flows: s.snap.flows,
  flowsFreshness: s.snap.flowsFreshness,
  freshness: s.snap.freshness,
  wanOnline: s.snap.wanOnline,
  router: s.snap.router,
  ispTimeline: s.snap.ispTimeline,
});

export function ClientsV5({
  snap: snapProp,
  live,
  subTab,
  onSubTabChange,
  selectedClientId,
  onSelectClient,
  onCloseClient,
  onToggleFixedIp,
  onUpdateAlias,
  onOpenPolicy,
  onOpenTimeline,
  onOpenFlows,
}: ClientsV5Props) {
  const storeSlice = useTelemetrySlice(selectClientsSlice, shallowEqual);
  const snap = useMemo<NetworkSnapshot>(
    () =>
      snapProp ?? {
        ...BASE_SNAP,
        clients: storeSlice.clients,
        apNodes: storeSlice.apNodes,
        ports: storeSlice.ports,
        flows: storeSlice.flows,
        flowsFreshness: storeSlice.flowsFreshness,
        freshness: storeSlice.freshness,
        wanOnline: storeSlice.wanOnline,
        router: storeSlice.router,
        ispTimeline: storeSlice.ispTimeline,
      },
    [snapProp, storeSlice],
  );
  const compact = useCompactLayout();
  const [editingAlias, setEditingAlias] = useState(false);
  const [modalTab, setModalTab] = useState<ClientModalTab>("overview");
  const [tpWindow, setTpWindow] = useState<AuditWindow>("24h");

  useEffect(() => {
    setEditingAlias(false);
    setModalTab("overview");
  }, [selectedClientId]);

  const policies = useDevicePolicies(subTab === "list" && !snap.router.remoteGateway);
  const control = useControlStatus();
  const managedMacs = useMemo(() => {
    const macs = managedDevices(policies.data?.devices ?? []);
    for (const d of control?.devices ?? []) macs.add(d.mac.toUpperCase());
    return macs;
  }, [policies.data, control]);

  const managedClient = useCallback(
    (c: ClientDevice) =>
      c.fixedIp || c.internetPaused || c.scheduleEnabled || managedMacs.has(c.mac?.toUpperCase()),
    [managedMacs],
  );

  const activeClient: ClientDevice | null = useMemo(
    () => (selectedClientId ? snap.clients.find((c) => c.id === selectedClientId) ?? null : null),
    [selectedClientId, snap.clients],
  );

  const { tpData, seriesWindow, auditWindow, recentLogs, recentDomains } = useClientsHistory(
    activeClient,
    tpWindow,
    modalTab,
    live,
  );

  useEffect(() => {
    if (!activeClient || editingAlias) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        // An open dialog takes Escape for itself; capture runs before it closes.
        if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        onCloseClient();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [activeClient, editingAlias, onCloseClient]);

  if (subTab === "bluetooth") {
    return (
      <div role="tabpanel" aria-label={tr("蓝牙终端")} className="u5-page">
        <MobileGlassHeader onBack={() => onSubTabChange("list")} backLabel={tr("返回网络终端")} title={tr("蓝牙终端")} />
        {snap.router.remoteGateway ? <span className="text-center text-sm text-[var(--u5-ink-3)]">{tr("蓝牙网关不可用")}</span> : <BluetoothPanel />}
      </div>
    );
  }

  if (activeClient) {
    const activeMac = activeClient.mac ?? "";
    const activeIp = activeClient.ip ?? "";
    const activeSeries =
      tpData?.window === seriesWindow &&
      (activeMac ? tpData.mac?.toUpperCase() === activeMac.toUpperCase() : tpData.ip === activeIp)
        ? tpData
        : null;
    const hasPersisted = (activeSeries?.points.length ?? 0) > 0;
    const winDownGb =
      hasPersisted && activeSeries ? activeSeries.totalDownBytes / (1024 * 1024 * 1024) : undefined;
    const winUpGb =
      hasPersisted && activeSeries ? activeSeries.totalUpBytes / (1024 * 1024 * 1024) : undefined;

    return (
      <div role="tabpanel" aria-label={tr("终端详情")} className="flex min-h-0 flex-1 flex-col">
        <ClientDetailView
          client={activeClient}
          snap={snap}
          compact={compact}
          editingAlias={editingAlias}
          aliasFormSlot={
            <AliasForm key={activeClient.id}
              initial={activeClient.alias || activeClient.name}
              save={(alias) => onUpdateAlias(activeClient.id, alias)}
              close={() => setEditingAlias(false)}
            />
          }
          detailPolicySlot={
            <DetailPolicy
              key={"policy-" + activeClient.mac}
              client={activeClient}
              source={policies}
              onOpenPolicy={onOpenPolicy}
            />
          }
          modalTab={modalTab}
          tpWindow={tpWindow}
          seriesWindow={seriesWindow}
          auditWindow={auditWindow}
          activeSeries={activeSeries}
          winDownGb={winDownGb}
          winUpGb={winUpGb}
          recentLogs={recentLogs}
          recentDomains={recentDomains}
          onStartEditAlias={() => setEditingAlias(true)}
          onCloseClient={() => {
            setEditingAlias(false);
            onCloseClient();
          }}
          onToggleFixedIp={onToggleFixedIp}
          onOpenPolicy={onOpenPolicy}
          onOpenTimeline={onOpenTimeline && activeClient.mac ? () => onOpenTimeline(activeClient.mac) : undefined}
          onOpenFlows={
            onOpenFlows
              ? (q) => {
                  setEditingAlias(false);
                  onOpenFlows(q);
                }
              : undefined
          }
          onModalTabChange={setModalTab}
          onWindowChange={setTpWindow}
        />
      </div>
    );
  }

  return (
    <div role="tabpanel" aria-label={tr("网络终端")} className="flex min-h-0 flex-1 flex-col">
      <ClientListView
        snap={snap}
        compact={compact}
        selectedClientId={selectedClientId}
        control={control}
        managedClient={managedClient}
        onSubTabChange={onSubTabChange}
        onOpenTimeline={onOpenTimeline}
        onSelectClient={onSelectClient}
      />
    </div>
  );
}
