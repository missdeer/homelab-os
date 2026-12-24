import { tr } from "../../i18n/index.ts";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { NetworkSnapshot, StorageDrive } from "../../types/network";
import { useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { fmtGb, isValidNum } from "../../lib/format";
import { IconSearch as Search } from "../../components/v5/KubaiIcons";
import { DriveFileBrowser } from "../../components/DriveFileBrowser";
import { StorageDeepPanel } from "../../components/tools/StorageDeepPanel";
import { getJSON } from "../../components/tools/toolsApi";
import { MobileGlassHeader, OutlineSeg } from "../../components/v5/UniFiPrimitives";
import {
  DesktopDriveBayGrid,
  DesktopDriveSlimSwitcher,
  getDriveRootKey,
  isSystemOverlayDrive,
  MobileDriveSelector,
  type HdIdleSummary,
} from "./DriveOverviewSection";

const selectStorage = (s: TelemetryState) => s.snap.storage;
const selectGatewayIp = (s: TelemetryState) => s.snap.router.gatewayIp;

function useDataDrives(snap?: NetworkSnapshot): StorageDrive[] {
  const storeStorage = useTelemetrySlice(selectStorage);
  const storage = snap ? snap.storage : storeStorage;
  return useMemo(() => {
    const filtered = storage.filter((d) => !isSystemOverlayDrive(d));
    return filtered.length > 0 ? filtered : storage;
  }, [storage]);
}

function DriveFilesRootSwitcher({
  snap,
  fileRoot,
  onSelectFileRoot,
}: {
  snap?: NetworkSnapshot;
  fileRoot: "nvme" | "sata";
  onSelectFileRoot: (root: "nvme" | "sata") => void;
}) {
  const dataDrives = useDataDrives(snap);
  return (
    <>
      <MobileDriveSelector drives={dataDrives} activeRoot={fileRoot} onSelect={onSelectFileRoot} />
      <DesktopDriveSlimSwitcher drives={dataDrives} fileRoot={fileRoot} onSelectFileRoot={onSelectFileRoot} />
    </>
  );
}

function DriveUsageTelemetrySection({
  snap,
  usageRoot,
  hdIdle,
  onSelectUsageRoot,
  onOpenDriveFiles,
}: {
  snap?: NetworkSnapshot;
  usageRoot: "nvme" | "sata";
  hdIdle: HdIdleSummary | null;
  onSelectUsageRoot: (root: "nvme" | "sata") => void;
  onOpenDriveFiles: (d: StorageDrive) => void;
}) {
  const dataDrives = useDataDrives(snap);
  const [diskIoHistory, setDiskIoHistory] = useState<
    Record<string, { r: Array<number | undefined>; w: Array<number | undefined> }>
  >({});

  useEffect(() => {
    setDiskIoHistory((prev) => {
      const next: Record<string, { r: Array<number | undefined>; w: Array<number | undefined> }> = { ...prev };
      for (const d of dataDrives) {
        const cur = next[d.id] ?? { r: [], w: [] };
        const readSample = isValidNum(d.readMBs) && d.readMBs >= 0 ? +d.readMBs.toFixed(4) : undefined;
        const writeSample = isValidNum(d.writeMBs) && d.writeMBs >= 0 ? +d.writeMBs.toFixed(4) : undefined;
        next[d.id] = {
          r: [...cur.r, readSample].slice(-24),
          w: [...cur.w, writeSample].slice(-24),
        };
      }
      return next;
    });
  }, [dataDrives]);

  const totalGb = dataDrives.reduce((s, d) => s + d.totalGb, 0);
  const usedGb = dataDrives.reduce((s, d) => s + d.usedGb, 0);
  const healthyCount = dataDrives.filter((d) => isValidNum(d.healthPct) && d.healthPct >= 80).length;
  const warningCount = dataDrives.filter((d) => isValidNum(d.healthPct) && d.healthPct < 80).length;
  const unknownHealthCount = dataDrives.filter((d) => !isValidNum(d.healthPct)).length;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tr("物理盘位")}</span>
          {healthyCount > 0 && (
            <span className="u5-mono text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ok)]">
              {tr("{0} 块健康", healthyCount)}
            </span>
          )}
          {warningCount > 0 && (
            <span className="u5-mono text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-warn)]">
              {tr("{0} 块告警", warningCount)}
            </span>
          )}
          {unknownHealthCount > 0 && (
            <span className="u5-mono text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-ink-3)]">
              {tr("{0} 块健康未知", unknownHealthCount)}
            </span>
          )}
        </div>
        <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
          {tr("总容量 {0} / 已用 {1}", fmtGb(totalGb), fmtGb(usedGb))}
        </span>
      </div>

      <MobileDriveSelector
        drives={dataDrives}
        activeRoot={usageRoot}
        onSelect={onSelectUsageRoot}
        onDoubleOpen={onOpenDriveFiles}
      />

      <DesktopDriveBayGrid
        drives={dataDrives}
        usageRoot={usageRoot}
        diskIoHistory={diskIoHistory}
        hdIdle={hdIdle}
        onSelectUsageRoot={onSelectUsageRoot}
        onOpenDriveFiles={onOpenDriveFiles}
      />
    </section>
  );
}

function DriveSambaMountBar({ snap }: { snap?: NetworkSnapshot }) {
  const storeGatewayIp = useTelemetrySlice(selectGatewayIp);
  const gatewayIp = snap ? snap.router.gatewayIp : storeGatewayIp;
  const [copiedCmd, setCopiedCmd] = useState(false);
  const smbHost = gatewayIp || (typeof window !== "undefined" ? window.location.hostname : "homelab.local");
  const finderCmd = `open smb://${smbHost}`;

  return (
    <div className="u5-m-card mt-auto flex flex-wrap items-center justify-between gap-2 p-4 text-[length:var(--u5-fs-sm)] md:!rounded-none md:!border-0 md:!border-t md:!border-[var(--u5-hairline)] md:!bg-transparent md:px-0 md:pb-0 md:pt-4 md:!shadow-none">
      <div className="flex items-center gap-2.5">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--u5-blue)] text-[length:var(--u5-fs-xs)] font-bold text-white">
          i
        </span>
        <div>
          <div className="font-medium text-[var(--u5-ink)]">{tr("Finder 挂载")}</div>
          <div className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">{finderCmd}</div>
        </div>
      </div>
      <button
        type="button"
        onClick={() => {
          try {
            void navigator.clipboard.writeText(finderCmd);
            setCopiedCmd(true);
            window.setTimeout(() => setCopiedCmd(false), 1800);
          } catch (err) {
            console.warn("Failed to copy Finder mount command", err);
          }
        }}
        className="text-[length:var(--u5-fs-sm)] font-medium text-[var(--u5-blue)] hover:underline"
      >
        {copiedCmd ? tr("已复制命令") : tr("复制命令")}
      </button>
    </div>
  );
}

export type DriveSection = "usage" | "files" | "wake" | "smart" | "samba";

export interface DriveV5Props {
  section: DriveSection;
  onSelectSection: (section: DriveSection) => void;
  snap?: NetworkSnapshot;
}

export function DriveV5({ snap, section, onSelectSection }: DriveV5Props) {
  const dataDrives = useDataDrives(snap);
  const remote = useTelemetrySlice((s) => s.snap.router.remoteGateway);
  const [usageRoot, setUsageRoot] = useState<"nvme" | "sata">("nvme");
  const [fileRoot, setFileRoot] = useState<"nvme" | "sata">("nvme");
  const [hdIdle, setHdIdle] = useState<HdIdleSummary | null>(null);

  useEffect(() => {
    if (remote) return;
    const ctrl = new AbortController();
    getJSON<HdIdleSummary>("/api/v1/system/hd-idle", ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) setHdIdle(res);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) console.warn("Failed to load hd-idle summary", err);
      });
    return () => ctrl.abort();
  }, [remote]);

  const syncFileRoot = useCallback((root: string) => {
    if (root === "nvme" || root === "sata") setFileRoot(root);
  }, []);

  const openDriveFiles = useCallback((d: StorageDrive) => {
    setFileRoot(getDriveRootKey(d));
    onSelectSection("files");
  }, [onSelectSection]);

  if (remote) {
    return (
      <section className="u5-m-card mx-auto my-4 flex w-full max-w-xl flex-col gap-4 p-4">
        <span className="u5-sec-title">{tr("本地存储")}</span>
        {!dataDrives.length && <span className="text-sm text-[var(--u5-ink-3)]">{tr("未配置数据卷")}</span>}
        {dataDrives.map((drive) => (
          <div key={drive.id} className="flex flex-wrap justify-between gap-2 text-sm">
            <span>{drive.name} / {drive.filesystem}</span>
            <span className="u5-mono">{tr("总容量 {0} / 已用 {1}", fmtGb(drive.totalGb), fmtGb(drive.usedGb))}</span>
          </div>
        ))}
      </section>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--u5-m-bg)] md:flex-row md:overflow-hidden md:bg-[var(--u5-canvas)]">
      <aside className="u5-sticky-rail u5-pane-scroll hidden w-[232px] shrink-0 flex-col gap-4 border-r border-[var(--u5-hairline)] bg-[var(--u5-surface)] px-4 py-4 md:flex">
        <div className="flex flex-col gap-1">
          <div className="pb-1 text-[length:var(--u5-fs-xs)] font-medium text-[var(--u5-ink-3)]">{tr("视图与运维")}</div>
          {(
            [
              { id: "usage", label: tr("概览与空间") },
              { id: "files", label: tr("在线文件管理") },
              { id: "wake", label: tr("休眠与唤醒") },
              { id: "smart", label: tr("SMART 健康") },
              { id: "samba", label: tr("SMBv3 共享") },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={`u5-side-item !-mx-2.5 !w-[calc(100%+20px)] !px-2.5 ${section === item.id ? "active" : ""}`}
            >
              <span>{item.label}</span>
            </button>
          ))}
        </div>

      </aside>

      <main className="flex min-w-0 flex-1 flex-col bg-[var(--u5-m-bg)] md:min-h-0 md:overflow-y-auto md:overscroll-y-contain md:bg-[var(--u5-canvas)]">
        <div className="flex flex-col gap-3 px-4 pt-2 md:hidden">
          <MobileGlassHeader
            title={tr("共享存储")}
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
            ariaLabel={tr("存储功能切换")}
            value={section}
            onChange={onSelectSection}
            options={[
              { id: "usage", label: tr("概览") },
              { id: "files", label: tr("文件") },
              { id: "wake", label: tr("休眠##页签") },
              { id: "smart", label: "SMART" },
              { id: "samba", label: tr("共享") },
            ]}
          />
        </div>

        <div role="tabpanel" className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col gap-4 px-4 py-4 md:gap-6 md:px-8 md:py-6">
          {section === "usage" && (
            <>
              <DriveUsageTelemetrySection
                snap={snap}
                usageRoot={usageRoot}
                hdIdle={hdIdle}
                onSelectUsageRoot={setUsageRoot}
                onOpenDriveFiles={openDriveFiles}
              />

              <section className="u5-m-card flex flex-col gap-3 p-4 md:!rounded-none md:!border-0 md:!bg-transparent md:p-0 md:!shadow-none">
                <StorageDeepPanel
                  activeSection="usage"
                  selectedRoot={usageRoot}
                  onSelectRoot={setUsageRoot}
                  hideRootSwitcher
                  mountPoint={dataDrives.find((d) => getDriveRootKey(d) === usageRoot)?.mountPoint}
                  header={
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tr("目录空间分析")}</span>
                      <span className="u5-mono text-[length:var(--u5-fs-sm)] text-[var(--u5-ink-3)]">
                        {usageRoot === "nvme" ? "NVMe M.2" : 'SATA 2.5"'}
                      </span>
                    </div>
                  }
                />
              </section>
            </>
          )}

          {section === "files" && (
            <div className="flex flex-col gap-4">
              <DriveFilesRootSwitcher snap={snap} fileRoot={fileRoot} onSelectFileRoot={setFileRoot} />
              <DriveFileBrowser initialRoot={fileRoot} hideRootCards onRootRestored={syncFileRoot} />
            </div>
          )}

          {section === "wake" && (
            <section className="u5-m-card flex flex-col gap-3 p-4 md:!rounded-none md:!border-0 md:!bg-transparent md:p-0 md:!shadow-none">
              <div className="flex items-baseline gap-2.5">
                <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tr("休眠与唤醒")}</span>
              </div>
              <StorageDeepPanel activeSection="wake" />
            </section>
          )}

          {section === "smart" && (
            <section className="u5-m-card flex flex-col gap-3 p-4 md:!rounded-none md:!border-0 md:!bg-transparent md:p-0 md:!shadow-none">
              <div className="flex items-baseline gap-2.5">
                <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tr("SMART 健康")}</span>
              </div>
              <StorageDeepPanel activeSection="smart" />
            </section>
          )}

          {section === "samba" && (
            <div className="flex flex-1 flex-col gap-4 md:gap-5">
              <section className="u5-m-card flex flex-col gap-3 p-4 md:!rounded-none md:!border-0 md:!bg-transparent md:p-0 md:!shadow-none">
                <div className="flex items-baseline gap-2.5">
                  <span className="text-[length:var(--u5-fs-md)] font-semibold text-[var(--u5-ink)]">{tr("SMBv3 共享")}</span>
                </div>
                <StorageDeepPanel activeSection="samba" />
              </section>

              <DriveSambaMountBar snap={snap} />
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
