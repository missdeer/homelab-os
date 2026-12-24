import { tr } from "../../i18n/index.ts";
import { IconChevronRight as ChevronRight } from "../../components/v5/KubaiIcons";
import type { ClientDevice, NetworkSnapshot } from "../../types/network";
import { HardwareGlyph } from "../../components/HardwareGlyph";
import { CapsuleSeg, WifiSignalRuler, fmtCompactRate } from "../../components/v5/UniFiPrimitives";
import { WIFI_TONES, wifiSignalTextClass } from "../../lib/signalTone";
import { ControllerAPs } from "../hardware/ControllerAPs";

export interface SignalDot {
  id: string;
  name: string;
  dbm: number;
  x: number;
  col: string;
}

export interface OverviewClientsSectionProps {
  snap: NetworkSnapshot;
  onlineClients: ClientDevice[];
  wifiClients: ClientDevice[];
  activeTiles: ClientDevice[];
  topRateClients: ClientDevice[];
  wifiBand: "2.4G" | "5G";
  onWifiBandChange: (band: "2.4G" | "5G") => void;
  signalDots: SignalDot[];
  measuredWifiCount: number;
  excellentWifiCount: number;
  goodWifiCount: number;
  mediumWifiCount: number;
  criticalWifiCount: number;
  weakWifiCount: number;
  proxySharePct: number;
  clientRate: (c: ClientDevice) => number;
  clientVolume: (c: ClientDevice) => number;
  volumeText: (c: ClientDevice) => string;
  onOpenClients: () => void;
  onOpenClientDetail: (id: string) => void;
  onOpenTopology: () => void;
  onOpenFloorplan: () => void;
  onOpenRadio: () => void;
  onOpenPolicy?: () => void;
  onOpenEvents: () => void;
}

function middleEllipsis(name: string, maxLen: number): string {
  if (name.length <= maxLen) return name;
  const parenIdx = name.lastIndexOf("(");
  if (parenIdx > 2 && name.endsWith(")")) {
    const suffix = name.slice(parenIdx);
    const keepStart = Math.max(3, maxLen - suffix.length - 1);
    if (keepStart + suffix.length + 1 <= maxLen + 2) {
      return `${name.slice(0, keepStart).trimEnd()}…${suffix}`;
    }
  }
  const head = Math.ceil((maxLen - 1) * 0.58);
  const tail = Math.max(2, maxLen - 1 - head);
  return `${name.slice(0, head).trimEnd()}…${name.slice(-tail).trimStart()}`;
}

function compactAccessTag(c: ClientDevice): string {
  if (c.band === "wired") return tr("有线");
  if (c.band === "vpn") return "VPN";
  return "Wi-Fi";
}

function OverviewSecurityDnsBlock({
  snap,
  onlineClients,
  onOpenPolicy,
  onOpenEvents,
}: {
  snap: NetworkSnapshot;
  onlineClients: ClientDevice[];
  onOpenPolicy?: () => void;
  onOpenEvents: () => void;
}) {
  const internalZoneCount = onlineClients.filter((c) => c.zone === "internal").length;
  const iotZoneCount = onlineClients.filter((c) => c.zone === "iot").length;
  const vpnZoneCount = onlineClients.filter((c) => c.zone === "vpn").length;
  const enabledFwRules = (snap.firewallRules ?? []).filter((r) => r.enabled).length;
  const enabledRuleProviders = (snap.ruleProviders ?? []).filter((r) => r.enabled);
  const totalProviderRules = enabledRuleProviders.reduce((sum, r) => sum + (r.ruleCount || 0), 0);

  const securityMetrics: Array<{ label: string; value: string; tone: string }> = [];
  if (snap.dns.cacheHitPct > 0) {
    securityMetrics.push({
      label: tr("缓存命中"),
      value: `${snap.dns.cacheHitPct.toFixed(0)}%`,
      tone: "text-[var(--u5-ok)]",
    });
  }
  if (snap.adBlock.blockedToday > 0) {
    securityMetrics.push({
      label: tr("广告拦截"),
      value: snap.adBlock.blockedToday.toLocaleString(),
      tone: "text-[var(--u5-blue)]",
    });
  }
  if (internalZoneCount > 0) {
    securityMetrics.push({
      label: tr("内部域"),
      value: tr("{0} 台", internalZoneCount),
      tone: "text-[var(--u5-ink)]",
    });
  }
  if (iotZoneCount > 0) {
    securityMetrics.push({
      label: tr("IoT 隔离域"),
      value: tr("{0} 台", iotZoneCount),
      tone: "text-[var(--u5-blue)]",
    });
  }
  if (enabledFwRules > 0) {
    securityMetrics.push({
      label: tr("防火墙规则"),
      value: tr("{0} 条", enabledFwRules),
      tone: "text-[var(--u5-ok)]",
    });
  } else if (enabledRuleProviders.length > 0) {
    securityMetrics.push({
      label: tr("分流规则集"),
      value: tr("{0} 组", enabledRuleProviders.length),
      tone: "text-[var(--u5-ok)]",
    });
  } else if (typeof snap.router.conntrackCount === "number" && snap.router.conntrackCount > 0) {
    securityMetrics.push({
      label: tr("连接追踪"),
      value: snap.router.conntrackCount.toLocaleString(),
      tone: "text-[var(--u5-ink)]",
    });
  } else if (vpnZoneCount > 0) {
    securityMetrics.push({
      label: tr("VPN 域"),
      value: tr("{0} 台", vpnZoneCount),
      tone: "text-[var(--u5-ok)]",
    });
  } else {
    securityMetrics.push({
      label: tr("透明流栈"),
      value: snap.mihomo.tunStack || "tproxy / fw4",
      tone: snap.mihomo.online ? "text-[var(--u5-ok)]" : "text-[var(--u5-ink-2)]",
    });
  }
  const visibleSecurityMetrics = securityMetrics.slice(0, 3);
  const securityGridCols =
    visibleSecurityMetrics.length >= 3
      ? "grid-cols-3"
      : visibleSecurityMetrics.length === 2
        ? "grid-cols-2"
        : "grid-cols-1";
  const dnsModeCompact = (snap.dns.mode || "Fake-IP + DoH/DoT").replace(/\s*\([^)]*\)/g, "");
  const dnsSummaryTail =
    totalProviderRules > 0
      ? tr("{0} 条分流规则", totalProviderRules.toLocaleString())
      : snap.mihomo.tunStack || snap.dns.upstreamCn || tr("透明流在线");

  return (
    <div className="flex flex-col justify-between gap-2.5 lg:col-span-6">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <span className="whitespace-nowrap text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">
          {tr("安全域与 DNS 透明流")}
        </span>
        <button
          type="button"
          onClick={onOpenPolicy ?? onOpenEvents}
          className="whitespace-nowrap text-[length:var(--u5-fs-sm)] text-[var(--u5-blue)] hover:underline"
        >
          {tr("策略中心")}
        </button>
      </div>

      <div className={`grid ${securityGridCols} gap-3 pt-0.5`}>
        {visibleSecurityMetrics.map((item) => (
          <div key={item.label} className="min-w-0">
            <div className="truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{item.label}</div>
            <div className={`u5-mono mt-0.5 truncate text-[length:var(--u5-fs-md)] font-semibold leading-tight ${item.tone}`}>
              {item.value}
            </div>
          </div>
        ))}
      </div>

      <div className="u5-mono truncate text-[length:var(--u5-fs-xs)] leading-tight text-[var(--u5-ink-3)]">
        {dnsModeCompact} / {dnsSummaryTail}
      </div>
    </div>
  );
}

export function OverviewClientsSection({
  snap,
  onlineClients,
  wifiClients,
  activeTiles,
  topRateClients,
  wifiBand,
  onWifiBandChange,
  signalDots,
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
  onOpenRadio,
  onOpenPolicy,
  onOpenEvents,
}: OverviewClientsSectionProps) {
  if (snap.router.remoteGateway) {
    return <>
      {snap.router.acState && <ControllerAPs snap={snap} onOpen={onOpenRadio} />}
      <MobileActiveClientsSection activeTiles={onlineClients} onlineCount={onlineClients.length}
        clientVolume={clientVolume} volumeText={volumeText} onOpenClients={onOpenClients} onOpenClientDetail={onOpenClientDetail} />
    </>;
  }
  const primaryAp = snap.apNodes.find((a) => !/无线|wireless|mesh/i.test(a.backhaul)) ?? snap.apNodes[0];
  const meshAps = snap.apNodes.filter((a) => a.id !== primaryAp?.id);
  const wifiSegments = [
    { label: tr("极佳"), count: excellentWifiCount, tone: WIFI_TONES.excellent },
    { label: tr("良好"), count: goodWifiCount, tone: WIFI_TONES.good },
    { label: tr("偏弱"), count: mediumWifiCount, tone: WIFI_TONES.fair },
    { label: tr("临界"), count: criticalWifiCount, tone: WIFI_TONES.poor },
  ];
  const bandStatusCls =
    criticalWifiCount > 0
      ? "text-[var(--u5-bad)]"
      : weakWifiCount > 0
        ? "text-[var(--u5-warn)]"
        : "text-[var(--u5-ok)]";
  const bandStatusText =
    measuredWifiCount === 0
      ? tr("{0} 暂无采样", wifiBand)
      : weakWifiCount > 0
        ? tr("{0} {1} 台弱信号", wifiBand, weakWifiCount)
        : tr("{0} 覆盖良好", wifiBand);

  const activeNameCounts = new Map<string, number>();
  for (const c of activeTiles) {
    const key = (c.alias || c.name).trim();
    activeNameCounts.set(key, (activeNameCounts.get(key) ?? 0) + 1);
  }
  const topRateNameCounts = new Map<string, number>();
  for (const c of topRateClients) {
    const key = (c.alias || c.name).trim();
    topRateNameCounts.set(key, (topRateNameCounts.get(key) ?? 0) + 1);
  }

  const apRowCount = snap.apNodes.length + meshAps.length;
  const apColSpanCls =
    apRowCount === 1
      ? "lg:col-span-12"
      : apRowCount === 2
        ? "lg:col-span-6"
        : apRowCount === 4
          ? "lg:col-span-3"
          : "lg:col-span-4";

  return (
    <>
      {activeTiles.length > 0 && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-ink-3)]">
              {tr("24h 活跃终端")}
            </span>
          </div>
          <div className="u5-active-strip">
            {activeTiles.map((c) => {
              const baseName = (c.alias || c.name).trim();
              const isDup = (activeNameCounts.get(baseName) ?? 0) > 1;
              const accessTag = compactAccessTag(c);
              const displayName = middleEllipsis(baseName, 14);
              const metricLabel = clientVolume(c) > 0 ? volumeText(c) : fmtCompactRate(clientRate(c));
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onOpenClientDetail(c.id)}
                  className="group flex min-w-0 flex-col items-center gap-1 text-center"
                  title={`${baseName} (${accessTag} / ${c.ip})`}
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)] p-1.5 transition-transform group-hover:scale-105">
                    <HardwareGlyph kind={c.kind} size="sm" />
                  </div>
                  <span className="max-w-full truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink)]">
                    {displayName}
                  </span>
                  <span className="u5-mono flex max-w-full items-center justify-center gap-1 text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                    {isDup && (
                      <span className="shrink-0 rounded-[var(--u5-r-xs)] bg-[var(--u5-subtle)] px-1 text-[var(--u5-ink-2)]">
                        {accessTag}
                      </span>
                    )}
                    <span className="truncate">{metricLabel}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <section className="flex flex-col gap-5">
        <div className="grid grid-cols-1 items-stretch gap-x-6 gap-y-5 border-t border-[var(--u5-hairline)] pt-4 lg:grid-cols-12">
          <div className="flex flex-col justify-between gap-2.5 lg:col-span-6">
            <div className="flex min-h-7 items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{tr("无线体验")}</span>
                <CapsuleSeg
                  ariaLabel={tr("无线体验频段切换")}
                  value={wifiBand}
                  onChange={onWifiBandChange}
                  options={[
                    { id: "5G", label: "5G" },
                    { id: "2.4G", label: "2.4G" },
                  ]}
                />
              </div>
              <button type="button" onClick={onOpenRadio} className="text-[length:var(--u5-fs-sm)] text-[var(--u5-blue)] hover:underline">
                {tr("查看射频")}
              </button>
            </div>

            <div className="flex flex-col gap-1.5 pt-0.5">
              <div className="u5-mono flex items-center justify-between text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                {wifiSegments.map(({label, count, tone}) => (
                  <span key={label} className={tone.text}>{label} <strong className="font-semibold">{measuredWifiCount ? count : "—"}</strong></span>
                ))}
              </div>
              {measuredWifiCount > 0 ? (
                <div className="flex h-3 w-full gap-1">
                  {wifiSegments.filter(seg => seg.count > 0).map((seg) => (
                    <div
                      key={seg.label}
                      className={`h-full rounded-[var(--u5-r-xs)] ${seg.tone.dot}`}
                      style={{ flexGrow: seg.count }}
                    />
                  ))}
                </div>
              ) : (
                <div className="h-3 w-full rounded-[var(--u5-r-xs)] bg-[var(--u5-subtle)]" />
              )}
            </div>

            <div className="u5-mono flex items-center justify-between gap-2 text-[length:var(--u5-fs-xs)] leading-tight text-[var(--u5-ink-3)]">
              <span>{tr("{0} 已采样 {1} / 共 {2} 台无线", wifiBand, measuredWifiCount, wifiClients.length)}</span>
              <span className={bandStatusCls}>
                {measuredWifiCount === 0
                  ? tr("暂无信号样本")
                  : weakWifiCount > 0
                    ? tr("{0} 台弱信号 (<-65 dBm)", weakWifiCount)
                    : tr("本频段覆盖良好")}
              </span>
            </div>
          </div>

          <OverviewSecurityDnsBlock
            snap={snap}
            onlineClients={onlineClients}
            onOpenPolicy={onOpenPolicy}
            onOpenEvents={onOpenEvents}
          />

          {snap.apNodes.map((ap) => {
            const channelSummary = [ap.channel5g, ap.channel24g].filter(Boolean).join(" / ");
            return (
              <button
                key={ap.id}
                type="button"
                onClick={onOpenRadio}
                className={`flex items-center justify-between gap-2.5 py-1 text-left transition-opacity hover:opacity-80 ${apColSpanCls}`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <HardwareGlyph kind={!/无线|wireless|mesh/i.test(ap.backhaul) ? "router-ap" : "mesh-ap"} size="sm" />
                  <div className="min-w-0">
                    <div className="[overflow-wrap:anywhere] text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">{ap.name}</div>
                    <div className="u5-mono [overflow-wrap:anywhere] text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                      {channelSummary || ap.backhaul || ap.location || "—"}
                    </div>
                  </div>
                </div>
                <div className="u5-mono shrink-0 text-right">
                  <div className={`text-[length:var(--u5-fs-sm)] font-medium ${ap.online ? "text-[var(--u5-ok)]" : "text-[var(--u5-ink-3)]"}`}>
                    {ap.online ? tr("在线") : tr("离线")}
                  </div>
                  <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                    {tr("{0} 台", ap.clients5g + ap.clients24g + ap.clientsIot)}
                  </div>
                </div>
              </button>
            );
          })}
          {meshAps.map((ap) => (
            <button
              key={`${ap.id}-backhaul`}
              type="button"
              onClick={onOpenTopology}
              className={`flex items-center justify-between gap-2.5 py-1 text-left transition-opacity hover:opacity-80 ${apColSpanCls}`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <HardwareGlyph kind="mesh-ap" size="sm" />
                <div className="min-w-0">
                  <div className="truncate text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)]">
                    {meshAps.length > 1 ? tr("{0} 回程", ap.name) : tr("Mesh 回程")}
                  </div>
                  <div className="u5-mono [overflow-wrap:anywhere] text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
                    {typeof ap.backhaulSignalDbm === "number" ? `${ap.backhaulSignalDbm} dBm` : ap.backhaul || "—"}
                  </div>
                </div>
              </div>
              <div className="u5-mono shrink-0 text-right">
                <div className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ok)]">
                  {typeof ap.backhaulSpeedMbps === "number" && ap.backhaulSpeedMbps > 0
                    ? `${Math.round(ap.backhaulSpeedMbps)} Mbps`
                    : "—"}
                </div>
                <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("查看拓扑")}</div>
              </div>
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[length:var(--u5-fs-sm)]">
            <span className="font-semibold text-[var(--u5-ink)]">
              {tr("无线信号覆盖密度")}{" "}
              <span className={`ml-1.5 font-normal ${bandStatusCls}`}>{bandStatusText}</span>
            </span>
            <button type="button" onClick={onOpenFloorplan} className="text-[length:var(--u5-fs-sm)] text-[var(--u5-blue)] hover:underline">
              {tr("户型图")}
            </button>
          </div>
          <WifiSignalRuler dots={signalDots} onSelectClient={onOpenClientDetail} />
        </div>
      </section>

      <section className="flex flex-col gap-2 border-t border-[var(--u5-hairline)] pt-4">
        <div className="flex items-center justify-between">
          <span className="text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">{tr("实时高流量终端")}</span>
          <button type="button" onClick={onOpenClients} className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:underline">
            {tr("全部 {0} 台终端 >", onlineClients.length)}
          </button>
        </div>
        <table className="u5-table w-full table-fixed">
          <colgroup>
            <col style={{ width: "30%" }} />
            <col style={{ width: "18%" }} />
            <col style={{ width: "20%" }} />
            <col style={{ width: "18%" }} />
            <col style={{ width: "14%" }} />
          </colgroup>
          <thead>
            <tr>
              <th>{tr("设备")}</th>
              <th>{tr("接入与 IP")}</th>
              <th>{tr("频段 / 信号")}</th>
              <th>{tr("实时速率")}</th>
              <th className="text-right">{tr("24h 流量")}</th>
            </tr>
          </thead>
          <tbody>
            {!activeTiles.length && (
              <tr>
                <td colSpan={5}>{tr("暂无活跃终端")}</td>
              </tr>
            )}
            {topRateClients.map((c) => {
              const baseName = (c.alias || c.name).trim();
              const isDup = (topRateNameCounts.get(baseName) ?? 0) > 1;
              return (
                <tr key={c.id} onClick={() => onOpenClientDetail(c.id)} className="cursor-pointer">
                  <td className="py-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <HardwareGlyph kind={c.kind} size="xs" />
                      <span className="truncate font-medium text-[var(--u5-ink)]">{baseName}</span>
                      {isDup && (
                        <span className="u5-badge bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">
                          {compactAccessTag(c)}
                        </span>
                      )}
                    </div>
                  </td>
                <td className="u5-mono py-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">{c.ip}</td>
                <td className="u5-mono py-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                  {c.band === "wired" ? (
                    tr("有线直连")
                  ) : (
                    <>
                      <span>{c.band === "5g" ? "5 GHz" : "2.4 GHz"}</span>
                      {typeof c.signalDbm === "number" && c.signalDbm < 0 && (
                        <span className={`ml-1.5 font-medium ${wifiSignalTextClass(c.signalDbm)}`}>
                          {c.signalDbm} dBm
                        </span>
                      )}
                    </>
                  )}
                </td>
                <td className="u5-mono py-2 text-[length:var(--u5-fs-sm)]">
                  <span className="text-[var(--rate-up)]">↑ {fmtCompactRate(c.txMbps)}</span>{" "}
                  <span className="ml-1 text-[var(--rate-down)]">↓ {fmtCompactRate(c.rxMbps)}</span>
                </td>
                <td className="u5-mono py-2 text-right font-semibold text-[var(--u5-ink)]">
                  {volumeText(c)}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}

export function MobileActiveClientsSection({
  activeTiles,
  onlineCount,
  clientVolume,
  volumeText,
  onOpenClients,
  onOpenClientDetail,
}: {
  activeTiles: ClientDevice[];
  onlineCount: number;
  clientVolume: (c: ClientDevice) => number;
  volumeText: (c: ClientDevice) => string;
  onOpenClients: () => void;
  onOpenClientDetail: (id: string) => void;
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between px-1">
        <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tr("活跃终端")}</span>
        <button type="button" onClick={onOpenClients} className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-blue)]">
          {tr("全部 {0}", onlineCount)}
        </button>
      </div>
      <div className="u5-m-card divide-y divide-[var(--u5-hairline)]">
        {!activeTiles.length && <p className="px-4 py-4 text-[length:var(--u5-fs-base)] text-[var(--u5-ink-3)]">{tr("暂无活跃终端")}</p>}
        {activeTiles.slice(0, 5).map((c) => {
          const liveRate =
            typeof c.rxMbps === "number" || typeof c.txMbps === "number"
              ? (typeof c.rxMbps === "number" ? c.rxMbps : 0) + (typeof c.txMbps === "number" ? c.txMbps : 0)
              : undefined;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onOpenClientDetail(c.id)}
              className="flex min-h-[54px] w-full items-center gap-3 px-4 py-2.5 text-left active:bg-[var(--u5-hover)]"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)]">
                <HardwareGlyph kind={c.kind} size="xs" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[length:var(--u5-fs-md)] font-medium text-[var(--u5-ink)]">{c.alias || c.name}</div>
                <div className="u5-mono truncate text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                  {c.band === "wired" ? tr("有线") : c.band === "5g" ? "5 GHz" : c.band === "2.4g" ? "2.4 GHz" : ""}
                  {c.ip ? `  ${c.ip}` : ""}
                </div>
              </div>
              <span className="u5-mono shrink-0 text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink-2)]">
                {clientVolume(c) > 0 ? volumeText(c) : fmtCompactRate(liveRate)}
              </span>
              <ChevronRight size={15} className="shrink-0 text-[var(--u5-ink-3)]" />
            </button>
          );
        })}
      </div>
    </section>
  );
}
