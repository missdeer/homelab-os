import { tr } from "../../i18n/index.ts";
import React from "react";
import { IconChevronRight as ChevronRight, IconPencil as Pencil } from "../../components/v5/KubaiIcons";
import type { ApRadioNode, ClientDevice, NetworkSnapshot } from "../../types/network";
import type {
  LiveClientAuditDomain,
  LiveClientAuditEvent,
  LiveClientThroughputResponse,
} from "../../engine/liveAdapter";
import { classifyAppCategory } from "../../engine/appCategory";
import { ClientPathStrip } from "../../components/v5/ClientPathStrip";
import { ConnectionLogList } from "../../components/v5/ConnectionLogList";
import { ToggleSwitch } from "../../components/ui/Primitives";
import { DevicePauseControls } from "../../components/control/DevicePauseControls";
import { ConnectivityDiagnoser } from "../../components/control/ConnectivityDiagnoser";
import { ClientDetailLogsPanel, type ClientModalTab } from "../../components/v5/ClientDetailLogsPanel";
import { DualAreaChart, InsetKeyValueRow, fmtCompactRate, fmtGb } from "../../components/v5/UniFiPrimitives";
import { fmtBytes } from "../../lib/format";
import { wifiSignalTextClass } from "../../lib/signalTone";
import { ClientDetailMobileShell } from "./ClientDetailMobileShell";
import { ClientDetailDesktopShell } from "./ClientDetailDesktopShell";
import { CameraPanel } from "./CameraView";
import { formatBandLabel, formatPolicyLabel } from "./useClientsHistory";
import type { AuditWindow } from "./useClientLogs";

interface ClientDetailViewProps {
  client: ClientDevice;
  snap: NetworkSnapshot;
  compact: boolean;
  editingAlias: boolean;
  aliasFormSlot: React.ReactNode;
  detailPolicySlot: React.ReactNode;
  modalTab: ClientModalTab;
  tpWindow: AuditWindow;
  seriesWindow?: AuditWindow;
  auditWindow?: AuditWindow;
  activeSeries: LiveClientThroughputResponse | null;
  winDownGb?: number;
  winUpGb?: number;
  recentLogs: LiveClientAuditEvent[];
  recentDomains: LiveClientAuditDomain[];
  onStartEditAlias: () => void;
  onCloseClient: () => void;
  onToggleFixedIp: (id: string) => void;
  onOpenPolicy?: (mac: string) => void;
  onOpenFlows?: (query?: string) => void;
  onOpenTimeline?: () => void;
  onModalTabChange: (tab: ClientModalTab) => void;
  onWindowChange: (win: AuditWindow) => void;
}

function ClientAppsAndLogsSection({
  tpWindow,
  refreshing,
  recentDomains,
  recentLogs,
  apNodes,
  onModalTabChange,
}: {
  tpWindow: AuditWindow;
  refreshing: boolean;
  recentDomains: LiveClientAuditDomain[];
  recentLogs: LiveClientAuditEvent[];
  apNodes?: ApRadioNode[];
  onModalTabChange: (tab: ClientModalTab) => void;
}) {
  const appMap = new Map<string, { id: string; label: string; bytes: number }>();
  let totalAppBytes = 0;
  for (const d of recentDomains) {
    const bytes = (d.d || 0) + (d.u || 0);
    if (bytes <= 0) continue;
    const cat = classifyAppCategory(d.h);
    const cur = appMap.get(cat.id);
    if (cur) cur.bytes += bytes;
    else appMap.set(cat.id, { id: cat.id, label: cat.label, bytes });
    totalAppBytes += bytes;
  }
  const topApps = Array.from(appMap.values())
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 5);
  const visibleLogs = recentLogs.slice(0, 6);
  if (topApps.length === 0 && visibleLogs.length === 0) return null;

  const appsFullWidth = visibleLogs.length === 0;
  const appBarColors = [
    "var(--u5-blue)",
    "color-mix(in srgb, var(--u5-blue) 62%, var(--u5-ok))",
    "var(--u5-ok)",
    "var(--u5-warn)",
    "var(--u5-ink-3)",
  ];

  return (
    <div aria-busy={refreshing} className="u5-swap grid grid-cols-1 gap-3 lg:grid-cols-12 lg:gap-4">
      {topApps.length > 0 && (
        <section
          className={`u5-m-card flex flex-col p-4 md:border md:border-[var(--u5-hairline)] md:shadow-none ${
            appsFullWidth ? "lg:col-span-12" : "lg:col-span-5"
          }`}
        >
          <div className="mb-3 flex items-center justify-between text-[length:var(--u5-fs-md)]">
            <span className="font-semibold text-[var(--u5-ink)]">{tr("近 {0} 应用流量", tpWindow)}</span>
            <button
              type="button"
              onClick={() => onModalTabChange("timeline")}
              className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:underline"
            >
              {tr("查看全部 →")}
            </button>
          </div>
          {appsFullWidth ? (
            topApps.length === 1 ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
                <div className="flex items-center justify-between gap-3 text-[length:var(--u5-fs-base)] sm:shrink-0">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: appBarColors[0] }} />
                    <span className="font-medium text-[var(--u5-ink)]">{topApps[0].label}</span>
                  </span>
                  <span className="u5-mono shrink-0 whitespace-nowrap text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] sm:hidden">
                    {fmtBytes(topApps[0].bytes)} <span className="text-[var(--u5-ink-3)]">(100.0%)</span>
                  </span>
                </div>
                <div className="h-1.5 w-full shrink-0 overflow-hidden rounded-full bg-[var(--u5-subtle)] sm:w-auto sm:min-w-0 sm:flex-1">
                  <div
                    className="h-full rounded-full"
                    style={{ width: "100%", backgroundColor: appBarColors[0], opacity: 0.72 }}
                  />
                </div>
                <span className="u5-mono hidden shrink-0 whitespace-nowrap text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)] sm:inline">
                  {fmtBytes(topApps[0].bytes)} <span className="text-[var(--u5-ink-3)]">(100.0%)</span>
                </span>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--u5-subtle)]">
                  {topApps.map((app, idx) => {
                    const share = totalAppBytes > 0 ? (app.bytes / totalAppBytes) * 100 : 0;
                    return (
                      <div
                        key={app.id}
                        style={{
                          width: `${Math.max(share, 1.5)}%`,
                          backgroundColor: appBarColors[idx % appBarColors.length],
                        }}
                      />
                    );
                  })}
                </div>
                <div
                  className={`grid grid-cols-1 gap-x-8 gap-y-2.5 ${
                    topApps.length >= 3 ? "md:grid-cols-2 lg:grid-cols-3" : "md:grid-cols-2"
                  }`}
                >
                  {topApps.map((app, idx) => {
                    const share = totalAppBytes > 0 ? (app.bytes / totalAppBytes) * 100 : 0;
                    return (
                      <div key={app.id} className="flex items-center justify-between gap-3 text-[length:var(--u5-fs-base)]">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: appBarColors[idx % appBarColors.length] }}
                          />
                          <span className="truncate font-medium text-[var(--u5-ink)]">{app.label}</span>
                        </span>
                        <span className="u5-mono shrink-0 whitespace-nowrap text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                          {fmtBytes(app.bytes)}{" "}
                          <span className="text-[var(--u5-ink-3)]">({share.toFixed(1)}%)</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )
          ) : (
            <div className="flex flex-col divide-y divide-[var(--u5-hairline)]">
              {topApps.map((app) => {
                const share = totalAppBytes > 0 ? (app.bytes / totalAppBytes) * 100 : 0;
                return (
                  <div
                    key={app.id}
                    className="flex items-center justify-between gap-3 py-3 text-[length:var(--u5-fs-base)] first:pt-0 last:pb-0"
                  >
                    <span className="truncate font-medium text-[var(--u5-ink)]">{app.label}</span>
                    <span className="u5-mono shrink-0 whitespace-nowrap text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                      {fmtBytes(app.bytes)}{" "}
                      <span className="text-[var(--u5-ink-3)]">({share.toFixed(1)}%)</span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {visibleLogs.length > 0 && (
        <section
          className={`u5-m-card flex flex-col p-4 md:border md:border-[var(--u5-hairline)] md:shadow-none ${
            topApps.length > 0 ? "lg:col-span-7" : "lg:col-span-12"
          }`}
        >
          <div className="mb-3 flex items-center justify-between text-[length:var(--u5-fs-md)]">
            <span className="font-semibold text-[var(--u5-ink)]">{tr("连接日志")}</span>
            <button
              type="button"
              onClick={() => onModalTabChange("events")}
              className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:underline"
            >
              {tr("查看全部 →")}
            </button>
          </div>
          <ConnectionLogList items={visibleLogs.map((event) => ({ event }))} apNodes={apNodes} />
        </section>
      )}
    </div>
  );
}

function ClientGovernanceSection({
  client,
  bandLabel,
  policyLabel,
  compact,
  detailPolicySlot,
  onToggleFixedIp,
  onOpenTimeline,
}: {
  client: ClientDevice;
  bandLabel: string;
  policyLabel: string;
  compact: boolean;
  detailPolicySlot: React.ReactNode;
  onToggleFixedIp: (id: string) => void;
  onOpenTimeline: () => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:gap-4">
      <section className="u5-m-card u5-detail-card flex flex-col p-4 md:border md:border-[var(--u5-hairline)] md:shadow-none lg:col-span-7">
        <div className="mb-2 flex h-6 items-center justify-between text-[length:var(--u5-fs-md)]">
          <span className="font-semibold text-[var(--u5-ink)]">{tr("设备管控")}</span>
        </div>

        <div className="flex min-h-[44px] items-center justify-between gap-3 text-[length:var(--u5-fs-base)]">
          <span className="text-[var(--u5-ink)]">{tr("静态 IP 绑定")}</span>
          <div className="flex items-center gap-3">
            {client.ip && <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{client.ip}</span>}
            <ToggleSwitch
              checked={client.fixedIp}
              ariaLabel={tr("静态 IP 绑定")}
              onChange={() => onToggleFixedIp(client.id)}
            />
          </div>
        </div>

        <div className="flex min-h-[44px] items-center justify-between gap-3 border-t border-[var(--u5-hairline)] text-[length:var(--u5-fs-base)]">
          <span className="text-[var(--u5-ink)]">{tr("代理分流策略")}</span>
          <span
            className={`text-[length:var(--u5-fs-sm)] font-medium ${
              client.policy === "rule"
                ? "text-[var(--u5-ink-2)]"
                : client.policy === "direct"
                  ? "text-[var(--u5-ok)]"
                  : "text-[var(--u5-blue)]"
            }`}
          >
            {policyLabel}
          </span>
        </div>

        <div className="border-t border-[var(--u5-hairline)]">
          <DevicePauseControls
            key={client.mac}
            mac={client.mac}
            name={client.alias || client.name}
            wired={client.band === "wired"}
          />
        </div>
        <div className="flex flex-1 flex-col">{detailPolicySlot}</div>
      </section>

      {compact ? (
        <section className="u5-m-card divide-y divide-[var(--u5-hairline)]">
          <InsetKeyValueRow label={tr("IP 地址")} value={client.ip || "—"} copyValue={client.ip || undefined} />
          <InsetKeyValueRow label={tr("MAC 地址")} value={client.mac || "—"} copyValue={client.mac || undefined} />
          {client.nameSource && <InsetKeyValueRow label={tr("名称来源")} value={client.nameSource} />}
          <InsetKeyValueRow label={tr("主机名")} value={client.localDns || client.hostname || "—"} />
          <InsetKeyValueRow label={tr("接入节点")} value={client.uplinkLabel || tr("主路由")} />
          <InsetKeyValueRow label={tr("设备型号")} value={client.model || client.name || "—"} />
          <button
            type="button"
            onClick={onOpenTimeline}
            className="flex min-h-[48px] w-full items-center justify-between px-4 py-2.5 text-[length:var(--u5-fs-md)] font-medium text-[var(--u5-blue)] active:bg-[var(--u5-hover)]"
          >
            <span>{tr("查看 90 天日志")}</span>
            <ChevronRight size={15} />
          </button>
        </section>
      ) : (
        <section className="u5-m-card flex flex-col gap-3 p-4 md:border md:border-[var(--u5-hairline)] md:shadow-none lg:col-span-5">
          <div className="flex min-h-7 flex-wrap items-center justify-between gap-2 text-[length:var(--u5-fs-md)]">
            <span className="font-semibold text-[var(--u5-ink)]">{tr("诊断与终端档案")}</span>
          </div>

          <ConnectivityDiagnoser key={client.mac || client.id} mac={client.mac} embedded />

          <div className="flex flex-1 flex-col border-t border-[var(--u5-hairline)] pt-1 text-[length:var(--u5-fs-base)] lg:text-[length:var(--u5-fs-sm)]">
            <div className="divide-y divide-[var(--u5-hairline)]">
              {[
                [tr("IP 地址"), client.ip || "-"],
                [tr("MAC 地址"), client.mac || "-"],
                ...(client.nameSource ? [[tr("名称来源"), client.nameSource]] : []),
                [tr("主机名"), client.localDns || client.hostname || "-"],
                [tr("接入节点"), client.uplinkLabel || tr("主路由")],
                [
                  tr("频段 / 信号"),
                  client.band === "wired"
                    ? bandLabel
                    : `${client.ssid || bandLabel}${
                        typeof client.signalDbm === "number" && client.signalDbm < 0 ? ` (${client.signalDbm} dBm)` : ""
                      }`,
                ],
                ...(client.experiencePct != null ? [[tr("接入质量"), `${client.experiencePct}%`]] : []),
                [tr("设备型号"), client.model || client.name || "-"],
              ].map(([k, v]) => (
                <div key={k} className="flex min-h-[40px] items-center justify-between gap-3 lg:min-h-[36px]">
                  <span className="shrink-0 text-[var(--u5-ink-2)]">{k}</span>
                  <span
                    className={`u5-mono truncate text-right ${
                      k === tr("接入质量")
                        ? "font-medium text-[var(--u5-ok)]"
                        : k === tr("频段 / 信号") && client.band !== "wired" && typeof client.signalDbm === "number" && client.signalDbm < 0
                          ? `font-medium ${wifiSignalTextClass(client.signalDbm)}`
                          : "text-[var(--u5-ink)]"
                    }`}
                    title={v}
                  >
                    {v}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-auto flex items-center border-t border-[var(--u5-hairline)] pt-2">
              <button
                type="button"
                onClick={onOpenTimeline}
                className="min-h-9 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:underline"
              >
                {tr("查看 90 天日志 →")}
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

export function ClientDetailView({
  client,
  snap,
  compact,
  editingAlias,
  aliasFormSlot,
  detailPolicySlot,
  modalTab,
  tpWindow,
  seriesWindow = tpWindow,
  auditWindow = tpWindow,
  activeSeries,
  winDownGb,
  winUpGb,
  recentLogs,
  recentDomains,
  onStartEditAlias,
  onCloseClient,
  onToggleFixedIp,
  onOpenPolicy,
  onOpenFlows,
  onOpenTimeline,
  onModalTabChange,
  onWindowChange,
}: ClientDetailViewProps) {
  const bandLabel = formatBandLabel(client);
  const policyLabel = formatPolicyLabel(client.policy);

  const nameButton = (
    <button
      type="button"
      onClick={onStartEditAlias}
      className="group inline-flex max-w-full min-w-0 items-center gap-1.5 text-left text-[length:var(--u5-fs-lg)] font-semibold tracking-[-0.015em] text-[var(--u5-ink)] hover:text-[var(--u5-blue)]"
      title={tr("点击修改设备备注名")}
    >
      <span className="truncate">{client.alias || client.name}</span>
      <Pencil size={13} className="shrink-0 text-[var(--u5-ink-3)] opacity-60 group-hover:opacity-100" />
    </button>
  );

  const pts = activeSeries?.points ?? [];
  const hasPersisted = pts.length > 0;
  const downSeries = hasPersisted ? pts.map((p) => p.downMbps) : client.historyRx;
  const upSeries = hasPersisted ? pts.map((p) => p.upMbps) : (client.historyTx ?? []);
  const xLabels: [string, string, string] =
    pts.length >= 3
      ? [pts[0].label, pts[Math.floor(pts.length / 2)].label, pts[pts.length - 1].label]
      : [tr("早期"), tr("近期"), tr("现在")];

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 px-4 pt-2 pb-6 lg:gap-6 lg:px-8 lg:py-6">
      <div className="flex flex-col gap-3">
        {compact ? (
          <ClientDetailMobileShell
            client={client}
            snap={snap}
            bandLabel={bandLabel}
            editingAlias={editingAlias}
            aliasFormSlot={aliasFormSlot}
            nameButton={nameButton}
            modalTab={modalTab}
            tpWindow={tpWindow}
            onStartEditAlias={onStartEditAlias}
            onCloseClient={onCloseClient}
            onToggleFixedIp={onToggleFixedIp}
            onOpenPolicy={onOpenPolicy}
            onOpenFlows={onOpenFlows}
            onOpenTimeline={onOpenTimeline}
            onModalTabChange={onModalTabChange}
            onWindowChange={onWindowChange}
          />
        ) : (
          <ClientDetailDesktopShell
            client={client}
            snap={snap}
            bandLabel={bandLabel}
            editingAlias={editingAlias}
            aliasFormSlot={aliasFormSlot}
            nameButton={nameButton}
            modalTab={modalTab}
            tpWindow={tpWindow}
            onCloseClient={onCloseClient}
            onOpenFlows={onOpenFlows}
            onOpenTimeline={onOpenTimeline}
            onModalTabChange={onModalTabChange}
            onWindowChange={onWindowChange}
          />
        )}
      </div>

      {modalTab !== "overview" ? (
        <div className="flex flex-col gap-3">
          {snap.flowsFreshness === "stale" && (
            <div className="flex items-center gap-2">
              <span className="u5-badge bg-[var(--u5-warn-soft)] text-[var(--u5-warn)]">
                {tr("连接流快照已过期")}
              </span>
            </div>
          )}
          <ClientDetailLogsPanel
            client={client}
            apNodes={snap.apNodes}
            tab={modalTab}
            flows={snap.flows}
            windowKey={tpWindow}
            onWindowChange={onWindowChange}
            onOpenFlows={onOpenFlows}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-3 lg:gap-4">
            <CameraPanel key={client.mac} clients={[client]} />
            <ClientPathStrip client={client} snap={snap} compact={compact} />

            <section
              aria-busy={seriesWindow !== tpWindow}
              className="u5-swap u5-m-card p-4 md:border md:border-[var(--u5-hairline)] md:shadow-none"
            >
              <div className="mb-3 flex flex-col gap-2 text-[length:var(--u5-fs-base)] md:flex-row md:flex-wrap md:items-center md:justify-between">
                <span className="shrink-0 whitespace-nowrap text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">
                  {tr("实时与近期吞吐")}
                </span>
                <span className="u5-mono grid grid-cols-2 gap-2 text-[length:var(--u5-fs-sm)] md:flex md:items-center md:gap-4">
                  <span className="whitespace-nowrap text-[var(--rate-up)]">
                    {tr("上行 {0} ({1})", fmtGb(winUpGb), fmtCompactRate(client.txMbps))}
                  </span>
                  <span className="whitespace-nowrap text-right text-[var(--rate-down)] md:text-left">
                    {tr("下行 {0} ({1})", fmtGb(winDownGb), fmtCompactRate(client.rxMbps))}
                  </span>
                </span>
              </div>
              <DualAreaChart
                downSeries={downSeries}
                upSeries={upSeries}
                xLabels={xLabels}
                height={compact ? 124 : 156}
                stretch={hasPersisted}
                timeLabels={pts.map((p) => p.label)}
              />
            </section>

            <ClientAppsAndLogsSection
              tpWindow={auditWindow}
              refreshing={auditWindow !== tpWindow}
              recentDomains={recentDomains}
              recentLogs={recentLogs}
              apNodes={snap.apNodes}
              onModalTabChange={onModalTabChange}
            />
          </div>

          <ClientGovernanceSection
            client={client}
            bandLabel={bandLabel}
            policyLabel={policyLabel}
            compact={compact}
            detailPolicySlot={detailPolicySlot}
            onToggleFixedIp={onToggleFixedIp}
            onOpenTimeline={() => onModalTabChange("timeline")}
          />
        </div>
      )}
    </div>
  );
}
