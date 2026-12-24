import { HardwareGlyph } from "../../components/HardwareGlyph";
import { tr } from "../../i18n/index.ts";
import type { NetworkSnapshot } from "../../types/network";

export function ControllerAPs({ snap, onOpen }: { snap: NetworkSnapshot; onOpen?: () => void }) {
  const state = snap.router.acState;
  const message = state === "busy" ? tr("无线控制器已有管理会话，等待重试")
    : state === "login" ? tr("无线控制器登录失败，请检查账号和密码")
    : state === "config" ? tr("无线控制器配置无效")
    : state === "unavailable" ? tr("无线控制器暂时不可用")
    : tr("暂无信号样本");

  return (
    <section className="u5-m-card flex flex-col gap-3 p-4 lg:!rounded-none lg:!border-0 lg:!bg-transparent lg:p-0 lg:!shadow-none">
      <div className="flex items-center justify-between">
        <span className="u5-sec-title">{tr("无线 AP")}</span>
        {onOpen && <button type="button" className="u5-btn u5-btn-ghost" onClick={onOpen}>{tr("查看射频")}</button>}
      </div>
      {!snap.apNodes.length ? <span role="status" className="text-sm text-[var(--u5-ink-3)]">{message}</span> :
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
          {snap.apNodes.map(ap => (
            <div key={ap.id} className="flex min-w-0 items-center gap-2">
              <HardwareGlyph kind="router-ap" size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1">
                  <span className="truncate text-sm font-medium">{ap.name}</span>
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ap.online ? "bg-[var(--u5-ok)]" : "bg-[var(--u5-ink-3)]"}`} role="img" aria-label={ap.online ? tr("在线") : tr("离线")} />
                </div>
                <div className="u5-mono truncate text-xs text-[var(--u5-ink-3)]">{ap.ip || "—"}</div>
                {!onOpen && <div className="truncate text-xs text-[var(--u5-ink-3)]" title={ap.model}>{ap.model || "—"}</div>}
              </div>
              <div className="u5-mono grid shrink-0 grid-cols-2 gap-3 text-center text-xs">
                {([["2.4G", ap.channel24g, ap.clients24g], ["5G", ap.channel5g, ap.clients5g]] as const).map(([band, ch, count]) => (
                  <div key={band}>
                    <div className="text-[var(--u5-ink-3)]">{band}</div>
                    <div className="font-medium">{ap.online && ch ? tr("{0} 台", count) : "—"}</div>
                    <div className="whitespace-nowrap text-[var(--u5-ink-3)]">{ch || "—"}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>}
    </section>
  );
}
