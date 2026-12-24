import { tr } from "../../i18n/index.ts";
import { useState } from "react";
import type { EthernetPort, FanTelemetry, NetworkSnapshot } from "../../types/network";
import { DeviceIcon } from "../../components/DeviceIcon";
import { N150Chassis, type Perspective } from "../../components/N150Chassis";
import { FrontInspector, FrontPorts } from "../../components/N150ChassisTwin";
import {
  DualAreaChart,
  InsetKeyValueRow,
  PortSocketSvg,
  fmtCompactRate,
  fmtUptimeZh,
} from "../../components/v5/UniFiPrimitives";

// Linux reports counters at the gateway. On a LAN port the client is the sender of RX.
export function portDirections<T>(role: EthernetPort["role"], rx: T, tx: T) {
  return role === "LAN" ? { up: rx, down: tx } : { up: tx, down: rx };
}

// Keep the original peer (including its address) available for global search.
export function portPeerName(port: EthernetPort) {
  return port.connectedTo?.replace(/\s+\((?:\d{1,3}\.){3}\d{1,3}\)$/, "");
}

/** The picture of what a LAN port is plugged into. The WAN side is a line, not a device. */
function PortPeerIcon({ port, size }: { port: EthernetPort; size: number }) {
  if (port.role !== "LAN" || !port.connectedTo) return null;
  const ip = port.connectedTo.match(/\(((?:\d{1,3}\.){3}\d{1,3})\)$/)?.[1];
  return <DeviceIcon ip={ip} name={portPeerName(port)} size={size} />;
}

export function PortRates({ port }: { port: EthernetPort }) {
  const { up, down } = portDirections(port.role, port.rxMbps, port.txMbps);
  if (port.ratesValid === false) return <>—</>;
  return (
    <>
      <span className="whitespace-nowrap text-[var(--rate-up)]">↑ {fmtCompactRate(up)}</span>{" "}
      <span className="whitespace-nowrap text-[var(--rate-down)]">↓ {fmtCompactRate(down)}</span>
    </>
  );
}

export function HardwarePortsSection({
  snap,
  ports,
  activePort,
  activePortChart,
  fan,
  compact,
  onSelectPort,
}: {
  snap: NetworkSnapshot;
  ports: EthernetPort[];
  activePort: EthernetPort | undefined;
  activePortChart: { down: number[]; up: number[]; labels?: string[]; hasHistory: boolean };
  fan: FanTelemetry | undefined;
  compact: boolean;
  onSelectPort: (id: string) => void;
}) {
  const [chassisView, setChassisView] = useState<Perspective>("rear");
  const [chassisManual, setChassisManual] = useState(false);
  const [selectedFrontPort, setSelectedFrontPort] = useState<string>("HDMI");

  const peakUp = activePortChart.up.length > 0 ? Math.max(...activePortChart.up) : 0;
  const peakDown = activePortChart.down.length > 0 ? Math.max(...activePortChart.down) : 0;
  const chartLabels =
    activePortChart.labels && activePortChart.labels.length >= 2
      ? activePortChart.labels
      : ["-12m", "-6m", tr("现在")];

  return (
    <section className="u5-m-card flex flex-col gap-3.5 p-4 lg:!rounded-none lg:!border-0 lg:!bg-transparent lg:p-0 lg:!shadow-none">
      {(!compact || snap.router.remoteGateway) && (
        <div className="flex flex-col gap-0.5">
          <span className="whitespace-nowrap text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">
            {snap.router.model}
          </span>
          <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
            {snap.router.cpuModel} / {snap.router.osVersion}
          </div>
        </div>
      )}

      {!snap.router.remoteGateway && <div className="u5-n150-stage relative flex h-[210px] w-full items-center justify-center overflow-hidden sm:h-[250px] lg:h-[260px] [&_.bk-drawing]:!my-0 [&_.bk-drawing]:shrink-0">
        <N150Chassis
          view={chassisView}
          manual={chassisManual}
          artPrefix="hw-front"
          onCamera={(v, m) => {
            setChassisView(v);
            setChassisManual(m);
          }}
          select={(id) => {
            const hit = ports.find((p) => p.id.toLowerCase() === id.toLowerCase());
            if (hit) onSelectPort(hit.id);
            else setSelectedFrontPort(id);
          }}
          ports={ports}
          io={snap.router.hardwareIo}
          online={true}
          rpm={fan?.rpm ?? snap.router.fanRpm}
        />
      </div>}

      <div className="flex flex-col gap-2">
        {chassisView === "front" ? (
          <div className="bk-twin !flex min-h-[84px] w-full items-center [container-type:inline-size] [&_.bk-front]:!min-h-[84px] [&_.bk-front]:w-full [&_.bk-front]:!pb-0 [&_.bk-front_button]:rounded-[var(--u5-r-ctrl)] [&_.bk-front_button]:px-1 [&_.bk-front_button]:py-1.5 [&_.bk-front_button]:transition [&_.bk-front_button:hover]:bg-[var(--u5-hover)]">
            <FrontPorts
              active={selectedFrontPort}
              select={setSelectedFrontPort}
              io={snap.router.hardwareIo}
              artPrefix="hw-front"
            />
          </div>
        ) : (
          <div className={`grid min-h-[84px] w-full items-center gap-1.5 ${snap.router.remoteGateway ? "grid-cols-3" : "grid-cols-6 lg:hidden"}`} role="group" aria-label={snap.router.remoteGateway ? tr("物理网口链路详情") : tr("背面 6 口 2.5G 物理网口")}>
            {ports.map((p) => {
              const isSelected = activePort?.id === p.id;
              const up = p.status !== "down";
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectPort(p.id)}
                  aria-pressed={isSelected}
                  className={`flex h-[74px] flex-col items-center justify-center gap-1 rounded-[var(--u5-r-ctrl)] px-1 py-1.5 text-center transition ${
                    isSelected ? "bg-[var(--u5-selected)]" : "bg-transparent hover:bg-[var(--u5-hover)]"
                  }`}
                >
                  <span
                    className={`u5-mono text-[length:var(--u5-fs-xs)] font-semibold uppercase leading-none ${
                      isSelected ? "text-[var(--u5-blue)]" : up ? "text-[var(--u5-ink)]" : "text-[var(--u5-ink-3)]"
                    }`}
                  >
                    {p.id}
                  </span>
                  <PortSocketSvg up={up} speedMbps={p.speedMbps} selected={isSelected} />
                  <span
                    className={`u5-mono text-[length:var(--u5-fs-xs)] font-medium leading-none ${
                      up ? "text-[var(--u5-ink)]" : "text-[var(--u5-ink-3)]"
                    }`}
                  >
                    {p.status === "up-2.5g" ? "2.5G" : p.status === "up-1g" ? "1G" : tr("未连接##网口")}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="flex min-h-[42px] items-center border-t border-[var(--u5-hairline)] pt-2.5">
          {chassisView === "front" ? (
            <div className="bk-twin !block w-full [&_.bk-inspector]:!border-t-0 [&_.bk-inspector]:!pt-0">
              <FrontInspector id={selectedFrontPort} io={snap.router.hardwareIo} />
            </div>
          ) : activePort ? (
            compact ? (
              <div className="flex w-full items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)]">
                    <PortSocketSvg up={activePort.status !== "down"} speedMbps={activePort.speedMbps} selected={true} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">
                      <PortPeerIcon port={activePort} size={20} />
                      <span className="truncate">{activePort.id.toUpperCase()} {portPeerName(activePort) || activePort.label}</span>
                    </div>
                    <div
                      className={`u5-mono text-[length:var(--u5-fs-sm)] font-medium ${
                        activePort.status !== "down" ? "text-[var(--u5-ink-2)]" : "text-[var(--u5-ink-3)]"
                      }`}
                    >
                      {activePort.status === "up-2.5g" ? "2.5 GbE" : activePort.status === "up-1g" ? "GbE" : tr("未连接")}
                    </div>
                  </div>
                </div>
                <div className="u5-mono flex shrink-0 flex-col items-end text-[length:var(--u5-fs-sm)] leading-snug">
                  {activePort.ratesValid === false ? (
                    <span className="text-[var(--u5-ink-3)]">—</span>
                  ) : (
                    (() => {
                      const { up, down } = portDirections(activePort.role, activePort.rxMbps, activePort.txMbps);
                      return (
                        <>
                          <span className="text-[var(--rate-up)]">{fmtCompactRate(up)} ↑</span>
                          <span className="text-[var(--rate-down)]">{fmtCompactRate(down)} ↓</span>
                        </>
                      );
                    })()
                  )}
                </div>
              </div>
            ) : (
              <div className="flex w-full flex-wrap items-center justify-between gap-2 text-[length:var(--u5-fs-sm)]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--u5-ink)]">
                  <PortPeerIcon port={activePort} size={20} />
                  {activePort.id.toUpperCase()} {portPeerName(activePort) || activePort.label}
                </span>
                <span className="u5-mono flex items-center gap-3 text-[length:var(--u5-fs-sm)]">
                  <PortRates port={activePort} />
                  <span className={activePort.crcErrors > 0 ? "text-[var(--u5-warn)]" : "text-[var(--u5-ink-3)]"}>
                    CRC {activePort.crcErrors}
                  </span>
                </span>
              </div>
            )
          ) : null}
        </div>
      </div>

      {activePort && (
        <div className="flex flex-col gap-1.5">
          {activePortChart.hasHistory ? (
            <>
              <div className="flex items-center justify-between gap-2 text-[length:var(--u5-fs-xs)]">
                <span className="font-medium text-[var(--u5-ink-2)]">{tr("端口流量趋势")}</span>
                <span className="u5-mono flex items-center gap-2 text-[var(--u5-ink-3)]">
                  <span>{tr("峰值")}</span>
                  <span className="text-[var(--rate-up)]">↑ {fmtCompactRate(peakUp)}</span>
                  <span className="text-[var(--rate-down)]">↓ {fmtCompactRate(peakDown)}</span>
                </span>
              </div>
              <div className="[&_.u5-mono>span:last-child>span:first-child:not(:only-child)]:!hidden">
                <DualAreaChart
                  downSeries={activePortChart.down}
                  upSeries={activePortChart.up}
                  xLabels={chartLabels}
                  height={128}
                />
              </div>
            </>
          ) : (
            <div className="flex h-[128px] items-center justify-center rounded-[var(--u5-r-panel)] bg-[var(--u5-subtle)] text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
              {tr("该端口暂无历史流量采样")}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function PortLinkTableSection({
  snap,
  ports,
  activePort,
  compact,
  onSelectPort,
}: {
  snap: NetworkSnapshot;
  ports: EthernetPort[];
  activePort: EthernetPort | undefined;
  compact: boolean;
  onSelectPort: (id: string) => void;
}) {
  return (
    <>
      {compact && (
        <section className="u5-m-card divide-y divide-[var(--u5-hairline)]">
          <InsetKeyValueRow label={tr("网关 IP")} value={snap.router.gatewayIp || "—"} copyValue={snap.router.gatewayIp} />
          <InsetKeyValueRow label={tr("外网 IP")} value={snap.router.wanIp || "—"} copyValue={snap.router.wanIp || undefined} />
          <InsetKeyValueRow label={tr("系统版本")} value={snap.router.osVersion || "—"} />
          <InsetKeyValueRow label={tr("运行时间")} value={fmtUptimeZh(snap.router.uptimeSec)} />
          <InsetKeyValueRow
            label={tr("内存占用")}
            value={
              typeof snap.router.memUsedGb === "number" && typeof snap.router.memTotalGb === "number" && snap.router.memTotalGb > 0
                ? `${Math.min(100, Math.round((snap.router.memUsedGb / snap.router.memTotalGb) * 100))}%`
                : "—"
            }
          />
          <InsetKeyValueRow
            label={tr("负载均值")}
            value={
              typeof snap.router.load1 === "number" && typeof snap.router.cpuLoadPct === "number"
                ? `${snap.router.load1.toFixed(2)} / ${snap.router.cpuLoadPct.toFixed(0)}%`
                : typeof snap.router.cpuLoadPct === "number"
                  ? `${snap.router.cpuLoadPct.toFixed(0)}%`
                  : "—"
            }
          />
        </section>
      )}

      <section className="hidden lg:block [container-type:inline-size]">
        <div className="mb-2 flex items-center justify-between">
          <span className="u5-sec-title">{tr("物理网口链路详情")}</span>
          <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
            {tr("{0}/{1} 口在线", ports.filter((p) => p.status.startsWith("up")).length, ports.length)}
          </span>
        </div>
        <table className="u5-table u5-port-links whitespace-nowrap">
          <thead>
            <tr>
              <th>{tr("端口")}</th>
              <th>{tr("角色与对端")}</th>
              <th>{tr("协商速率")}</th>
              <th className="text-right">{tr("实时速率")}</th>
              <th className="text-right">{tr("错包")}</th>
            </tr>
          </thead>
          <tbody>
            {ports.map((p) => (
              <tr
                key={p.id}
                onClick={() => onSelectPort(p.id)}
                className={`cursor-pointer ${activePort?.id === p.id ? "bg-[var(--u5-blue-soft)]/50" : ""}`}
              >
                <td className="u5-mono font-semibold uppercase">{p.id}</td>
                <td className="w-full">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium text-[var(--u5-ink)]">{p.role}</span>
                    <PortPeerIcon port={p} size={20} />
                    <span className="w-0 flex-1 truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]" title={portPeerName(p)}>
                      {portPeerName(p) || (p.status === "down" ? tr("未接入") : "—")}
                    </span>
                  </div>
                </td>
                <td className="u5-mono">
                  {p.status === "up-2.5g" ? (
                    <span className="font-medium text-[var(--u5-ink)]">2.5G Full</span>
                  ) : p.status === "up-1g" ? (
                    <span className="text-[var(--u5-ink)]">1G Full</span>
                  ) : (
                    <span className="text-[var(--u5-ink-3)]">{tr("未连接")}</span>
                  )}
                </td>
                <td className="u5-mono text-right [&>span]:inline-block [&>span]:min-w-[4.5em]">
                  {p.status.startsWith("up") ? <PortRates port={p} /> : "—"}
                </td>
                <td
                  className={`u5-mono text-right ${
                    p.crcErrors > 0 ? "text-[var(--u5-warn)]" : "text-[var(--u5-ink-3)]"
                  }`}
                >
                  {p.crcErrors}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
