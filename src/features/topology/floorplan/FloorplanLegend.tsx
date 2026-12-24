import { tr } from "../../../i18n/index.ts";
import type { ApRadioNode, ClientDevice } from "../../../types/network";
import type { FloorplanPresenceSensor } from "../../../engine/liveAdapter";
import type { CalibratedSignalSample } from "../../../engine/rfCalibration";
import { StatusPulseDot } from "../../../components/ui/Primitives";
import { HardwareGlyph } from "../../../components/HardwareGlyph";
import { WIFI_TONES, wifiSignalTextClass } from "../../../lib/signalTone";
import { fmtPresenceAge, formatCompactApLabel, resolveApLabelById, rssiGrade, type RoomDef } from "./floorplanCalc";

const SIGNAL_STOPS = [
  { label: tr("极佳"), range: "≥-55", tone: WIFI_TONES.excellent },
  { label: tr("良好"), range: "-65", tone: WIFI_TONES.good },
  { label: tr("偏弱"), range: "-72", tone: WIFI_TONES.fair },
  { label: tr("临界"), range: "<-72", tone: WIFI_TONES.poor },
] as const;

export function FloorplanLegend() {
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-[var(--u5-hairline)] bg-[var(--u5-surface)] px-3.5 py-2.5 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-2)] sm:px-4"
      aria-label={tr("户型图图例与信号强度色阶")}
    >
      <div className="flex shrink-0 items-center gap-3 whitespace-nowrap">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-3.5 rounded-[1px] bg-[var(--u5-ink)]" />
          <span>{tr("承重墙")}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-3.5 rounded-[1px] bg-[var(--u5-ink-3)]" />
          <span>{tr("隔墙")}</span>
        </span>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
        <span
          aria-hidden="true"
          className="h-2 w-20 shrink-0 rounded-full sm:w-28"
          style={{ background: `linear-gradient(90deg, ${SIGNAL_STOPS.map(s => s.tone.color).join(", ")})` }}
        />
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 whitespace-nowrap">
          {SIGNAL_STOPS.map((stop) => (
            <span key={stop.label} className="inline-flex items-baseline gap-1">
              <span className={`font-medium ${stop.tone.text}`}>{stop.label}</span>
              <span className="u5-mono text-[var(--u5-ink-3)]">{stop.range}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export interface RoomCoverageItem {
  room: RoomDef;
  s5: CalibratedSignalSample;
  s24: CalibratedSignalSample;
  surveyCnt5: number;
}

export function FloorplanCoverageMatrix({
  roomCoverage,
  calMode,
  calBadgeText,
  apNodes,
}: {
  roomCoverage: RoomCoverageItem[];
  calMode: string;
  calBadgeText: string;
  apNodes?: ApRadioNode[];
}) {
  return (
    <section className="ui-panel overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 ui-hairline-b">
        <h3 className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tr("房间信号")}</h3>
        <span
          className={`u5-mono text-[length:var(--u5-fs-sm)] font-medium ${
            calMode === "calibrated" ? "text-[var(--u5-ok)]" : "text-[var(--u5-ink-3)]"
          }`}
        >
          {calBadgeText}
        </span>
      </div>

      <div className="divide-y divide-[var(--u5-hairline)] md:hidden">
        {roomCoverage.map(({ room, s5, s24, surveyCnt5 }) => {
          const apLabel = resolveApLabelById(s5.bestAp, apNodes);
          return (
            <div key={room.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[length:var(--u5-fs-sm)]">
              <div className="min-w-0">
                <div className="flex min-w-0 items-baseline gap-1.5">
                  <span className="truncate font-semibold text-[var(--u5-ink)]">{room.name}</span>
                  {room.area && <span className="shrink-0 u5-mono text-[var(--u5-ink-3)]">{room.area}</span>}
                  {surveyCnt5 > 0 && (
                    <span className="u5-badge bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]">
                      {tr("实测 {0}", surveyCnt5)}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[var(--u5-ink-3)]">
                  {apLabel} /{" "}
                  {s5.loadWalls > 0 ? tr("承重×{0}", s5.loadWalls) : s5.partWalls > 0 ? tr("隔墙×{0}", s5.partWalls) : tr("直达")} /{" "}
                  {s5.source === "calibrated" ? tr("已校准") : tr("推演")}
                </div>
              </div>
              <div className="shrink-0 text-right u5-mono">
                <div className={`font-semibold ${rssiGrade(s5.rssiDbm).cls}`}>5G {s5.rssiDbm} dBm</div>
                <div className={rssiGrade(s24.rssiDbm).cls}>2.4G {s24.rssiDbm} dBm</div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-left text-[length:var(--u5-fs-sm)] lg:max-xl:table-fixed">
          <thead>
            <tr className="ui-hairline-b text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-3)]">
              <th className="whitespace-nowrap px-4 py-2 font-medium lg:max-xl:w-[27%] lg:max-xl:px-2">{tr("房间")}</th>
              <th className="whitespace-nowrap px-3 py-2 font-medium lg:max-xl:px-2">{tr("优选 AP / 穿墙")}</th>
              <th className="whitespace-nowrap px-3 py-2 text-right font-medium lg:max-xl:w-[68px] lg:max-xl:px-1.5">5GHz</th>
              <th className="whitespace-nowrap px-4 py-2 text-right font-medium lg:max-xl:w-[70px] lg:max-xl:px-2">2.4GHz</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--u5-hairline)]">
            {roomCoverage.map(({ room, s5, s24, surveyCnt5 }) => {
              const apLabel = resolveApLabelById(s5.bestAp, apNodes);
              const bestApNode = apNodes?.find((a) => a.id === s5.bestAp);
              const shortApLabel = bestApNode ? formatCompactApLabel(bestApNode) : apLabel;
              const wallNote = s5.loadWalls > 0 ? tr("承重×{0}", s5.loadWalls) : s5.partWalls > 0 ? tr("隔墙×{0}", s5.partWalls) : tr("直达");
              const sourceNote = s5.source === "calibrated" ? tr("校准") : tr("推演");
              return (
                <tr key={room.id} className="hover:bg-[var(--u5-hover)]">
                  <td className="px-4 py-2 font-medium text-[var(--u5-ink)] lg:max-xl:px-2">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 lg:max-xl:flex-col lg:max-xl:items-start lg:max-xl:gap-y-0">
                      <div className="flex min-w-0 max-w-full items-center gap-1">
                        <span className="truncate">{room.name}</span>
                        {surveyCnt5 > 0 && (
                          <span className="u5-badge bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]">
                            {tr("实测")}
                          </span>
                        )}
                      </div>
                      {room.area && (
                        <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)] lg:max-xl:text-[length:var(--u5-fs-xs)]">
                          {room.area}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] lg:max-xl:px-2">
                    <div className="min-w-0">
                      <span className="whitespace-nowrap lg:max-xl:hidden">{apLabel}</span>
                      <span
                        className="hidden truncate font-medium text-[var(--u5-ink-2)] lg:max-xl:block"
                        title={apLabel}
                      >
                        {shortApLabel}
                      </span>
                      <span className="ml-1.5 whitespace-nowrap font-code text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)] lg:max-xl:ml-0 lg:max-xl:mt-0.5 lg:max-xl:block lg:max-xl:truncate">
                        {wallNote} {sourceNote}
                      </span>
                    </div>
                  </td>
                  <td className={`whitespace-nowrap px-3 py-2 text-right u5-mono font-semibold lg:max-xl:px-1.5 ${rssiGrade(s5.rssiDbm).cls}`}>
                    {s5.rssiDbm} dBm
                  </td>
                  <td className={`whitespace-nowrap px-4 py-2 text-right u5-mono lg:max-xl:px-2 ${rssiGrade(s24.rssiDbm).cls}`}>
                    {s24.rssiDbm} dBm
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function FloorplanPresencePanel({
  sensors,
  nowSec,
}: {
  sensors: FloorplanPresenceSensor[];
  nowSec: number;
}) {
  if (sensors.length === 0) return null;
  const occupiedCount = sensors.filter((s) => s.occupied).length;
  return (
    <section className="ui-panel overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-4 py-3 ui-hairline-b">
        <h3 className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tr("毫米波空间感知")}</h3>
        <span
          className={`shrink-0 whitespace-nowrap u5-mono text-[length:var(--u5-fs-sm)] font-medium ${
            occupiedCount > 0 ? "text-[var(--u5-ok)]" : "text-[var(--u5-ink-3)]"
          }`}
        >
          {occupiedCount > 0 ? tr("{0} 间有人 / 共 {1} 处", occupiedCount, sensors.length) : tr("全部无人 / {0} 处", sensors.length)}
        </span>
      </div>
      <div className="divide-y divide-[var(--u5-hairline)]">
        {sensors.map((s) => {
          const age = fmtPresenceAge(s.changedAt, nowSec);
          const lowBat = typeof s.batteryPct === "number" && s.batteryPct <= 35;
          return (
            <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[length:var(--u5-fs-sm)]">
              <div className="flex min-w-0 items-center gap-2.5">
                <StatusPulseDot tone={s.occupied ? "green" : "muted"} size="sm" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium text-[var(--u5-ink)]">{s.roomLabel || s.name}</span>
                    <span
                      className={`u5-badge ${
                        s.occupied
                          ? "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]"
                          : "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]"
                      }`}
                    >
                      {s.occupied ? tr("有人") : tr("无人")}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                    {s.name}{age ? ` / ${age}` : ""}
                  </div>
                </div>
              </div>
              <div className="shrink-0 text-right u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                {typeof s.lux === "number" && <span>{s.lux} lx</span>}
                {typeof s.batteryPct === "number" && (
                  <span className={`ml-2 ${lowBat ? "text-[var(--u5-warn)]" : "text-[var(--u5-ink-3)]"}`}>
                    {s.batteryPct}%
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function FloorplanWeakClientsList({
  weakClients,
  onSelectClient,
}: {
  weakClients: ClientDevice[];
  onSelectClient: (id: string) => void;
}) {
  return (
    <div className="divide-y divide-[var(--u5-hairline)]">
      {weakClients.length === 0 ? (
        <div className="px-4 py-6 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{tr("全屋在线设备信号均良好")}</div>
      ) : (
        weakClients.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => onSelectClient(c.id)}
            className="flex w-full items-center justify-between gap-2.5 px-4 py-2.5 text-left text-[length:var(--u5-fs-sm)] transition-colors hover:bg-[var(--u5-hover)]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <HardwareGlyph kind={c.kind} size="xs" />
              <div className="min-w-0">
                <div className="truncate font-medium text-[var(--u5-ink)]">{c.alias || c.name}</div>
                <div className="truncate font-code text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{c.uplinkLabel}</div>
              </div>
            </div>
            <span className={`shrink-0 whitespace-nowrap u5-mono font-semibold ${wifiSignalTextClass(c.signalDbm)}`}>
              {c.signalDbm} dBm
            </span>
          </button>
        ))
      )}
    </div>
  );
}
