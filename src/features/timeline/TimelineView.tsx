import { tr } from "../../i18n/index.ts";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import type { ApRadioNode, ClientDevice } from "../../types/network";
import { DeviceIcon } from "../../components/DeviceIcon";
import { AuditFields } from "../../components/tools/AuditLogPanel";
import { cleanSsid, extractDurationLabel, formatApLabel, formatBandText, renderHeadline } from "../../components/v5/ConnectionLogList";
import {
  IconClock,
  IconGitBranch,
  IconGlobe,
  IconTimeMachine,
  IconLaptop,
  IconNetwork,
  IconPower,
  IconRefresh,
  IconSearch,
  IconServer,
  IconSettings,
  IconWifi,
  type UIIconProps,
} from "../../components/v5/KubaiIcons";
import { MobileGlassHeader, UniFiSelect } from "../../components/v5/UniFiPrimitives";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { wifiSignalTextClass } from "../../lib/signalTone";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import {
  KEEP_DAYS,
  dayStart,
  foldTimeline,
  groupByDay,
  groupOf,
  shiftDay,
  type TimelineDay,
  type TimelineEntry,
  type TimelineGroup,
  type TimelineRow,
} from "./timelineModel";
import { useTimeline } from "./useTimeline";
import "./timeline.css";

type Filter = "all" | TimelineGroup;

const FILTERS: Array<{ id: Filter; label: string; icon: ComponentType<UIIconProps> }> = [
  { id: "all", label: tr("全部事件"), icon: IconTimeMachine },
  { id: "presence", label: tr("设备上下线"), icon: IconPower },
  { id: "roam", label: tr("漫游与地址"), icon: IconWifi },
  { id: "wan", label: tr("宽带"), icon: IconGlobe },
  { id: "autopilot", label: tr("自动选路"), icon: IconGitBranch },
  { id: "operation", label: tr("操作记录"), icon: IconSettings },
  { id: "system", label: tr("系统与安全"), icon: IconServer },
];

const pad = (n: number) => String(n).padStart(2, "0");
const clock = (ts: number, seconds = false) => {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}${seconds ? `:${pad(d.getSeconds())}` : ""}`;
};
function dayLabel(start: number): string {
  const d = new Date(start);
  const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = dayStart(Date.now());
  if (start === today) return tr("今天 {0}", md);
  return start === shiftDay(today, -1) ? tr("昨天 {0}", md) : md;
}

const selectSlice = (s: TelemetryState) => ({ clients: s.snap.clients, apNodes: s.snap.apNodes });

interface Names {
  apNodes: ApRadioNode[];
  devices: Array<{ name: string; ip?: string; mac?: string }>;
  device: (e: TimelineEntry) => ClientDevice | undefined;
  name: (e: TimelineEntry) => string;
}

/** The device a row is about. Rows about several devices, or none, show what happened instead. */
function rowDevice(row: TimelineRow, names: Names) {
  if (row.kind === "mass") return null;
  const [e] = row.entries;
  const known = names.device(e);
  if (!known && !e.client) return null;
  return { kind: known?.kind, mac: e.client?.mac, ip: e.client?.ip, name: names.name(e) };
}

function rowIcon(row: TimelineRow): ComponentType<UIIconProps> {
  const e = row.entries[0];
  if (e.client) {
    if (e.client.kind === "ip_change") return IconNetwork;
    if (e.client.kind === "offline") return IconPower;
    return e.client.band === "wired" ? IconNetwork : IconWifi;
  }
  if (e.audit?.category === "device") return IconLaptop;
  return FILTERS.find((f) => f.id === row.group)?.icon ?? IconServer;
}

/** The two lines of a row, and what stands at its right edge. */
function describe(row: TimelineRow, names: Names): { title: ReactNode; sub: ReactNode; right?: ReactNode } {
  const [e] = row.entries;
  if (row.kind === "mass") {
    const list = [...new Set(row.entries.map(names.name))];
    const n = new Set(row.entries.map((x) => x.client?.mac)).size;
    return {
      title: e.client?.kind === "online" ? tr("{0} 台设备同时上线", n) : tr("{0} 台设备同时离线", n),
      sub: list.length > 3 ? tr("{0} 等", list.slice(0, 3).join(tr("、"))) : list.join(tr("、")),
    };
  }
  if (row.kind === "flap") {
    return {
      title: <>{names.name(e)} <span className="tl-weak">{tr("反复上下线 {0} 次", row.entries.length)}</span></>,
      sub: tr("{0} 至 {1}，最后一次为{2}", clock(row.startTs), clock(row.ts), e.client?.kind === "online" ? tr("上线") : tr("离线")),
    };
  }
  if (e.client) {
    const ev = e.client;
    const signal = typeof ev.rssiDbm === "number" && ev.rssiDbm < 0 ? ev.rssiDbm : null;
    const duration = ev.kind === "offline" ? extractDurationLabel(ev) : "";
    return {
      title: names.name(e),
      sub: (
        <>
          {renderHeadline(ev, names.apNodes)}
          {duration && <>{" / "}{tr("在线 {0}", duration)}</>}
        </>
      ),
      right: signal !== null && <span className={`font-medium ${wifiSignalTextClass(signal)}`}>{signal} dBm</span>,
    };
  }
  const audit = e.audit;
  const device = names.device(e);
  return {
    title: <>{audit?.summary}{row.kind === "repeat" && <span className="tl-weak"> {tr("{0} 次", row.entries.length)}</span>}</>,
    sub: [device ? names.name(e) : "", audit?.fields?.reason].filter(Boolean).join(" / ") || FILTERS.find((f) => f.id === row.group)?.label,
  };
}

interface Cells {
  /** What the row is about: a device, or the event itself when no device is. */
  subject: ReactNode;
  /** Left out when the subject already is the event. */
  event?: string;
  network?: ReactNode;
  ap?: string;
  duration?: string;
  ip?: string;
  signal?: number;
  /** Text that takes the place of the connection columns. */
  wide?: ReactNode;
}

const EVENT_LABEL: Record<string, string> = {
  online: tr("上线"),
  offline: tr("离线"),
  roam: tr("漫游##事件"),
  ip_change: tr("换地址"),
};

/** One row spread over the columns of the wide layout. */
function cellsOf(row: TimelineRow, names: Names): Cells {
  const [e] = row.entries;
  const groupLabel = FILTERS.find((f) => f.id === row.group)?.label ?? "";
  if (row.kind === "mass") {
    const text = describe(row, names);
    const shown = [...new Map(row.entries.map((x) => [x.client?.mac, x])).values()].slice(0, 8);
    return {
      subject: text.title,
      event: EVENT_LABEL[e.client?.kind ?? ""] ?? groupLabel,
      wide: (
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex shrink-0 gap-0.5">
            {shown.map((x) => <DeviceIcon key={x.id} mac={x.client?.mac} ip={x.client?.ip} name={names.name(x)} size={20} />)}
          </span>
          <span className="truncate">{text.sub}</span>
        </span>
      ),
    };
  }
  if (e.client) {
    const ev = e.client;
    if (row.kind === "flap") {
      return { subject: names.name(e), event: tr("上下线 {0} 次", row.entries.length), wide: describe(row, names).sub };
    }
    const band = formatBandText(ev.band, ev.ssid);
    const ssid = cleanSsid(ev.ssid);
    const path = ev.kind === "roam" || ev.kind === "ip_change" ? ev.detail?.replace(/^[^：:]*[：:]\s*/, "") : "";
    return {
      subject: names.name(e),
      event: EVENT_LABEL[ev.kind] ?? groupLabel,
      network: path || (ssid ? <>{ssid} <span className="tl-dim">{band.replace(/ IoT$/, "")}</span></> : band),
      ap: formatApLabel(ev.uplink, names.apNodes),
      duration: ev.kind === "offline" ? extractDurationLabel(ev) : "",
      ip: ev.ip,
      signal: typeof ev.rssiDbm === "number" && ev.rssiDbm < 0 ? ev.rssiDbm : undefined,
    };
  }
  const f = e.audit?.fields ?? {};
  const times = row.kind === "repeat" ? <span className="tl-dim"> {tr("{0} 次", row.entries.length)}</span> : null;
  const device = names.device(e);
  const change = f.from && f.to ? `${f.from} → ${f.to}` : "";
  const facts = (
    <>
      {change && <span className="text-[var(--u5-ink)]">{change}</span>}
      {change && f.reason ? <span className="tl-dim">{"  "}{f.reason}</span> : f.reason}
      {!change && !f.reason && f.path && <span className="tl-dim">{[f.client, f.path, f.status].filter(Boolean).join("  ")}</span>}
    </>
  );
  return device
    ? { subject: names.name(e), event: groupLabel, wide: <>{e.audit?.summary}{times}</> }
    : { subject: <>{e.audit?.summary}{times}</>, wide: facts };
}

function WideRow({ row, names, icon: Icon, device }: {
  row: TimelineRow;
  names: Names;
  icon: ComponentType<UIIconProps>;
  device: ReturnType<typeof rowDevice>;
}) {
  const c = cellsOf(row, names);
  return (
    <>
      <time className="u5-mono tl-dim">{clock(row.ts)}</time>
      <span className="tl-c-subject flex min-w-0 items-center gap-2.5" data-span={!c.event || undefined}>
        {device ? <DeviceIcon {...device} size={26} /> : <span className="tl-icon" data-tone={row.tone}><Icon size={14} strokeWidth={1.9} /></span>}
        <span className="truncate font-medium text-[var(--u5-ink)]">{c.subject}</span>
      </span>
      {c.event && <span className="tl-event" data-tone={row.tone}><Icon size={13} strokeWidth={2} /><span className="truncate">{c.event}</span></span>}
      {c.wide !== undefined ? (
        <span className="tl-c-wide truncate">{c.wide}</span>
      ) : (
        <>
          <span className="tl-c-net truncate">{c.network}</span>
          <span className="tl-c-ap flex min-w-0 items-center gap-1.5">
            {c.ap && <><DeviceIcon name={c.ap} size={20} /><span className="truncate">{c.ap}</span></>}
          </span>
          <span className="tl-c-dur u5-mono tl-dim">{c.duration}</span>
          <span className="tl-c-ip u5-mono tl-dim">{c.ip}</span>
          <span className={`u5-mono text-right ${c.signal ? `font-medium ${wifiSignalTextClass(c.signal)}` : ""}`}>{c.signal ? `${c.signal} dBm` : ""}</span>
        </>
      )}
    </>
  );
}

function ClientFacts({ entry, apNodes }: { entry: TimelineEntry; apNodes: ApRadioNode[] }) {
  const ev = entry.client;
  if (!ev) return null;
  const facts: Array<[string, string]> = [
    [tr("时间"), `${dayLabel(dayStart(entry.ts))} ${clock(entry.ts, true)}`],
    [tr("详情"), ev.detail],
    ["IP", ev.ip ?? ""],
    ["MAC", ev.mac],
    [tr("频段"), formatBandText(ev.band, ev.ssid)],
    [tr("接入点"), formatApLabel(ev.uplink, apNodes)],
  ];
  return (
    <dl className="tool-kv">
      {facts.filter(([, v]) => v).map(([k, v]) => (
        <div key={k} className="contents"><dt>{k}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  );
}

function RowDetail({ row, names, onSelectClient, onSelectMac, mac }: {
  row: TimelineRow;
  names: Names;
  onSelectClient: (id: string) => void;
  onSelectMac: (mac: string) => void;
  mac: string;
}) {
  const [e] = row.entries;
  const device = row.kind === "mass" ? undefined : names.device(e);
  return (
    <div className="tl-detail">
      {row.entries.length > 1 && (
        <ol className="tl-sublist">
          {row.entries.map((x) => (
            <li key={x.id}>
              <time className="u5-mono">{clock(x.ts, true)}</time>
              {row.kind === "mass" && <DeviceIcon mac={x.client?.mac} ip={x.client?.ip} name={names.name(x)} size={18} />}
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {row.kind === "mass" ? names.name(x) : x.client ? renderHeadline(x.client, names.apNodes) : x.audit?.summary}
              </span>
            </li>
          ))}
        </ol>
      )}
      {row.entries.length === 1 && e.client && <ClientFacts entry={e} apNodes={names.apNodes} />}
      {row.kind !== "mass" && e.audit && <AuditFields event={e.audit} devices={names.devices} />}
      {device && (
        <div className="flex gap-4 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)]">
          <button type="button" className="hover:underline" onClick={() => onSelectClient(device.id)}>{tr("设备详情")}</button>
          {device.mac && !mac && (
            <button type="button" className="hover:underline" onClick={() => onSelectMac(device.mac)}>{tr("只看这台设备")}</button>
          )}
        </div>
      )}
    </div>
  );
}

const TONE_RANK: Record<TimelineRow["tone"], number> = { bad: 4, warn: 3, blue: 2, ok: 1, off: 0 };

/** Milliseconds into the local day, as a share of 24 clock hours. */
function dayShare(ts: number): number {
  const d = new Date(ts);
  return (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86_400;
}

/**
 * One day as an upright ruler, midnight at the bottom, in the order of the stream.
 * The blue marker is the moment being read; dragging anywhere moves the stream with it.
 */
function DayScale({ day, now, activeId, onJump }: {
  day: TimelineDay;
  now: number;
  activeId: string | null;
  onJump: (rowId: string, smooth?: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const hours = useMemo(() => {
    const out = Array.from({ length: 24 }, () => new Map<TimelineGroup, TimelineRow[]>());
    for (const r of day.rows) {
      const h = out[new Date(r.ts).getHours()];
      h.set(r.group, [...(h.get(r.group) ?? []), r]);
    }
    return out;
  }, [day]);
  const active = day.rows.find((r) => r.id === activeId) ?? day.rows[0];
  const share = drag ?? dayShare(active.ts);
  const isToday = dayStart(now) === day.start;
  const nowShare = isToday ? dayShare(now) : 1;
  const secs = Math.min(86_399, Math.round(share * 86_400));

  const scrub = (y: number) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const at = Math.min(nowShare, Math.max(0, 1 - (y - box.top) / box.height));
    setDrag(at);
    let best = day.rows[0];
    for (const r of day.rows) if (Math.abs(dayShare(r.ts) - at) < Math.abs(dayShare(best.ts) - at)) best = r;
    onJump(best.id, false);
  };

  return (
    <div className="tl-scale" role="group" aria-label={tr("{0} 的时间刻度", dayLabel(day.start))}>
      <div
        ref={ref}
        className="tl-ruler"
        data-drag={drag !== null || undefined}
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          scrub(e.clientY);
        }}
        onPointerMove={(e) => drag !== null && scrub(e.clientY)}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
      >
        <span className="tl-band" style={{ height: `${nowShare * 100}%` }} />
        {hours.map((_, i) => {
          const hour = 23 - i;
          const groups = [...hours[hour]].sort((x, y) => y[1].length - x[1].length).slice(0, 3);
          return (
            <div key={hour} className="tl-hour" data-future={hour / 24 > nowShare || undefined}>
              <span className="tl-hour-label u5-mono" data-covered={Math.abs(hour / 24 - share) < 0.018 || undefined}>{hour > 0 && `${pad(hour)}:00`}</span>
              <span className="tl-ticks" />
              <span className="tl-chips">
                {groups.map(([group, rows]) => {
                  const f = FILTERS.find((x) => x.id === group);
                  const Icon = f?.icon ?? IconServer;
                  const tone = rows.reduce((t, r) => (TONE_RANK[r.tone] > TONE_RANK[t] ? r.tone : t), rows[0].tone);
                  const n = rows.reduce((sum, r) => sum + r.entries.length, 0);
                  const label = `${pad(hour)}:00 ${f?.label ?? ""} ${tr("{0} 条", n)}`;
                  return (
                    <button key={group} type="button" className="tl-chip" data-tone={tone} title={label} aria-label={label} onClick={() => onJump(rows[0].id)}>
                      <Icon size={12} strokeWidth={2} />
                      {n > 1 && <span className="u5-mono">{n}</span>}
                    </button>
                  );
                })}
              </span>
            </div>
          );
        })}
        {day.rows.map((r) => <i key={r.id} className="tl-dot" data-tone={r.tone} style={{ bottom: `${dayShare(r.ts) * 100}%` }} />)}
        <div className="tl-now" style={{ bottom: `${share * 100}%` }}>
          <span className="u5-mono">{pad(Math.floor(secs / 3600))}:{pad(Math.floor(secs / 60) % 60)}:{pad(secs % 60)}</span>
        </div>
      </div>
    </div>
  );
}

export function TimelineView({ mac, onSelectMac, onSelectClient, onBack }: {
  mac: string;
  onSelectMac: (mac?: string) => void;
  onSelectClient: (id: string) => void;
  onBack: () => void;
}) {
  const compact = useCompactLayout();
  const { clients, apNodes } = useTelemetrySlice(selectSlice, shallowEqual);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const t = useTimeline(mac);

  const names = useMemo<Names>(() => {
    const byMac = new Map(clients.filter((c) => c.mac).map((c) => [c.mac.toUpperCase(), c]));
    const macs = (e: TimelineEntry) =>
      e.client ? [e.client.mac] : [e.audit?.fields?.target, e.audit?.fields?.mac].filter((v): v is string => Boolean(v));
    const device = (e: TimelineEntry) => {
      for (const m of macs(e)) {
        const hit = byMac.get(m.toUpperCase());
        if (hit) return hit;
      }
      return undefined;
    };
    return {
      apNodes,
      devices: clients.map((c) => ({ name: c.alias || c.name, ip: c.ip, mac: c.mac })),
      device,
      name: (e) => {
        const c = device(e);
        return c?.alias || c?.name || e.client?.name || e.client?.ip || e.client?.mac || "";
      },
    };
  }, [clients, apNodes]);

  const counts = useMemo(() => {
    const out: Record<string, number> = { all: t.entries.length };
    for (const e of t.entries) out[groupOf(e)] = (out[groupOf(e)] ?? 0) + 1;
    return out;
  }, [t.entries]);

  const days = useMemo(
    () => groupByDay(foldTimeline(filter === "all" ? t.entries : t.entries.filter((e) => groupOf(e) === filter))),
    [t.entries, filter],
  );

  const deviceList = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clients
      .filter((c) => c.mac && (!q || [c.alias, c.name, c.ip, c.mac].some((v) => v?.toLowerCase().includes(q))))
      .sort((a, b) => Number(b.online) - Number(a.online) || (a.alias || a.name).localeCompare(b.alias || b.name, "zh-CN"));
  }, [clients, query]);
  const known = clients.find((c) => c.mac?.toUpperCase() === mac);
  const macName = known ? known.alias || known.name : mac;

  // The scale shows the day being read, and marks the row at the top of the stream.
  const syncActive = useCallback(() => {
    const pane = paneRef.current;
    if (!pane) return;
    const top = pane.getBoundingClientRect().top + 44;
    for (const el of pane.querySelectorAll<HTMLElement>("[data-row]")) {
      if (el.getBoundingClientRect().bottom > top) {
        setActiveId(el.dataset.row ?? null);
        return;
      }
    }
  }, []);
  useEffect(() => {
    if (!compact) syncActive();
  }, [days, compact, syncActive]);
  useEffect(() => {
    paneRef.current?.scrollTo({ top: 0 });
  }, [mac, filter]);

  const jump = (id: string, smooth = true) => {
    const pane = paneRef.current;
    const el = pane?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);
    if (!pane || !el) return;
    pane.scrollTo({ top: pane.scrollTop + el.getBoundingClientRect().top - pane.getBoundingClientRect().top - 40, behavior: smooth ? "smooth" : "instant" });
  };

  const activeDay = days.find((d) => d.rows.some((r) => r.id === activeId)) ?? days[0];
  const step = mac || filter !== "all" ? 14 : 3;

  // Reaching the end reads further back. It fires once per arrival, so a stream too
  // short to scroll does not pull in the whole history; the button is there for that.
  const older = useRef(() => {});
  useEffect(() => {
    older.current = () => {
      if (t.canExtend && !t.extending) void t.extend(step);
    };
  });
  const endRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const seen = new IntersectionObserver(([e]) => e.isIntersecting && older.current());
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  const footer = (
    <div ref={endRef} className="flex flex-col items-center gap-2 py-6 text-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
      {t.error && t.hasData && <span role="alert" className="text-[var(--u5-bad)]">{t.error}</span>}
      {t.devicesSince > 0 && <span>{tr("{0} 之前的设备上下线记录已不可查", dayLabel(dayStart(t.devicesSince)))}</span>}
      {t.canExtend ? (
        <button type="button" className="u5-btn u5-btn-secondary" disabled={t.extending} onClick={() => void t.extend(step)}>
          {t.extending ? tr("读取中…") : tr("再往前 {0} 天", step)}
        </button>
      ) : (
        t.ready && <span>{tr("日志保留 {0} 天，已到最早", KEEP_DAYS)}</span>
      )}
    </div>
  );

  const stream = !t.hasData ? (
    <div className="flex flex-col items-center gap-3 py-16 text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">
      {t.error ? (
        <>
          <span role="alert">{t.error}</span>
          <button type="button" className="u5-btn u5-btn-secondary" onClick={() => void t.refresh()}>{tr("重试")}</button>
        </>
      ) : (
        <span className="inline-flex items-center gap-2"><IconRefresh size={14} className="animate-spin text-[var(--u5-blue)]" />{tr("读取中…")}</span>
      )}
    </div>
  ) : (
    <div aria-busy={!t.ready && !t.error} className="u5-swap">
      {days.map((d) => (
        <section key={d.start} aria-label={dayLabel(d.start)}>
          <div className={compact ? "tl-day" : "tl-day tl-grid"}>
            <h2 className="tl-day-name">
              {dayLabel(d.start)}
              <span className="u5-mono ml-2 font-normal text-[var(--u5-ink-3)]">{tr("{0} 条", d.count)}</span>
            </h2>
            {!compact && (
              <>
                <span>{tr("事件##列名")}</span>
                <span className="tl-c-net">{tr("网络##列名")}</span>
                <span className="tl-c-ap">{tr("接入点")}</span>
                <span className="tl-c-dur">{tr("在线时长")}</span>
                <span className="tl-c-ip">IP</span>
                <span className="text-right">{tr("信号##列名")}</span>
              </>
            )}
          </div>
          <ol className={compact ? "u5-m-card overflow-hidden px-3 py-1" : ""}>
            {d.rows.map((r) => {
              const Icon = rowIcon(r);
              const device = rowDevice(r, names);
              const open = openId === r.id;
              const toggle = () => setOpenId(open ? null : r.id);
              const text = compact ? describe(r, names) : null;
              return (
                <li key={r.id} data-row={r.id} className="tl-row" data-wide={!compact || undefined}>
                  {!text ? (
                    <button type="button" className="tl-line tl-grid" aria-expanded={open} data-active={r.id === activeId || undefined} onClick={toggle}>
                      <WideRow row={r} names={names} icon={Icon} device={device} />
                    </button>
                  ) : (
                    <button type="button" className="tl-main" aria-expanded={open} onClick={toggle}>
                      <time className="u5-mono tl-time">{clock(r.ts)}</time>
                      {device ? (
                        <span className="tl-device">
                          <DeviceIcon {...device} size={30} />
                          <span className="tl-icon tl-badge" data-tone={r.tone}><Icon size={10} strokeWidth={2.2} /></span>
                        </span>
                      ) : (
                        <span className="tl-icon" data-tone={r.tone}><Icon size={15} strokeWidth={1.9} /></span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="tl-title">{text.title}</span>
                        {text.sub && <span className="tl-sub">{text.sub}</span>}
                      </span>
                      {text.right && <span className="u5-mono shrink-0 text-[length:var(--u5-fs-sm)]">{text.right}</span>}
                    </button>
                  )}
                  {open && <RowDetail row={r} names={names} mac={mac} onSelectClient={onSelectClient} onSelectMac={onSelectMac} />}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      {days.length === 0 && t.ready && (
        <div className="flex flex-col items-center gap-2 pt-16 text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">
          <IconClock size={22} />
          <span>{tr("{0} 以来没有相关事件", dayLabel(dayStart(t.from)))}</span>
        </div>
      )}
      {footer}
    </div>
  );

  if (compact) {
    return (
      <div className="u5-page">
        <MobileGlassHeader onBack={onBack} backLabel={tr("返回控制台")} title={tr("时光机")} />
        <div role="group" aria-label={tr("事件类型")} className="flex shrink-0 flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-[var(--u5-r-ctrl)] px-2.5 text-[length:var(--u5-fs-sm)] ${
                filter === f.id ? "bg-[var(--u5-selected)] font-medium text-[var(--u5-blue)]" : "bg-[var(--u5-surface)] font-medium text-[var(--u5-ink-2)]"
              }`}
            >
              {f.label}
              {counts[f.id] > 0 && <span className="u5-mono text-[length:var(--u5-fs-xs)] opacity-70">{counts[f.id]}</span>}
            </button>
          ))}
        </div>
        <UniFiSelect
          ariaLabel={tr("设备")}
          value={mac}
          onChange={(v) => onSelectMac(v)}
          options={[
            { value: "", label: tr("全部设备") },
            ...(mac && !known ? [{ value: mac, label: mac }] : []),
            ...deviceList.map((c) => ({ value: c.mac.toUpperCase(), label: c.alias || c.name, icon: <DeviceIcon kind={c.kind} size={20} dim={!c.online} /> })),
          ]}
          className="w-full"
        />
        {stream}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-[var(--u5-canvas)]">
      <aside className="flex w-[184px] shrink-0 flex-col gap-4 border-r border-[var(--u5-border)] bg-[var(--u5-surface)] p-4 lg:w-[224px]">
        <div className="flex shrink-0 flex-col gap-0.5" role="group" aria-label={tr("事件类型")}>
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)} className={`u5-side-item ${filter === f.id ? "active" : ""}`}>
              <f.icon size={15} strokeWidth={1.8} />
              <span className="truncate">{f.label}</span>
              <span className="u5-mono ml-auto opacity-75">{counts[f.id] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2 border-t border-[var(--u5-border)] pt-4">
          <div className="u5-search">
            <IconSearch size={14} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("筛选设备")} aria-label={tr("筛选设备")} />
          </div>
          <div className="u5-pane-scroll -mx-2 flex min-h-0 flex-1 flex-col gap-0.5 px-2" role="group" aria-label={tr("设备")}>
            {!query && (
              <button type="button" aria-pressed={!mac} onClick={() => onSelectMac("")} className={`u5-side-item shrink-0 ${mac ? "" : "active"}`}>
                {tr("全部设备")}
              </button>
            )}
            {deviceList.map((c) => {
              const on = c.mac.toUpperCase() === mac;
              return (
                <button key={c.id} type="button" aria-pressed={on} onClick={() => onSelectMac(on ? "" : c.mac)} className={`u5-side-item shrink-0 ${on ? "active" : ""}`}>
                  <DeviceIcon kind={c.kind} size={24} dim={!c.online} />
                  <span className="truncate leading-normal" title={c.alias || c.name}>{c.alias || c.name}</span>
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${c.online ? "bg-[var(--u5-ok)]" : "bg-[var(--u5-offline)]"}`} />
                </button>
              );
            })}
          </div>
        </div>
      </aside>

      {activeDay && (
        <div className="flex w-[150px] shrink-0 flex-col border-r border-[var(--u5-border)] bg-[var(--u5-surface)] pb-3 lg:w-[208px]">
          <div className="flex h-10 shrink-0 items-center justify-between whitespace-nowrap px-3 text-[length:var(--u5-fs-sm)] font-semibold text-[var(--u5-ink)]">
            {dayLabel(activeDay.start)}
            <span className="u5-mono hidden font-normal lg:inline text-[var(--u5-ink-3)]">{tr("{0} 条", activeDay.count)}</span>
          </div>
          <DayScale day={activeDay} now={Date.now()} activeId={activeId} onJump={jump} />
        </div>
      )}

      <div ref={paneRef} onScroll={syncActive} className="u5-pane-scroll min-w-0 flex-1">
        <div className="tl-pane px-4 lg:px-5">
          {mac && (
            <div className="flex items-center gap-3 pt-4 text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">
              <DeviceIcon kind={known?.kind} mac={mac} name={macName} size={30} />
              <span className="truncate">{macName}</span>
              <span className="flex shrink-0 gap-3 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)]">
                {known && <button type="button" className="hover:underline" onClick={() => onSelectClient(known.id)}>{tr("设备详情")}</button>}
                <button type="button" className="hover:underline" onClick={() => onSelectMac("")}>{tr("查看全部设备")}</button>
              </span>
            </div>
          )}
          {stream}
        </div>
      </div>
    </div>
  );
}
