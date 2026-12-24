import { tr } from "../../i18n/index.ts";
import React, { useEffect, useState } from "react";
import {
  IconExternalLink as ExternalLink,
  IconHistory as History,
  IconLock as Lock,
  IconNetwork as Network,
  IconPencil as Pencil,
  IconRadio as Radio,
  IconSliders as Sliders,
  IconWifi as Wifi,
} from "../../components/v5/KubaiIcons";
import type { ClientDevice, NetworkSnapshot } from "../../types/network";
import { HardwareGlyph } from "../../components/HardwareGlyph";
import { ConnectivityDiagnoser } from "../../components/control/ConnectivityDiagnoser";
import type { ClientModalTab } from "../../components/v5/ClientDetailLogsPanel";
import type { AuditWindow } from "./useClientLogs";
import { MobileGlassHeader, OutlineSeg, fmtCompactRate, fmtGb } from "../../components/v5/UniFiPrimitives";
import { isValidNum } from "../../lib/format";
import { wifiSignalTextClass } from "../../lib/signalTone";
import { LatencyTestButton } from "./LatencyTest";
import { CLIENT_WINDOW_OPTIONS } from "./useClientsHistory";

interface ClientDetailMobileShellProps {
  client: ClientDevice;
  snap: NetworkSnapshot;
  bandLabel: string;
  editingAlias: boolean;
  aliasFormSlot: React.ReactNode;
  nameButton: React.ReactNode;
  modalTab: ClientModalTab;
  tpWindow: AuditWindow;
  onStartEditAlias: () => void;
  onCloseClient: () => void;
  onToggleFixedIp: (id: string) => void;
  onOpenPolicy?: (mac: string) => void;
  onOpenFlows?: (query?: string) => void;
  onOpenTimeline?: () => void;
  onModalTabChange: (tab: ClientModalTab) => void;
  onWindowChange: (win: AuditWindow) => void;
}

export function ClientDetailMobileShell({
  client,
  snap,
  bandLabel,
  editingAlias,
  aliasFormSlot,
  nameButton,
  modalTab,
  tpWindow,
  onStartEditAlias,
  onCloseClient,
  onToggleFixedIp,
  onOpenPolicy,
  onOpenFlows,
  onOpenTimeline,
  onModalTabChange,
  onWindowChange,
}: ClientDetailMobileShellProps) {
  const [showMobileDiag, setShowMobileDiag] = useState(false);
  const wired = client.band === "wired";
  const subtitle = client.model || client.hostname;

  useEffect(() => {
    setShowMobileDiag(false);
  }, [client.id]);

  const hasTotal = isValidNum(client.totalRxGb) || isValidNum(client.totalTxGb);
  const totalVal = hasTotal
    ? (isValidNum(client.totalRxGb) ? client.totalRxGb : 0) + (isValidNum(client.totalTxGb) ? client.totalTxGb : 0)
    : undefined;

  return (
    <>
      <div className="flex min-w-0 flex-col gap-3">
        <MobileGlassHeader
          onBack={onCloseClient}
          backLabel={tr("返回终端列表")}
          right={
            onOpenFlows || onOpenTimeline ? (
              <div className="u5-glass-pill">
                {onOpenTimeline && (
                  <button type="button" onClick={onOpenTimeline} aria-label={tr("查看时间线")} title={tr("查看时间线")}>
                    <History size={16.5} strokeWidth={1.9} />
                  </button>
                )}
                {onOpenFlows && (
                  <button type="button" onClick={() => onOpenFlows(client.ip || client.alias || client.name)} aria-label={tr("查看连接流")} title={tr("查看连接流")}>
                    <ExternalLink size={16} strokeWidth={1.9} />
                  </button>
                )}
              </div>
            ) : undefined
          }
        />

        {editingAlias ? (
          <div className="px-1">{aliasFormSlot}</div>
        ) : (
          <div className="flex items-center gap-3 px-1">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[var(--u5-r-panel)] bg-[var(--u5-surface)] shadow-[0_1px_3px_rgba(15,23,42,0.05)] dark:shadow-none">
              <HardwareGlyph kind={client.kind} size="md" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                {nameButton}
                {client.fixedIp && (
                  <span className="u5-badge bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]">
                    {tr("固定 IP")}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-2)]">
                {subtitle && subtitle !== (client.alias || client.name) && <span className="truncate">{subtitle}</span>}
                <span
                  className={`shrink-0 text-[length:var(--u5-fs-sm)] font-medium ${
                    client.online ? "text-[var(--u5-ok)]" : "text-[var(--u5-ink-3)]"
                  }`}
                >
                  {client.online ? tr("在线") : tr("离线")}
                </span>
              </div>
            </div>
          </div>
        )}

        <section className="u5-m-card flex flex-col gap-3 p-4">
          <div className="flex flex-col gap-2 text-[length:var(--u5-fs-base)]">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-[var(--u5-blue)]">
                {wired ? <Network size={14} /> : <Radio size={14} className="shrink-0" />}
                <span className="truncate">{wired ? bandLabel : client.uplinkLabel || "—"}</span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-[var(--u5-blue)]">
                {client.band && !wired && <Wifi size={14} />}
                <span>{wired ? client.uplinkLabel : client.ssid || bandLabel}</span>
              </span>
            </div>

            <div className="u5-mono flex items-center justify-between gap-2 text-[length:var(--u5-fs-sm)]">
              <span className="text-[var(--u5-ink)]">{client.ip || "—"}</span>
              <span className="truncate text-[var(--u5-ink-2)]">{client.mac || "—"}</span>
            </div>

            <div className="u5-mono flex items-center justify-between gap-2 text-[length:var(--u5-fs-sm)]">
              <span className="flex items-center gap-3 font-medium">
                <span className="text-[var(--rate-up)]">↑ {fmtCompactRate(client.txMbps)}</span>
                <span className="text-[var(--rate-down)]">↓ {fmtCompactRate(client.rxMbps)}</span>
              </span>
              <span className="text-[var(--u5-ink-2)]">
                {wired && hasTotal ? tr("累计 {0}", fmtGb(totalVal)) : client.experiencePct != null ? tr("质量 {0}%", client.experiencePct) : null}
              </span>
            </div>

            {!wired && <div className="u5-mono flex items-center justify-between gap-2 text-[length:var(--u5-fs-sm)]">
              <span className="text-[var(--u5-ink-2)]">
                {bandLabel.replace(/^(2\.4|5)G$/, "$1 GHz")}
                {typeof client.linkSpeedMbps === "number" && client.linkSpeedMbps > 0 && ` (${Math.round(client.linkSpeedMbps)} Mbps)`}
              </span>
              {typeof client.signalDbm === "number" && client.signalDbm < 0 ? (
                <span className={`inline-flex items-center gap-1.5 font-semibold ${wifiSignalTextClass(client.signalDbm)}`}>
                  <span>{client.signalDbm} dBm</span>
                  <span className="h-2 w-2 rounded-full bg-current opacity-85" />
                </span>
              ) : (
                <span className="u5-mono text-[var(--u5-ink-2)]">
                  {client.online ? tr("累计 {0}", fmtGb(totalVal)) : tr("已离线")}
                </span>
              )}
            </div>}
          </div>

          <div className="flex gap-2">
            <LatencyTestButton
              key={client.id}
              client={client}
              snap={snap}
              className="flex h-[38px] min-w-0 flex-1 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)] text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-blue)] transition active:bg-[var(--u5-hover)] disabled:opacity-45"
            >
              {tr("测试延迟")}
            </LatencyTestButton>
            <button
              type="button"
              onClick={() => setShowMobileDiag((v) => !v)}
              className="flex h-[38px] min-w-0 flex-1 items-center justify-center rounded-[var(--u5-r-ctrl)] bg-[var(--u5-subtle)] text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-blue)] transition active:bg-[var(--u5-hover)]"
            >
              {showMobileDiag ? tr("收起连通诊断") : tr("连不通诊断")}
            </button>
          </div>

          {showMobileDiag && (
            <div className="pt-1">
              <ConnectivityDiagnoser mac={client.mac} embedded />
            </div>
          )}

          <div className="grid grid-cols-3 gap-2 pt-0.5">
            <button
              type="button"
              onClick={onStartEditAlias}
              className="flex flex-col items-center justify-center gap-1.5 rounded-[var(--u5-r-panel)] border border-[var(--u5-border)] bg-[var(--u5-surface)] py-2.5 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)] transition active:bg-[var(--u5-hover)]"
            >
              <Pencil size={16} strokeWidth={1.85} className="text-[var(--u5-ink-2)]" />
              <span>{tr("改名")}</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleFixedIp(client.id)}
              className={`flex flex-col items-center justify-center gap-1.5 rounded-[var(--u5-r-panel)] border py-2.5 text-[length:var(--u5-fs-sm)] font-medium transition active:opacity-80 ${
                client.fixedIp
                  ? "border-[var(--u5-blue)] bg-[var(--u5-selected)] text-[var(--u5-blue)]"
                  : "border-[var(--u5-border)] bg-[var(--u5-surface)] text-[var(--u5-ink)]"
              }`}
            >
              <Lock size={16} strokeWidth={1.85} />
              <span>{tr("固定 IP")}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (onOpenPolicy && client.mac) onOpenPolicy(client.mac);
                else onModalTabChange("overview");
              }}
              className="flex flex-col items-center justify-center gap-1.5 rounded-[var(--u5-r-panel)] border border-[var(--u5-border)] bg-[var(--u5-surface)] py-2.5 text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink)] transition active:bg-[var(--u5-hover)]"
            >
              <Sliders size={16} strokeWidth={1.85} className="text-[var(--u5-ink-2)]" />
              <span>{tr("限速")}</span>
            </button>
          </div>
        </section>
      </div>

      <div className="flex flex-col gap-2.5">
        <OutlineSeg<ClientModalTab>
          ariaLabel={tr("设备详情与日志切换")}
          value={modalTab}
          onChange={onModalTabChange}
          options={[
            { id: "overview", label: tr("概览") },
            { id: "timeline", label: tr("访问") },
            { id: "events", label: tr("日志") },
            { id: "live", label: "DNS" },
          ]}
        />
        {modalTab !== "live" && (
          <OutlineSeg<AuditWindow>
            ariaLabel={tr("时间范围")}
            value={tpWindow}
            onChange={onWindowChange}
            options={CLIENT_WINDOW_OPTIONS}
          />
        )}
      </div>
    </>
  );
}
