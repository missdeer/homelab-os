import { PRODUCT } from "../../lib/version";
import { tr } from "../../i18n/index.ts";
import { useDeferPageUpdate } from "../../engine/pageUpdate.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { IconDownload as Download, IconPower as Power, IconSearch as Search } from "./KubaiIcons";
import type { NetworkSnapshot } from "../../types/network";
import type { ThemePreference } from "../../utils/theme";
import { createLiveBaseSnapshot, sendLiveReboot, sendLiveWanReconnect } from "../../engine/liveAdapter";
import { useCompactLayout } from "../../hooks/useCompactLayout";
import { shallowEqual, useTelemetrySlice, type TelemetryState } from "../../store/telemetryStore";
import { PortForwardPanel } from "../control/PortForwardPanel";
import { UpnpAudit } from "../control/GatewayControls";
import { CrontabPanel } from "../tools/CrontabPanel";
import { SnapshotPanel } from "../tools/SnapshotPanel";
import { MobileGlassHeader } from "./UniFiPrimitives";
import {
  MOBILE_SETTING_GROUPS,
  SETTINGS_NAV,
  fmtKernel,
  type SettingKey,
} from "../../features/settings/SettingsNavConfig";
import { SettingsMobileIndex } from "../../features/settings/SettingsMobileIndex";
import { LanguageSetting } from "../../features/settings/LanguageSetting";
import { SettingsSectionBody } from "../../features/settings/SettingsSectionBody";

const BASE_SNAP: NetworkSnapshot = createLiveBaseSnapshot();

const selectSettingsSlice = (s: TelemetryState) => ({
  router: s.snap.router,
  wanOnline: s.snap.wanOnline,
  dns: s.snap.dns,
  firewallRules: s.snap.firewallRules,
  storage: s.snap.storage,
  tailscale: s.snap.tailscale,
  plugins: s.snap.plugins,
  sqm: s.snap.sqm,
  clients: s.snap.clients,
});

interface SettingsV5Props {
  section: SettingKey | "main";
  onSelectSection: (section: SettingKey) => void;
  onCloseSection: () => void;
  snap?: NetworkSnapshot;
  live: boolean;
  themePref: ThemePreference;
  onChangeThemePref: (pref: ThemePreference) => void;
}

export function SettingsV5({ section, onSelectSection, onCloseSection, snap: snapProp, live, themePref, onChangeThemePref }: SettingsV5Props) {
  const storeSlice = useTelemetrySlice(selectSettingsSlice, shallowEqual);
  const snap = useMemo<NetworkSnapshot>(
    () =>
      snapProp ?? {
        ...BASE_SNAP,
        ...storeSlice,
      },
    [snapProp, storeSlice],
  );
  const compact = useCompactLayout();
  const active: SettingKey = section === "main" ? "firewall" : section;
  const mobileDrill = section !== "main";
  const [query, setQuery] = useState("");
  const [armedKey, setArmedKey] = useState<"wan" | "reboot" | null>(null);
  const armedAtRef = useRef(0);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [sysMsg, setSysMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  useDeferPageUpdate(!!busyKey || !!armedKey);

  useEffect(() => {
    if (!armedKey) return;
    const t = window.setTimeout(() => setArmedKey(null), 5000);
    return () => window.clearTimeout(t);
  }, [armedKey]);

  useEffect(() => {
    setArmedKey(null);
  }, [section]);

  const filteredNav = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SETTINGS_NAV;
    return SETTINGS_NAV.filter((item) => item.label.toLowerCase().includes(q) || item.id.includes(q));
  }, [query]);

  if (snap.router.remoteGateway) {
    return (
      <section className="u5-m-card mx-auto my-4 flex w-full max-w-xl flex-col gap-4 p-4">
        <span className="u5-sec-title">{snap.router.model} / {snap.router.osVersion}</span>
        <span className="text-sm text-[var(--u5-ink-2)]">{tr("远程网关仅支持只读监测")}</span>
        <LanguageSetting compact={compact} />
      </section>
    );
  }

  const handleWanReconnect = async () => {
    if (armedKey !== "wan") {
      armedAtRef.current = Date.now();
      setArmedKey("wan");
      return;
    }
    if (Date.now() - armedAtRef.current < 400) return;
    setArmedKey(null);
    setBusyKey("wan");
    setSysMsg(null);
    try {
      const ok = await sendLiveWanReconnect();
      setSysMsg(
        ok
          ? { tone: "ok", text: tr("已触发重拨，约 10 秒恢复") }
          : { tone: "err", text: tr("PPPoE 重拨命令失败") },
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleReboot = async () => {
    if (armedKey !== "reboot") {
      armedAtRef.current = Date.now();
      setArmedKey("reboot");
      return;
    }
    if (Date.now() - armedAtRef.current < 400) return;
    setArmedKey(null);
    setBusyKey("reboot");
    setSysMsg(null);
    try {
      const ok = await sendLiveReboot();
      setSysMsg(
        ok
          ? { tone: "ok", text: tr("正在重启，约 40 秒恢复") }
          : { tone: "err", text: tr("重启指令发送失败") },
      );
    } finally {
      setBusyKey(null);
    }
  };

  const activeNavItem = SETTINGS_NAV.find((n) => n.id === active);
  const mobileGroups = MOBILE_SETTING_GROUPS;

  const systemBackupSlot = (
    <section className="u5-m-card flex flex-col p-4 lg:!rounded-none lg:!border-0 lg:!border-t lg:!border-[var(--u5-hairline)] lg:!bg-transparent lg:px-0 lg:pb-0 lg:pt-5 lg:!shadow-none">
      <h2 className="u5-sec-title mb-3">{tr("配置与备份")}</h2>
      <div className="divide-y divide-[var(--u5-hairline)]">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
          <span className="text-[length:var(--u5-fs-base)] font-medium text-[var(--u5-ink)]">{tr("配置备份")}</span>
          <a href="/api/v1/system/backup" download className="u5-btn u5-btn-secondary">
            <Download size={13} />
            {tr("导出脱敏配置备份")}
          </a>
        </div>
        <div className="pt-3">
          <SnapshotPanel title={tr("配置快照")} />
        </div>
      </div>
    </section>
  );

  const systemMaintenanceSlot = (
    <section className="u5-m-card flex flex-col gap-3 p-4 lg:!rounded-none lg:!border-0 lg:!border-t lg:!border-[var(--u5-hairline)] lg:!bg-transparent lg:px-0 lg:pb-0 lg:pt-5 lg:!shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="u5-sec-title">{tr("网关维护")}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyKey !== null}
            onClick={() => void handleWanReconnect()}
            className={`u5-btn ${armedKey === "wan" ? "u5-btn-danger" : "u5-btn-secondary"}`}
          >
            {armedKey === "wan" ? tr("确认 PPPoE 重拨") : tr("PPPoE 重拨")}
          </button>
          <button
            type="button"
            disabled={busyKey !== null}
            onClick={() => void handleReboot()}
            className="u5-btn u5-btn-danger"
          >
            <Power size={13} />
            <span>{armedKey === "reboot" ? tr("确认重启主路由") : tr("重启主路由")}</span>
          </button>
        </div>
      </div>
      {armedKey && (
        <p className="text-[length:var(--u5-fs-sm)] text-[var(--u5-bad)]" role="alert">
          {armedKey === "wan" ? tr("重拨会中断全屋外网连接") : tr("重启主路由会中断网络和管理连接")}
        </p>
      )}
    </section>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row md:overflow-hidden">
      <aside className="u5-sticky-rail u5-pane-scroll hidden w-[228px] shrink-0 flex-col gap-3 border-r border-[var(--u5-border)] bg-[var(--u5-surface)] p-4 md:flex">
        <div className="u5-search">
          <Search size={14} className="shrink-0 text-[var(--u5-ink-3)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr("搜索设置项")}
            aria-label={tr("搜索设置项")}
          />
        </div>

        <nav className="flex flex-col gap-0.5" aria-label={tr("网关设置导航")}>
          {filteredNav.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`u5-side-item ${active === item.id ? "active" : ""}`}
              >
                <Icon size={15} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-auto border-t border-[var(--u5-border)] px-2 pt-3 pb-3 text-[length:var(--u5-fs-xs)] leading-relaxed text-[var(--u5-ink-3)]">
          <div className="font-medium text-[var(--u5-ink-2)]">{PRODUCT}</div>
          <div className="u5-mono">
            {snap.router.osVersion} {fmtKernel(snap.router.kernelVersion)}
          </div>
        </div>
      </aside>

      {compact && !mobileDrill && (
        <SettingsMobileIndex
          title={tr("网关设置")}
          groups={mobileGroups}
          onOpenSetting={onSelectSection}
        />
      )}

      <main
        className={`min-w-0 flex-1 bg-[var(--u5-m-bg)] md:block md:min-h-0 md:overflow-y-auto md:overscroll-y-contain md:bg-[var(--u5-surface)] ${
          compact && !mobileDrill ? "hidden" : "block"
        }`}
      >
        {compact && mobileDrill && (
          <div className="px-4 pt-2 pb-1 md:hidden">
            <MobileGlassHeader
              onBack={onCloseSection}
              backLabel={tr("返回网关设置")}
              title={activeNavItem?.label}
            />
          </div>
        )}
        <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-4 px-4 py-4 md:gap-6 md:px-8 md:py-6">
          {sysMsg && (
            <div
              role="status"
              className={`rounded-[var(--u5-r-panel)] px-4 py-2.5 text-[length:var(--u5-fs-sm)] font-medium ${
                sysMsg.tone === "ok"
                  ? "bg-[var(--u5-ok-soft)] text-[var(--u5-ok)]"
                  : "bg-[var(--u5-bad-soft)] text-[var(--u5-bad)]"
              }`}
            >
              {sysMsg.text}
            </div>
          )}

          <SettingsSectionBody
            active={active}
            snap={snap}
            live={live}
            compact={compact}
            themePref={themePref}
            onChangeThemePref={onChangeThemePref}
            armedKey={armedKey}
            busyKey={busyKey}
            onWanReconnect={() => void handleWanReconnect()}
            onSysMsg={setSysMsg}
            onSelectSection={onSelectSection}
            portForwardSlot={
              <>
                <PortForwardPanel clients={snap.clients} />
                <UpnpAudit />
              </>
            }
            crontabSlot={<CrontabPanel />}
            systemBackupSlot={systemBackupSlot}
            systemMaintenanceSlot={systemMaintenanceSlot}
          />
        </div>
      </main>
    </div>
  );
}
