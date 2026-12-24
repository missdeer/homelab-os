import type { ClientDevice, NetworkSnapshot } from "../../types/network";
import type { PingProbeItem } from "../../engine/policy6Api";
import {
  OverviewThroughputPanel,
  OverviewWanSection,
  type LiveAppItem,
  type OverviewChartSeries,
} from "./OverviewWanSection";
import { OverviewClientsSection, type SignalDot } from "./OverviewClientsSection";

export interface OverviewDesktopProps {
  snap: NetworkSnapshot;
  sidebarTab: "wan1" | "tailscale";
  onSidebarTabChange: (tab: "wan1" | "tailscale") => void;
  wifiBand: "2.4G" | "5G";
  onWifiBandChange: (band: "2.4G" | "5G") => void;
  pings: PingProbeItem[] | null;
  onlineClients: ClientDevice[];
  wifiClients: ClientDevice[];
  activeTiles: ClientDevice[];
  topRateClients: ClientDevice[];
  upPorts: number;
  runningDocker: number;
  liveApps: LiveAppItem[];
  chartSeries: OverviewChartSeries;
  total24hGb: number;
  proxySharePct: number;
  signalDots: SignalDot[];
  nvmeDrive: NetworkSnapshot["storage"][number] | undefined;
  sataDrive: NetworkSnapshot["storage"][number] | undefined;
  usLatency: number | undefined;
  measuredWifiCount: number;
  excellentWifiCount: number;
  goodWifiCount: number;
  mediumWifiCount: number;
  criticalWifiCount: number;
  weakWifiCount: number;
  clientRate: (c: ClientDevice) => number;
  clientVolume: (c: ClientDevice) => number;
  volumeText: (c: ClientDevice) => string;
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

export function OverviewDesktop({
  snap,
  sidebarTab,
  onSidebarTabChange,
  wifiBand,
  onWifiBandChange,
  pings,
  onlineClients,
  wifiClients,
  activeTiles,
  topRateClients,
  upPorts,
  runningDocker,
  liveApps,
  chartSeries,
  total24hGb,
  proxySharePct,
  signalDots,
  nvmeDrive,
  sataDrive,
  usLatency,
  measuredWifiCount,
  excellentWifiCount,
  goodWifiCount,
  mediumWifiCount,
  criticalWifiCount,
  weakWifiCount,
  clientRate,
  clientVolume,
  volumeText,
  onOpenClients,
  onOpenClientDetail,
  onOpenTopology,
  onOpenFloorplan,
  onOpenHardware,
  onOpenRadio,
  onOpenProxy,
  onOpenPolicy,
  onOpenSpeed,
  onOpenDocker,
  onOpenDrive,
  onOpenEvents,
}: OverviewDesktopProps) {
  return (
    <div className="grid min-h-0 flex-1 overflow-hidden grid-cols-[308px_minmax(0,1fr)] xl:grid-cols-[328px_minmax(0,1fr)] bg-[var(--u5-canvas)]">
      <OverviewWanSection
        snap={snap}
        sidebarTab={sidebarTab}
        onSidebarTabChange={onSidebarTabChange}
        pings={pings}
        upPorts={upPorts}
        onlineCount={onlineClients.length}
        runningDocker={runningDocker}
        total24hGb={total24hGb}
        proxySharePct={proxySharePct}
        usLatency={usLatency}
        liveApps={liveApps}
        nvmeDrive={nvmeDrive}
        sataDrive={sataDrive}
        onOpenHardware={onOpenHardware}
        onOpenRadio={onOpenRadio}
        onOpenClients={onOpenClients}
        onOpenDocker={onOpenDocker}
        onOpenProxy={onOpenProxy}
        onOpenSpeed={onOpenSpeed}
        onOpenDrive={onOpenDrive}
        onOpenEvents={onOpenEvents}
      />

      <div className="u5-pane-scroll flex min-h-0 min-w-0 flex-col justify-start gap-7 bg-[var(--u5-canvas)] px-7 py-5">
        <OverviewThroughputPanel snap={snap} chartSeries={chartSeries} total24hGb={total24hGb} />
        <OverviewClientsSection
          snap={snap}
          onlineClients={onlineClients}
          wifiClients={wifiClients}
          activeTiles={activeTiles}
          topRateClients={topRateClients}
          wifiBand={wifiBand}
          onWifiBandChange={onWifiBandChange}
          signalDots={signalDots}
          measuredWifiCount={measuredWifiCount}
          excellentWifiCount={excellentWifiCount}
          goodWifiCount={goodWifiCount}
          mediumWifiCount={mediumWifiCount}
          criticalWifiCount={criticalWifiCount}
          weakWifiCount={weakWifiCount}
          proxySharePct={proxySharePct}
          clientRate={clientRate}
          clientVolume={clientVolume}
          volumeText={volumeText}
          onOpenClients={onOpenClients}
          onOpenClientDetail={onOpenClientDetail}
          onOpenTopology={onOpenTopology}
          onOpenFloorplan={onOpenFloorplan}
          onOpenRadio={onOpenRadio}
          onOpenPolicy={onOpenPolicy}
          onOpenEvents={onOpenEvents}
        />
      </div>
    </div>
  );
}
