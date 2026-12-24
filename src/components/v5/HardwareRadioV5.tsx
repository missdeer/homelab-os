import { tr } from "../../i18n/index.ts";
import { useEffect, useMemo, useState } from "react";
import {
  IconCpu as Cpu,
  IconRadio as Radio,
  IconSearch as Search,
} from "./KubaiIcons";
import type { EthernetPort, NetworkSnapshot } from "../../types/network";
import {
  createLiveBaseSnapshot,
  fetchLivePortHistory,
  type LivePortHistorySeries,
} from "../../engine/liveAdapter";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import "../n150.css";
import { MobileGlassHeader, OutlineSeg } from "./UniFiPrimitives";
import {
  HardwarePortsSection,
  PortLinkTableSection,
  portDirections,
} from "../../features/hardware/HardwarePortsSection";
import { HardwareThermalSection } from "../../features/hardware/HardwareThermalSection";
import { HardwareSpecsCard } from "../../features/hardware/HardwareSpecsCard";
import { HardwareRadioSection } from "../../features/hardware/HardwareRadioSection";

export { portDirections };

export type HardwareSubTab = "ports" | "radio";

interface HardwareRadioV5Props {
  snap?: NetworkSnapshot;
  subTab: HardwareSubTab;
  onSubTabChange: (tab: HardwareSubTab) => void;
  onSelectClient: (id: string) => void;
  onNavigateMobileHub?: (dest: "radio" | "speed" | "docker" | "drive" | "settings") => void;
}

const BASE_SNAP = createLiveBaseSnapshot();

const selectHardwareSlice = (s: TelemetryState) => ({
  router: s.snap.router,
  ports: s.snap.ports,
  apNodes: s.snap.apNodes,
  clients: s.snap.clients,
  storage: s.snap.storage,
  freshness: s.snap.freshness,
});

export function HardwareRadioV5({
  snap: snapProp,
  subTab,
  onSubTabChange,
  onSelectClient,
}: HardwareRadioV5Props) {
  const storeSlice = useTelemetrySlice(selectHardwareSlice, shallowEqual);
  const snap = useMemo<NetworkSnapshot>(
    () => snapProp ?? { ...BASE_SNAP, ...storeSlice },
    [snapProp, storeSlice],
  );
  const compact = useCompactLayout();
  const [selectedPortId, setSelectedPortId] = useState<string>("eth0");
  const [portSeries, setPortSeries] = useState<LivePortHistorySeries[]>([]);
  const [portStepSec, setPortStepSec] = useState(300);

  useEffect(() => {
    if (subTab !== "ports") return;
    const ctrl = new AbortController();
    fetchLivePortHistory(ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted && res?.ok) {
          setPortSeries(res.ports ?? []);
          setPortStepSec(res.stepSec || 300);
        }
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) console.warn("Failed to load port history", err);
      });
    return () => ctrl.abort();
  }, [subTab]);

  const ports: EthernetPort[] = snap.ports.length > 0 ? snap.ports : [];
  const activePort = ports.find((p) => p.id.toLowerCase() === selectedPortId.toLowerCase()) || ports[0];

  const activePortChart = useMemo(() => {
    const s = portSeries.find((item) => item.id.toLowerCase() === (activePort?.id || "eth0").toLowerCase());
    if (!activePort || !s || s.points.length < 2) {
      return { down: [] as number[], up: [] as number[], labels: [] as string[], hasHistory: false };
    }
    const rx = s.points.map((p) => +((p.rxBytes * 8) / 1e6 / Math.max(1, portStepSec)).toFixed(2));
    const tx = s.points.map((p) => +((p.txBytes * 8) / 1e6 / Math.max(1, portStepSec)).toFixed(2));
    const firstLbl = s.points[0]?.label?.trim();
    const midLbl = s.points[Math.floor(s.points.length / 2)]?.label?.trim();
    const totalMin = Math.round(((s.points.length - 1) * portStepSec) / 60);
    const fallbackStart = totalMin >= 120 ? `-${Math.round(totalMin / 60)}h` : `-${Math.max(2, totalMin)}m`;
    const fallbackMid = totalMin >= 120 ? `-${Math.round(totalMin / 120)}h` : `-${Math.max(1, Math.round(totalMin / 2))}m`;
    const labels = [firstLbl || fallbackStart, midLbl || fallbackMid, tr("现在")];
    return { ...portDirections(activePort.role, rx, tx), labels, hasHistory: true };
  }, [portSeries, activePort, portStepSec]);

  const nvmeDrive = snap.storage.find((d) => d.interface.toLowerCase().includes("nvme")) || snap.storage[0];
  const fan = snap.router.fan;

  const mobileHeader = compact && (
    <div className="flex flex-col gap-3">
      <MobileGlassHeader
        title={tr("网关与射频")}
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
      <OutlineSeg
        ariaLabel={tr("硬件与射频切换")}
        value={subTab}
        onChange={onSubTabChange}
        options={[
          { id: "ports", label: tr("网关与网口"), icon: <Cpu size={15} /> },
          { id: "radio", label: tr("无线与射频"), icon: <Radio size={15} /> },
        ]}
      />
    </div>
  );

  if (subTab === "radio") {
    return (
      <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 px-4 py-4 lg:gap-6 lg:px-8 lg:py-6">
        {mobileHeader}
        <div role="tabpanel" aria-label={tr("射频与信道")} className="u5-radio-panel flex flex-col gap-4 lg:gap-6">
          <HardwareRadioSection snap={snap} compact={compact} onSelectClient={onSelectClient} />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 px-4 py-4 lg:gap-6 lg:px-8 lg:py-6">
      {mobileHeader}
      <div role="tabpanel" aria-label={tr("端口与硬件")} className="flex flex-col gap-4 lg:gap-6">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-8">
          <div className="lg:col-span-5">
            <HardwarePortsSection
              snap={snap}
              ports={ports}
              activePort={activePort}
              activePortChart={activePortChart}
              fan={fan}
              compact={compact}
              onSelectPort={setSelectedPortId}
            />
          </div>

          <div className="flex flex-col gap-6 lg:col-span-7">
            <PortLinkTableSection
              snap={snap}
              ports={ports}
              activePort={activePort}
              compact={compact}
              onSelectPort={setSelectedPortId}
            />
            {!snap.router.remoteGateway && <HardwareThermalSection snap={snap} fan={fan} nvmeDrive={nvmeDrive} compact={compact} />}
          </div>
        </div>

        <HardwareSpecsCard snap={snap} fan={fan} nvmeDrive={nvmeDrive} compact={compact} />
      </div>
    </div>
  );
}
