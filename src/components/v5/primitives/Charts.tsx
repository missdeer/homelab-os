import { tr } from "../../../i18n/index.ts";
import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { IspCarrierLogo } from "../../IspCarrierLogo";
import { WIFI_EXCELLENT_DBM, WIFI_FAIR_DBM, WIFI_GOOD_DBM } from "../../../lib/signalTone";

/** Official 5-Vendor Borderless Latency Probe Brand Logos (AliDNS / Apple / Cloudflare / Google / GitHub) */
export function ProbeVendorLogo({ id, size = 16 }: { id: string; size?: number }) {
  switch (id) {
    case "cn":
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="#FF6A00" aria-hidden="true">
          <path d="M3.996 4.517h5.291L8.01 6.324 4.153 7.506a1.668 1.668 0 0 0-1.165 1.601v5.786a1.668 1.668 0 0 0 1.165 1.6l3.857 1.183 1.277 1.807H3.996A3.996 3.996 0 0 1 0 15.487V8.513a3.996 3.996 0 0 1 3.996-3.996m16.008 0h-5.291l1.277 1.807 3.857 1.182c.715.227 1.17.889 1.165 1.601v5.786a1.668 1.668 0 0 1-1.165 1.6l-3.857 1.183-1.277 1.807h5.291A3.996 3.996 0 0 0 24 15.487V8.513a3.996 3.996 0 0 0-3.996-3.996m-4.007 8.345H8.002v-1.804h7.995Z" />
        </svg>
      );
    case "apple":
      return (
        <svg viewBox="0 0 24 24" width={size - 0.5} height={size - 0.5} fill="currentColor" className="text-[var(--u5-ink)]" aria-hidden="true">
          <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.96 6.32c.68-.83 1.14-1.98 1.01-3.12-.98.04-2.17.65-2.87 1.48-.63.73-1.18 1.9-1.03 3.02 1.09.08 2.21-.55 2.89-1.38z" />
        </svg>
      );
    case "cloudflare":
      return (
        <svg viewBox="0 0 24 24" width={size + 1.5} height={size + 1.5} fill="#F38020" aria-hidden="true">
          <path d="M16.5088 16.8447c.1475-.5068.0908-.9707-.1553-1.3154-.2246-.3164-.6045-.499-1.0615-.5205l-8.6592-.1123a.1559.1559 0 0 1-.1333-.0713c-.0283-.042-.0351-.0986-.021-.1553.0278-.084.1123-.1484.2036-.1562l8.7359-.1123c1.0351-.0489 2.1601-.8868 2.5537-1.9136l.499-1.3013c.0215-.0561.0293-.1128.0147-.168-.5625-2.5463-2.835-4.4453-5.5499-4.4453-2.5039 0-4.6284 1.6177-5.3876 3.8614-.4927-.3658-1.1187-.5625-1.794-.499-1.2026.119-2.1665 1.083-2.2861 2.2856-.0283.31-.0069.6128.0635.894C1.5683 13.171 0 14.7754 0 16.752c0 .1748.0142.3515.0352.5273.0141.083.0844.1475.1689.1475h15.9814c.0909 0 .1758-.0645.2032-.1553l.12-.4268zm2.7568-5.5634c-.0771 0-.1611 0-.2383.0112-.0566 0-.1054.0415-.127.0976l-.3378 1.1744c-.1475.5068-.0918.9707.1543 1.3164.2256.3164.6055.498 1.0625.5195l1.8437.1133c.0557 0 .1055.0263.1329.0703.0283.043.0351.1074.0214.1562-.0283.084-.1132.1485-.204.1553l-1.921.1123c-1.041.0488-2.1582.8867-2.5527 1.914l-.1406.3585c-.0283.0713.0215.1416.0986.1416h6.5977c.0771 0 .1474-.0489.169-.126.1122-.4082.1757-.837.1757-1.2803 0-2.6025-2.125-4.727-4.7344-4.727" />
        </svg>
      );
    case "google":
      return (
        <svg viewBox="0 0 24 24" width={size - 0.5} height={size - 0.5} aria-hidden="true">
          <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
          <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
          <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
          <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" width={size - 0.5} height={size - 0.5} fill="currentColor" className="text-[var(--u5-ink)]" aria-hidden="true">
          <path d="M12 2C6.48 2 2 6.58 2 12.26c0 4.54 2.87 8.39 6.84 9.75.5.09.68-.22.68-.49 0-.24-.01-.88-.01-1.73-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.89 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.3.1-2.71 0 0 .84-.28 2.75 1.05A9.38 9.38 0 0 1 12 6.84c.85 0 1.71.12 2.51.35 1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.27 10.27 0 0 0 22 12.26C22 6.58 17.52 2 12 2z" />
        </svg>
      );
  }
}

const DEFAULT_VENDOR_PROBES = [
  { id: "cn", label: tr("阿里云"), host: "223.5.5.5" },
  { id: "apple", label: "Apple", host: "17.253.144.10" },
  { id: "cloudflare", label: "Cloudflare", host: "1.1.1.1" },
  { id: "google", label: "Google", host: "8.8.8.8" },
  { id: "github", label: "GitHub", host: "github.com" },
];

/** 5-Column Pure Borderless Vendor Latency Probes */
export function VendorLatencyGrid({
  pings,
}: {
  pings?: Array<{ id: string; label: string; host?: string; latencyMs?: number; lost?: boolean }> | null;
  fallbackDirectMs?: number;
  fallbackProxyMs?: number;
}) {
  const byId = new Map((pings ?? []).map((p) => [p.id, p]));
  return (
    <div className="grid grid-cols-5 gap-1 pt-1.5" aria-label={tr("线路延迟探针")}>
      {DEFAULT_VENDOR_PROBES.map((def) => {
        const hit = byId.get(def.id);
        const ms = typeof hit?.latencyMs === "number" ? hit.latencyMs : undefined;
        const labelText = hit?.lost
          ? tr("超时")
          : typeof ms === "number" && Number.isFinite(ms)
            ? `${ms < 10 ? ms.toFixed(1) : Math.round(ms)}ms`
            : "-";
        const toneCls = hit?.lost
          ? "text-[var(--u5-bad)]"
          : typeof ms !== "number" || !Number.isFinite(ms)
            ? "text-[var(--u5-ink-3)]"
            : ms < 250
              ? "text-[var(--u5-ok)]"
              : ms < 400
                ? "text-[var(--u5-warn)]"
                : "text-[var(--u5-bad)]";
        return (
          <div key={def.id} title={`${hit?.host && hit.host !== def.host ? hit.label : def.label} (${hit?.host || def.host})`} className="flex flex-col items-center justify-center gap-1 py-0.5">
            <div className="flex h-[17px] items-center justify-center">
              {hit?.host && hit.host !== def.host ? <IspCarrierLogo size={16} /> : <ProbeVendorLogo id={def.id} size={16} />}
            </div>
            <span className={`u5-mono text-[length:var(--u5-fs-xs)] font-medium leading-none ${toneCls}`}>{labelText}</span>
          </div>
        );
      })}
    </div>
  );
}

function fmtChartPeak(val: number, unit: string): string {
  if (!Number.isFinite(val) || val < 0) return "—";
  if (val === 0) return `0 ${unit}`;
  if (unit === "Mbps") {
    if (val >= 1000) return `${(val / 1000).toFixed(2)} Gbps`;
    if (val >= 100) return `${val.toFixed(0)} Mbps`;
    if (val >= 1) return `${val.toFixed(1)} Mbps`;
    return `${Math.round(val * 1000)} Kbps`;
  }
  if (val >= 100) return `${val.toFixed(0)} ${unit}`;
  if (val >= 10) return `${val.toFixed(1)} ${unit}`;
  return `${val.toFixed(val < 1 ? 2 : 1)} ${unit}`;
}

export function rateSpanLabel(samples: { at: number }[]) {
  if (samples.length < 2) return "";
  const seconds = Math.round((samples[samples.length - 1].at - samples[0].at) / 1000);
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  return seconds < 60 ? tr("近 {0} 秒", seconds) : tr("近 {0} 分钟", Math.round(seconds / 60));
}

interface DualChartBar {
  x: number;
  down: number;
  up: number;
  measured: boolean;
}

function buildDualChartBars(safeDown: number[], safeUp: number[], measuredW: number, stretch: boolean) {
  const seriesLen = Math.max(safeDown.length, safeUp.length);
  const pitch = stretch && seriesLen > 0 ? measuredW / seriesLen : 3;
  const barW = stretch && seriesLen > 0 ? Math.max(2, Math.min(10, Math.floor(pitch * 0.68))) : 2;
  const slotCount = stretch && seriesLen > 0 ? seriesLen : Math.max(12, Math.floor((measuredW + 1) / pitch));
  const bars: DualChartBar[] = Array.from({ length: slotCount }, (_, i) => {
    const start = seriesLen < slotCount ? i - (slotCount - seriesLen) : Math.floor((i * seriesLen) / slotCount);
    const end = seriesLen < slotCount ? start + 1 : Math.floor(((i + 1) * seriesLen) / slotCount);
    let down = -1;
    let up = -1;
    for (let k = Math.max(0, start); k < end; k++) {
      down = Math.max(down, safeDown[k] ?? -1);
      up = Math.max(up, safeUp[k] ?? -1);
    }
    return { x: stretch ? Math.round((i + 0.5) * pitch * 10) / 10 : i * pitch + 1, down, up, measured: down >= 0 || up >= 0 };
  });
  return { pitch, barW, slotCount, bars };
}

// Omit upSeries for scalar sensors. An empty rate series is still directional.
export function DualAreaChart({
  downSeries,
  upSeries,
  xLabels = [],
  yMax: forcedYMax,
  unit = "Mbps",
  height = 200,
  stretch = false,
  timeLabels,
}: {
  downSeries: number[];
  upSeries?: number[];
  xLabels?: string[];
  yMax?: number;
  unit?: string;
  height?: number;
  stretch?: boolean;
  /** One time per sample, shown beside the rates of the bar under the pointer */
  timeLabels?: string[];
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [measuredW, setMeasuredW] = useState(720);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const sync = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 40) setMeasuredW(w);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const svgH = Math.max(56, height - 20);
  const hasUp = upSeries !== undefined;

  const { peakDown, peakUp, pitch, barW, slotCount, bars, midY, downPath, upPath } =
    useMemo(() => {
      const sanitize = (arr: number[]) => arr.map((v) => (Number.isFinite(v) && v >= 0 ? v : -1));
      const safeDown = sanitize(downSeries);
      const safeUp = sanitize(upSeries ?? []);
      let maxDown = -1;
      for (let i = 0; i < safeDown.length; i++) if (safeDown[i] > maxDown) maxDown = safeDown[i];
      let maxUp = -1;
      for (let i = 0; i < safeUp.length; i++) if (safeUp[i] > maxUp) maxUp = safeUp[i];
      const maxAll = Math.max(0.01, forcedYMax ?? Math.max(maxDown, maxUp));

      const built = buildDualChartBars(safeDown, safeUp, measuredW, stretch);
      const center = Math.round(svgH / 2);
      const halfH = Math.max(8, center - 6);
      const fullH = Math.max(12, svgH - 8);
      const hasUpSeries = upSeries !== undefined;
      const barH = (val: number, maxH: number) =>
        val <= 0 ? 0 : Math.max(2, Math.sqrt(Math.min(1, val / maxAll)) * maxH);

      const dPath = built.bars
        .map((b) => {
          if (!b.measured) return "";
          const h = barH(b.down, hasUpSeries ? halfH : fullH);
          return h > 0
            ? hasUpSeries
              ? `M${b.x} ${center + 2}v${h.toFixed(1)}`
              : `M${b.x} ${svgH - 2}v${(-h).toFixed(1)}`
            : "";
        })
        .join("");

      const uPath = hasUpSeries
        ? built.bars
            .map((b) => {
              if (!b.measured) return "";
              const h = barH(b.up, halfH);
              return h > 0 ? `M${b.x} ${center - 2}v${(-h).toFixed(1)}` : "";
            })
            .join("")
        : "";

      return {
        peakDown: maxDown,
        peakUp: maxUp,
        pitch: built.pitch,
        barW: built.barW,
        slotCount: built.slotCount,
        bars: built.bars,
        midY: center,
        downPath: dPath,
        upPath: uPath,
      };
    }, [downSeries, upSeries, measuredW, svgH, stretch, forcedYMax]);

  const activeBar = hoverIdx !== null && bars[hoverIdx]?.measured ? bars[hoverIdx] : null;
  const activeTime =
    activeBar && hoverIdx !== null && timeLabels?.length
      ? timeLabels[Math.min(timeLabels.length - 1, Math.floor(((hoverIdx + 0.5) / slotCount) * timeLabels.length))]
      : undefined;

  const handlePointer = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    setHoverIdx(Math.max(0, Math.min(slotCount - 1, Math.floor((ratio * measuredW) / pitch))));
  };

  const peakSummary = hasUp
    ? tr("峰值 ↑ {0} / ↓ {1}", fmtChartPeak(peakUp, unit), fmtChartPeak(peakDown, unit))
    : peakDown > 0.001
      ? tr("峰值 {0}", fmtChartPeak(peakDown, unit))
      : "";

  return (
    <div className="relative flex w-full select-none flex-col">
      <div ref={wrapRef} className="relative w-full" style={{ height: svgH }}>
        {hasUp && peakDown < 0 && peakUp < 0 && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
            <span className="bg-[var(--u5-canvas)] px-2">{tr("暂无采样")}</span>
          </span>
        )}
        <svg
          role={hasUp ? "img" : undefined}
          aria-label={hasUp ? tr("网速，上方上传，下方下载，{0}", peakSummary) : undefined}
          viewBox={`0 0 ${measuredW} ${svgH}`}
          width="100%"
          height={svgH}
          preserveAspectRatio="none"
          fill="none"
          className="block w-full cursor-crosshair touch-pan-y"
          onPointerMove={handlePointer}
          onPointerDown={handlePointer}
          onPointerLeave={() => setHoverIdx(null)}
          onPointerCancel={() => setHoverIdx(null)}
          onPointerUp={(e) => {
            if (e.pointerType !== "mouse") setHoverIdx(null);
          }}
        >
          {hasUp ? (
            <>
              <line x1={0} y1={Math.round(midY * 0.5)} x2={measuredW} y2={Math.round(midY * 0.5)} stroke="var(--u5-hairline)" strokeWidth={1} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
              <line x1={0} y1={midY} x2={measuredW} y2={midY} stroke="var(--u5-border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              <line x1={0} y1={Math.round(svgH - midY * 0.5)} x2={measuredW} y2={Math.round(svgH - midY * 0.5)} stroke="var(--u5-hairline)" strokeWidth={1} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
            </>
          ) : (
            <>
              <line x1={0} y1={Math.round(svgH * 0.5)} x2={measuredW} y2={Math.round(svgH * 0.5)} stroke="var(--u5-hairline)" strokeWidth={1} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
              <line x1={0} y1={svgH - 1} x2={measuredW} y2={svgH - 1} stroke="var(--u5-border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            </>
          )}
          {downPath && <path d={downPath} stroke={hasUp ? "var(--rate-down)" : "var(--u5-ok)"} strokeWidth={barW} strokeLinecap="butt" shapeRendering="crispEdges" vectorEffect="non-scaling-stroke" />}
          {upPath && <path d={upPath} stroke="var(--rate-up)" strokeWidth={barW} strokeLinecap="butt" shapeRendering="crispEdges" vectorEffect="non-scaling-stroke" />}
          {activeBar && (
            <line x1={activeBar.x} y1={2} x2={activeBar.x} y2={svgH - 2} stroke="var(--u5-ink-3)" strokeWidth={1} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
          )}
        </svg>

        {activeBar ? (
          <div className={`u5-mono pointer-events-none absolute top-1.5 z-10 inline-flex items-center gap-2.5 rounded-[var(--u5-r-sm)] border border-[var(--u5-border)] bg-[var(--u5-surface)]/95 px-2.5 py-1 text-[length:var(--u5-fs-xs)] shadow-sm backdrop-blur-xs ${activeBar.x > measuredW * 0.62 ? "left-1.5" : "right-1.5"}`}>
            {activeTime && <span className="text-[var(--u5-ink-2)]">{activeTime}</span>}
            {hasUp && <span className="font-medium text-[var(--rate-up)]">↑ {fmtChartPeak(activeBar.up, unit)}</span>}
            <span className={hasUp ? "font-medium text-[var(--rate-down)]" : "font-medium text-[var(--u5-ok)]"}>
              {hasUp && "↓ "}{fmtChartPeak(activeBar.down, unit)}
            </span>
          </div>
        ) : null}
      </div>

      {(xLabels.length > 0 || peakSummary) && (
        <div className="u5-mono mt-1 flex items-center justify-between gap-1 text-[length:var(--u5-fs-xs)] leading-none text-[var(--u5-ink-3)]">
          {xLabels.length > 0 ? (
            xLabels.map((lbl, i) => (
              <span key={i} className={i === xLabels.length - 1 && peakSummary ? "relative inline-flex items-center gap-4" : undefined}>
                {i === xLabels.length - 1 && peakSummary && measuredW > 460 && (
                  <span className={`hidden whitespace-nowrap sm:inline ${measuredW > (xLabels.length - 1) * 235 ? "absolute right-full mr-4" : ""}`}>
                    {peakSummary}
                  </span>
                )}
                <span>{lbl}</span>
              </span>
            ))
          ) : (
            <span className="ml-auto">{peakSummary}</span>
          )}
        </div>
      )}
    </div>
  );
}

/** Tiny 2px Crisp Vertical Bar Mini Sparkline */
export function InlineSparkline({
  values,
  upValues,
  color = "var(--rate-down)",
  upColor = "var(--rate-up)",
  width = 80,
  height = 20,
}: {
  values: number[];
  upValues?: number[];
  color?: string;
  upColor?: string;
  width?: number;
  height?: number;
}) {
  const safe = values.length >= 1 ? values.map((v) => (Number.isFinite(v) && v >= 0 ? v : 0)) : [];
  const hasUp = upValues !== undefined;
  const safeUp = hasUp ? upValues.map((v) => (Number.isFinite(v) && v >= 0 ? v : 0)) : [];
  const max = Math.max(0.01, ...safe, ...safeUp);
  const pitch = 3;
  const slots = Math.max(6, Math.floor((width + 1) / pitch));
  const seriesLen = Math.max(safe.length, safeUp.length);

  const pickVal = (arr: number[], slotIdx: number): number | null => {
    if (arr.length === 0) return null;
    if (arr.length >= slots) {
      const start = Math.floor((slotIdx / slots) * arr.length);
      const end = Math.max(start + 1, Math.floor(((slotIdx + 1) / slots) * arr.length));
      let best = 0;
      for (let k = start; k < Math.min(arr.length, end); k++) if (arr[k] > best) best = arr[k];
      return best;
    }
    const idx = slotIdx - (slots - seriesLen);
    return idx < 0 || idx >= arr.length ? null : arr[idx];
  };

  const mid = Math.round(height / 2);
  const downD = Array.from({ length: slots }, (_, i) => {
    const v = pickVal(safe, i);
    if (v === null) return "";
    const x = i * pitch + 1;
    if (hasUp) {
      const h = v > 0.0005 ? Math.max(2, Math.sqrt(v / max) * (mid - 2)) : 0;
      return h > 0 ? `M${x} ${mid + 1}v${h.toFixed(1)}` : "";
    }
    const h = v > 0.0005 ? Math.max(2, Math.sqrt(v / max) * (height - 4)) : 1;
    return `M${x} ${height - 1}v${(-h).toFixed(1)}`;
  }).join("");

  const upD = hasUp
    ? Array.from({ length: slots }, (_, i) => {
        const v = pickVal(safeUp, i);
        if (v === null) return "";
        const h = v > 0.0005 ? Math.max(2, Math.sqrt(v / max) * (mid - 2)) : 0;
        return h > 0 ? `M${i * pitch + 1} ${mid - 1}v${(-h).toFixed(1)}` : "";
      }).join("")
    : "";

  const peakDown = safe.length > 0 ? Math.max(...safe) : 0;
  const peakUp = safeUp.length > 0 ? Math.max(...safeUp) : 0;

  return (
    <svg role={hasUp ? "img" : undefined} aria-label={hasUp ? tr("网速，上方上传，下方下载") : undefined} width={width} height={height} viewBox={`0 0 ${width} ${height}`} fill="none" className="shrink-0">
      <line x1={0} y1={hasUp ? mid : height - 0.5} x2={width} y2={hasUp ? mid : height - 0.5} stroke="var(--u5-hairline)" strokeWidth={1} />
      {downD && <path d={downD} stroke={color} strokeWidth={2} strokeLinecap="butt" shapeRendering="crispEdges" opacity={peakDown > 0.0005 ? 0.92 : 0.35} />}
      {upD && <path d={upD} stroke={upColor} strokeWidth={2} strokeLinecap="butt" shapeRendering="crispEdges" opacity={peakUp > 0.0005 ? 0.9 : 0.35} />}
    </svg>
  );
}

/** Alias for InlineSparkline */
export const TrafficSparkline = InlineSparkline;

/** 4-Bar Wi-Fi Signal Indicator (aligned to canonical signalTone.ts thresholds) */
export function SignalBars({ dbm }: { dbm?: number }) {
  if (dbm === undefined || dbm === 0) return null;
  const lvl = dbm >= WIFI_EXCELLENT_DBM ? 4 : dbm >= WIFI_GOOD_DBM ? 3 : dbm >= WIFI_FAIR_DBM ? 2 : 1;
  return (
    <svg width="14" height="12" viewBox="0 0 14 12" fill="none" className="mr-1.5 inline-block shrink-0">
      {[[1, 8, 2, 3], [4.2, 6, 2, 5], [7.4, 3.5, 2, 7.5], [10.6, 1, 2, 10]].map(([x, y, w, h], idx) => (
        <rect key={idx} x={x} y={y} width={w} height={h} rx="0.7" fill={idx < lvl ? "currentColor" : "var(--u5-border)"} />
      ))}
    </svg>
  );
}

const COMPACT_SIGNAL_TICKS = [-90, -80, -70, -60, -50, -40, -30];
const FULL_SIGNAL_TICKS = [-90, -85, -80, -75, -70, -65, -60, -55, -50, -45, -40, -35, -30];

/** Canonical Wi-Fi Signal Coverage Ruler (flat semantic zones, zero gradients) */
export function WifiSignalRuler({
  dots,
  onSelectClient,
  compact = false,
}: {
  dots: Array<{ id: string; name: string; dbm: number; x: number; col: string }>;
  onSelectClient?: (id: string) => void;
  compact?: boolean;
}) {
  const renderedDots = compact ? dots.slice(0, 8) : dots;
  const ticks = compact ? COMPACT_SIGNAL_TICKS : FULL_SIGNAL_TICKS;
  // Slightly stagger overlapping dots within 2.5% X distance so dense clusters stay legible.
  const positionedDots = renderedDots.map((d, idx) => {
    let clusterIndex = 0;
    for (let j = 0; j < idx; j++) {
      if (Math.abs(renderedDots[j].x - d.x) < 2.5) clusterIndex++;
    }
    const offsetY = clusterIndex === 0 ? 0 : clusterIndex % 2 === 1 ? -4 : 4;
    return { ...d, offsetY };
  });
  return (
    <>
      <div className="relative flex h-7 items-center">
        <div className="flex h-[5px] w-full overflow-hidden rounded-full bg-[var(--u5-subtle)]">
          {/* -90..-72 | -72..-65 | -65..-55 | -55..-30 */}
          <span className="h-full w-[30%] bg-[var(--u5-bad)]/75" />
          <span className="h-full w-[11.7%] bg-[var(--u5-warn)]/75" />
          <span className="h-full w-[16.7%] bg-[var(--u5-blue)]/80" />
          <span className="h-full flex-1 bg-[var(--u5-ok)]/80" />
        </div>
        {positionedDots.map((d) =>
          onSelectClient ? (
            <button key={d.id} type="button" onClick={() => onSelectClient(d.id)} title={`${d.name}: ${d.dbm} dBm`} className="absolute top-1/2 h-[14px] w-[14px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--u5-surface)]" style={{ left: `${d.x}%`, marginTop: `${d.offsetY}px`, border: `2.2px solid ${d.col}` }} />
          ) : (
            <span key={d.id} className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--u5-surface)]" style={{ left: `${d.x}%`, marginTop: `${d.offsetY}px`, border: `2.5px solid ${d.col}` }} />
          ),
        )}
      </div>
      <div className="u5-mono flex justify-between text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
        {ticks.map((tick) => <span key={tick}>{tick}</span>)}
      </div>
    </>
  );
}
