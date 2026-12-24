import { tr } from "../../i18n/index.ts";
import { useContext, useEffect, useRef, useState } from "react";
import type { ClientDevice } from "../../types/network";
import {
  fetchLiveClientAudit,
  fetchLiveClientThroughput,
  type LiveClientAuditDomain,
  type LiveClientAuditEvent,
  type LiveClientThroughputResponse,
} from "../../engine/liveAdapter";
import { LiveRefresh, historyInterval, pollVisible } from "../../engine/visiblePolling";
import type { AuditWindow } from "./useClientLogs";
import type { ClientModalTab } from "../../components/v5/ClientDetailLogsPanel";
import { matchesClientAuditIdentity } from "./useClientLogs";

const WINDOW_SECONDS: Record<AuditWindow, number> = {
  "1h": 3600,
  "6h": 6 * 3600,
  "24h": 24 * 3600,
  "7d": 7 * 24 * 3600,
  "30d": 30 * 24 * 3600,
  "90d": 90 * 24 * 3600,
};

export const CLIENT_WINDOW_OPTIONS: Array<{ id: AuditWindow; label: string }> = [
  { id: "1h", label: "1h" },
  { id: "6h", label: "6h" },
  { id: "24h", label: "24h" },
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "90d", label: "90d" },
];

export function formatBandLabel(client: ClientDevice): string {
  if (client.band === "wired") {
    if (typeof client.linkSpeedMbps === "number" && client.linkSpeedMbps > 0) {
      return tr("有线 {0}", client.linkSpeedMbps >= 1000 ? `${client.linkSpeedMbps / 1000}GbE` : `${client.linkSpeedMbps}M`);
    }
    return client.uplinkNodeId ? tr("有线直连") : tr("有线");
  }
  return client.band ? client.band.toUpperCase() : tr("未知");
}

export function formatPolicyLabel(policy: ClientDevice["policy"]): string {
  if (policy === "rule") return tr("智能分流");
  if (policy === "direct") return tr("本地直连");
  return policy;
}

interface TaggedThroughputState {
  clientKey: string;
  window: AuditWindow;
  tpData: LiveClientThroughputResponse | null;
}

interface TaggedAuditState {
  clientKey: string;
  window: AuditWindow;
  recentLogs: LiveClientAuditEvent[];
  recentDomains: LiveClientAuditDomain[];
}

const EMPTY_LOGS: LiveClientAuditEvent[] = [];
const EMPTY_DOMAINS: LiveClientAuditDomain[] = [];

export function useClientsHistory(
  activeClient: ClientDevice | null,
  tpWindow: AuditWindow,
  modalTab: ClientModalTab,
  live: boolean,
) {
  const liveRefresh = useContext(LiveRefresh);
  const activeId = activeClient?.id ?? null;
  const activeMac = activeClient?.mac ?? "";
  const activeIp = activeClient?.ip ?? "";
  const clientKey = activeClient ? (activeMac ? activeMac.toUpperCase() : activeIp) || activeClient.id : "";

  const [tpState, setTpState] = useState<TaggedThroughputState>({
    clientKey,
    window: tpWindow,
    tpData: null,
  });
  const [auditState, setAuditState] = useState<TaggedAuditState>({
    clientKey,
    window: tpWindow,
    recentLogs: EMPTY_LOGS,
    recentDomains: EMPTY_DOMAINS,
  });
  const tpAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    tpAbortRef.current?.abort();
    // Only another device clears the view; a new period replaces the old one once it has loaded.
    setTpState((prev) => (prev.clientKey === clientKey ? prev : { clientKey, window: tpWindow, tpData: null }));
    setAuditState((prev) =>
      prev.clientKey === clientKey ? prev : { clientKey, window: tpWindow, recentLogs: EMPTY_LOGS, recentDomains: EMPTY_DOMAINS },
    );
  }, [activeId, clientKey, tpWindow]);

  useEffect(() => {
    if (!activeId || modalTab === "live") return;
    const load = async () => {
      tpAbortRef.current?.abort();
      const ctrl = new AbortController();
      tpAbortRef.current = ctrl;
      const res = await fetchLiveClientThroughput(activeMac, activeIp, tpWindow, ctrl.signal);
      if (!ctrl.signal.aborted) {
        const macMatches =
          !activeMac ||
          !res?.mac ||
          res.mac.trim().toLowerCase() === activeMac.trim().toLowerCase();
        const valid = res?.ok && res.window === tpWindow && macMatches ? res : null;
        setTpState({
          clientKey,
          window: tpWindow,
          tpData: valid,
        });
      }
    };
    return pollVisible(
      load,
      () => tpAbortRef.current?.abort(),
      historyInterval(tpWindow, 30_000),
      live && liveRefresh,
    );
  }, [activeId, activeMac, activeIp, clientKey, modalTab, tpWindow, live, liveRefresh]);

  useEffect(() => {
    if (!activeId) return;
    const ctrl = new AbortController();
    const load = async () => {
      const auditWin = tpWindow === "1h" || tpWindow === "6h" ? "24h" : tpWindow;
      const auditRes = await fetchLiveClientAudit(activeMac, activeIp, auditWin, "", ctrl.signal);
      if (ctrl.signal.aborted) return;
      const auditIdentityOk = matchesClientAuditIdentity(auditRes, activeMac, activeIp);
      const nextLogs = auditIdentityOk && Array.isArray(auditRes?.events) ? auditRes.events : EMPTY_LOGS;
      let nextDomains: LiveClientAuditDomain[] = EMPTY_DOMAINS;
      if (auditIdentityOk && Array.isArray(auditRes?.timeline)) {
        const merged = new Map<string, LiveClientAuditDomain>();
        const cutoff = Math.floor(Date.now() / 1000) - WINDOW_SECONDS[tpWindow];
        for (const sl of auditRes.timeline) {
          if (sl.ts < cutoff) continue;
          for (const d of sl.domains || []) {
            const cur = merged.get(d.h);
            if (cur) {
              cur.d += d.d;
              cur.u += d.u;
              cur.c += d.c;
            } else {
              merged.set(d.h, { ...d });
            }
          }
        }
        nextDomains = Array.from(merged.values());
      }
      setAuditState({
        clientKey,
        window: tpWindow,
        recentLogs: nextLogs,
        recentDomains: nextDomains,
      });
    };
    void load();
    return () => ctrl.abort();
  }, [activeId, activeMac, activeIp, clientKey, tpWindow]);

  const tpMatches = Boolean(activeId) && tpState.clientKey === clientKey;
  const auditMatches = Boolean(activeId) && auditState.clientKey === clientKey;

  return {
    tpData: tpMatches ? tpState.tpData : null,
    /** Period the returned series and logs belong to; differs from tpWindow while the next one loads. */
    seriesWindow: tpMatches ? tpState.window : tpWindow,
    auditWindow: auditMatches ? auditState.window : tpWindow,
    recentLogs: auditMatches ? auditState.recentLogs : EMPTY_LOGS,
    recentDomains: auditMatches ? auditState.recentDomains : EMPTY_DOMAINS,
  };
}
