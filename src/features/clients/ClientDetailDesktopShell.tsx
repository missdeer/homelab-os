import { tr } from "../../i18n/index.ts";
import React from "react";
import {
  IconArrowLeft as ArrowLeft,
  IconWifi as Wifi,
} from "../../components/v5/KubaiIcons";
import type { ClientDevice, NetworkSnapshot } from "../../types/network";
import { HardwareGlyph } from "../../components/HardwareGlyph";
import type { ClientModalTab } from "../../components/v5/ClientDetailLogsPanel";
import type { AuditWindow } from "./useClientLogs";
import { CapsuleSeg, fmtCompactRate, fmtGb } from "../../components/v5/UniFiPrimitives";
import { wifiSignalTextClass } from "../../lib/signalTone";
import { LatencyTestButton } from "./LatencyTest";
import { CLIENT_WINDOW_OPTIONS } from "./useClientsHistory";

interface ClientDetailDesktopShellProps {
  client: ClientDevice;
  snap: NetworkSnapshot;
  bandLabel: string;
  editingAlias: boolean;
  aliasFormSlot: React.ReactNode;
  nameButton: React.ReactNode;
  modalTab: ClientModalTab;
  tpWindow: AuditWindow;
  onCloseClient: () => void;
  onOpenFlows?: (query?: string) => void;
  onOpenTimeline?: () => void;
  onModalTabChange: (tab: ClientModalTab) => void;
  onWindowChange: (win: AuditWindow) => void;
}

export function ClientDetailDesktopShell({
  client,
  snap,
  bandLabel,
  editingAlias,
  aliasFormSlot,
  nameButton,
  modalTab,
  tpWindow,
  onCloseClient,
  onOpenFlows,
  onOpenTimeline,
  onModalTabChange,
  onWindowChange,
}: ClientDetailDesktopShellProps) {
  return (
    <>
      <button
        type="button"
        onClick={onCloseClient}
        className="inline-flex items-center gap-1.5 self-start rounded-[var(--u5-r-sm)] px-2 py-1 text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink-2)] transition hover:bg-[var(--u5-hover)] hover:text-[var(--u5-ink)]"
      >
        <ArrowLeft size={15} />
        <span>{tr("返回在线设备")}</span>
      </button>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[var(--u5-r-panel)] bg-[var(--u5-subtle)]">
            <HardwareGlyph kind={client.kind} size="md" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {editingAlias ? aliasFormSlot : nameButton}
              <span
                className={`u5-badge ${
                  client.online
                    ? "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]"
                    : "bg-[var(--u5-subtle)] text-[var(--u5-ink-3)]"
                }`}
              >
                {client.online ? tr("在线") : tr("离线")}
              </span>
              <span className="u5-badge bg-[var(--u5-subtle)] text-[var(--u5-ink-2)]">
                {bandLabel}
              </span>
              {client.fixedIp && (
                <span className="u5-badge bg-[var(--u5-blue-soft)] text-[var(--u5-blue)]">
                  {tr("固定 IP")}
                </span>
              )}
            </div>

            <div className="u5-mono mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
              <span>{client.ip || "-"}</span>
              <span>{client.mac || "-"}</span>
              <span>
                {client.uplinkLabel || "—"}
                {typeof client.signalDbm === "number" && client.signalDbm < 0 && (
                  <span className={`ml-1 font-medium ${wifiSignalTextClass(client.signalDbm)}`}>
                    ({client.signalDbm} dBm)
                  </span>
                )}
              </span>
              <span className="flex items-center gap-x-3 font-medium text-[var(--u5-blue)]">
                <LatencyTestButton key={client.id} client={client} snap={snap} className="hover:underline disabled:text-[var(--u5-ink-3)] disabled:no-underline">
                  {tr("测试延迟")}
                </LatencyTestButton>
                {onOpenFlows && (
                  <button type="button" onClick={() => onOpenFlows(client.ip || client.alias || client.name)} className="hover:underline">
                    {tr("查看连接流")}
                  </button>
                )}
                {onOpenTimeline && (
                  <button type="button" onClick={onOpenTimeline} className="hover:underline">
                    {tr("查看时间线")}
                  </button>
                )}
              </span>
            </div>
          </div>
        </div>

        <div className="hidden shrink-0 items-center gap-5 lg:flex">
          <div className="text-right">
            <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">
              {tr("实时速率")}
            </div>
            <div className="u5-mono mt-0.5 flex items-center gap-2 text-[length:var(--u5-fs-base)] font-semibold">
              <span className="text-[var(--rate-up)]">
                ↑ {fmtCompactRate(client.txMbps)}
              </span>
              <span className="text-[var(--rate-down)]">
                ↓ {fmtCompactRate(client.rxMbps)}
              </span>
            </div>
          </div>
          <div className="h-7 w-px bg-[var(--u5-hairline)]" />
          <div className="text-right">
            <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("累计吞吐")}</div>
            <div className="u5-mono mt-0.5 text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">
              ↑ {fmtGb(client.totalTxGb)} / ↓ {fmtGb(client.totalRxGb)}
            </div>
          </div>
          <div className="h-7 w-px bg-[var(--u5-hairline)]" />
          <div className="text-right">
            <div className="text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{tr("接入质量")}</div>
            <div className="u5-mono mt-0.5 inline-flex items-center gap-1 text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ok)]">
              {client.experiencePct != null ? <><Wifi size={12.5} />{client.experiencePct}%</> : "—"}
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:border-b md:border-[var(--u5-hairline)]">
        <div
          role="tablist"
          aria-label={tr("设备详情与日志切换")}
          className="grid grid-cols-4 border-b border-[var(--u5-hairline)] md:flex md:items-center md:gap-2 md:border-b-0"
        >
          {(
            [
              { id: "overview", label: tr("概览与管控") },
              { id: "timeline", label: tr("访问与域名") },
              { id: "events", label: tr("上下线与漫游") },
              { id: "live", label: tr("实时 DNS") },
            ] as const
          ).map((t) => {
            const active = modalTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onModalTabChange(t.id)}
                className={`relative min-h-11 min-w-0 text-center text-[length:var(--u5-fs-sm)] font-medium transition md:whitespace-nowrap md:px-4 md:py-3 md:text-[length:var(--u5-fs-base)] ${
                  active ? "text-[var(--u5-blue)]" : "text-[var(--u5-ink-3)] hover:text-[var(--u5-ink)]"
                }`}
              >
                {t.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 mx-auto h-[2px] w-8 rounded-full bg-[var(--u5-blue)] md:inset-x-2 md:w-auto"
                  />
                )}
              </button>
            );
          })}
        </div>

        {modalTab !== "live" && (
          <div className="md:pb-2">
            <CapsuleSeg<AuditWindow>
              className="grid w-full grid-cols-6 md:inline-flex md:w-auto [&>button]:!px-1 md:[&>button]:!px-3"
              value={tpWindow}
              onChange={onWindowChange}
              options={CLIENT_WINDOW_OPTIONS}
            />
          </div>
        )}
      </div>
    </>
  );
}
