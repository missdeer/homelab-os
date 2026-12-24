import { tr } from "../../i18n/index.ts";
import type { ClientDevice, DeviceKind, NetworkSnapshot } from "../../types/network";
import { formatClientRate } from "../../engine/formatters";

export type TopologyGroupBy = "type" | "link";
export type DeviceCategoryKey = "cat-personal" | "cat-media" | "cat-iot";
export type SsidBucketKey = "wired" | "band-5g" | "band-24g" | "iot-5g" | "iot-24g" | "vpn" | "wireless";

export const COLLAPSED_DEFAULT: Record<string, boolean> = {
  gateway: false,
  "router-wired": true,
  wired: true,
  "band-5g": true,
  "band-24g": true,
  "iot-5g": true,
  "iot-24g": true,
  vpn: true,
  wireless: true,
  "cat-personal": true,
  "cat-media": true,
  "cat-iot": true,
};

/** Access points and their groups have keys of their own, so every saved boolean counts, not just the defaults. */
export function restoreCollapsed(stored: string | null): Record<string, boolean> {
  try {
    const saved: unknown = JSON.parse(stored || "{}");
    return { ...COLLAPSED_DEFAULT, ...Object.fromEntries(Object.entries(saved ?? {}).filter(([, v]) => typeof v === "boolean")) };
  } catch (err) {
    void err;
    return COLLAPSED_DEFAULT;
  }
}

export interface TopoNode {
  id: string;
  x: number;
  y: number;
  title: string;
  subtitle?: string;
  badge?: string;
  badgeColor?: string;
  badgeIcon?: "personal" | "media" | "iot" | "wired" | "wifi";
  kind: "isp" | "gateway" | "ap" | "mesh" | "ssid" | DeviceKind;
  carrierId?: string;
  rxMbps?: number;
  txMbps?: number;
  online: boolean;
  clientId?: string;
  collapsibleKey?: string;
  collapsedCount?: number;
}

export interface TopoEdge {
  id: string;
  from: string;
  to: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  rxMbps?: number;
  txMbps?: number;
  isWirelessMesh?: boolean;
}

export interface LivingBucketModel {
  key: string;
  label: string;
  badge: string;
  color: string;
  icon?: TopoNode["badgeIcon"];
  clients: ClientDevice[];
  rxMbps?: number;
  txMbps?: number;
}

export interface BuildGraphInput {
  snap: NetworkSnapshot;
  groupBy: TopologyGroupBy;
  livingGroups: LivingBucketModel[];
  wiredDirect: ClientDevice[];
  bedroomClients: ClientDevice[];
  onlineCount: number;
  collapsed: Record<string, boolean>;
  narrow: boolean;
  orientation: "horizontal" | "vertical";
}

const PERSONAL_KINDS = new Set<DeviceKind>([
  "mac-mini",
  "macbook",
  "ipad",
  "watch",
  "iphone",
  "pc-tower",
  "printer",
  "laptop",
  "ethernet-adapter",
  "phone",
  "phone-xiaomi",
  "phone-huawei",
  "phone-samsung",
  "phone-oppo",
  "phone-vivo",
  "phone-pixel",
]);

const MEDIA_KINDS = new Set<DeviceKind>([
  "apple-tv",
  "tv",
  "homepod",
  "projector",
  "speaker",
  "speaker-screen",
  "console",
]);

export function rateLabel(rate: number | undefined, narrow: boolean): string {
  const text = formatClientRate(rate);
  return narrow ? text.replace(/ ([KMG])bps$/, "$1").replace(" bps", "b") : " " + text;
}

export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch (err) {
    void err;
    return null;
  }
}

export function classifyDeviceCategory(c: Pick<ClientDevice, "kind" | "alias" | "name">): {
  key: DeviceCategoryKey;
  label: string;
  color: string;
  icon: "personal" | "media" | "iot";
} {
  if (PERSONAL_KINDS.has(c.kind)) {
    return { key: "cat-personal", label: tr("个人终端"), color: "var(--u5-blue)", icon: "personal" };
  }
  if (MEDIA_KINDS.has(c.kind)) {
    return { key: "cat-media", label: tr("影音与音箱"), color: "var(--u5-blue)", icon: "media" };
  }
  const label = `${c.alias || ""} ${c.name || ""}`.toLowerCase();
  if (/(iphone|ipad|macbook|mac\b|redmi|pixel|watch|手机|电脑|笔记本|小米\s*1[0-9])/.test(label)) {
    return { key: "cat-personal", label: tr("个人终端"), color: "var(--u5-blue)", icon: "personal" };
  }
  if (/(apple tv|homepod|电视|投影|小爱|音箱|xbox|ps5|switch)/.test(label)) {
    return { key: "cat-media", label: tr("影音与音箱"), color: "var(--u5-blue)", icon: "media" };
  }
  return { key: "cat-iot", label: tr("智能家居 IoT"), color: "var(--u5-warn)", icon: "iot" };
}

export function formatClientLinkTag(c: ClientDevice): string {
  if (c.band === "wired" || c.uplinkNodeId === "router") return tr("有线 ETH");
  if (c.ssid) {
    const bandSuffix = c.band === "5g" ? "5G" : c.band === "2.4g" ? "2.4G" : c.band === "iot" ? "IoT" : "";
    return bandSuffix && !c.ssid.toLowerCase().includes(bandSuffix.toLowerCase())
      ? `${c.ssid} ${bandSuffix}`
      : c.ssid;
  }
  if (c.band === "iot") return tr("IoT 专网");
  if (c.band === "2.4g") return "2.4G Wi-Fi";
  if (c.band === "5g") return "5G Wi-Fi";
  if (c.band === "vpn") return "VPN";
  return c.uplinkLabel || tr("未知");
}

export function classifyLivingSsid(c: ClientDevice): { key: SsidBucketKey; label: string; badge: string; color: string } {
  const ssid = (c.ssid || "").trim();
  const lower = ssid.toLowerCase();
  if (c.band === "wired" || c.uplinkNodeId === "router") {
    return { key: "wired", label: c.uplinkNodeId ? tr("有线直连 (ETH)") : tr("有线"), badge: "ETH", color: "var(--u5-blue)" };
  }
  if (lower.includes("iot5g")) {
    return { key: "iot-5g", label: ssid || "IoT 5G", badge: "IoT5G", color: "var(--u5-warn)" };
  }
  if (c.band === "iot" || lower.includes("iot")) {
    return { key: "iot-24g", label: ssid ? `${ssid} (IoT)` : "IoT (2.4G)", badge: "IoT", color: "var(--u5-warn)" };
  }
  if (c.band === "2.4g" || lower.includes("2.4")) {
    return { key: "band-24g", label: ssid ? `${ssid} (2.4G)` : "2.4 GHz Wi-Fi", badge: "2.4G", color: "var(--u5-ok)" };
  }
  if (c.band === "5g") {
    return { key: "band-5g", label: ssid ? `${ssid} (5G)` : "5 GHz Wi-Fi", badge: "5G", color: "var(--u5-blue)" };
  }
  if (c.band === "vpn") {
    return { key: "vpn", label: tr("VPN 隧道"), badge: "VPN", color: "var(--u5-ink-2)" };
  }
  return { key: "wireless", label: ssid || tr("未知"), badge: ssid ? "Wi-Fi" : "—", color: "var(--u5-blue)" };
}

export function measuredRates(rows: Pick<ClientDevice, "rxMbps" | "txMbps">[]) {
  let rxMbps: number | undefined;
  let txMbps: number | undefined;
  for (const row of rows) {
    if (row.rxMbps != null && Number.isFinite(row.rxMbps)) rxMbps = (rxMbps ?? 0) + row.rxMbps;
    if (row.txMbps != null && Number.isFinite(row.txMbps)) txMbps = (txMbps ?? 0) + row.txMbps;
  }
  return { rxMbps, txMbps };
}

export function filterTopologyClients(
  clients: ClientDevice[],
  opts: {
    showOnline: boolean;
    showOffline: boolean;
    onlyActiveRate: boolean;
    uplinkFilter: string;
    bandFilter: "all" | "wired" | "5g" | "2.4g" | "iot";
    query: string;
  },
) {
  const q = opts.query.trim().toLowerCase();
  return clients
    .filter((c) => (c.online ? opts.showOnline : opts.showOffline) && c.kind !== "router-ap" && c.kind !== "mesh-ap")
    .filter((c) => {
      if (opts.onlyActiveRate) {
        const rateSum =
          (typeof c.rxMbps === "number" ? c.rxMbps : 0) + (typeof c.txMbps === "number" ? c.txMbps : 0);
        if (rateSum < 0.02) return false;
      }
      if (opts.uplinkFilter && opts.uplinkFilter !== "all" && c.uplinkNodeId !== opts.uplinkFilter) return false;
      if (opts.bandFilter !== "all" && c.band !== opts.bandFilter) return false;
      if (q) {
        return (
          (c.alias || c.name).toLowerCase().includes(q) ||
          c.ip.includes(q) ||
          c.hostname.toLowerCase().includes(q) ||
          c.model.toLowerCase().includes(q) ||
          (c.ssid || "").toLowerCase().includes(q)
        );
      }
      return true;
    })
    .sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }));
}

export function buildBuckets(clients: ClientDevice[], groupBy: TopologyGroupBy): LivingBucketModel[] {
  const map = new Map<string, LivingBucketModel>();
  for (const c of clients) {
    if (groupBy === "type") {
      const cls = classifyDeviceCategory(c);
      let g = map.get(cls.key);
      if (!g) {
        g = { key: cls.key, label: cls.label, badge: cls.label, color: cls.color, icon: cls.icon, clients: [] };
        map.set(cls.key, g);
      }
      g.clients.push(c);
    } else {
      const cls = classifyLivingSsid(c);
      let g = map.get(cls.key);
      if (!g) {
        g = {
          key: cls.key,
          label: cls.label,
          badge: cls.badge,
          color: cls.color,
          icon: cls.key === "wired" ? "wired" : "wifi",
          clients: [],
        };
        map.set(cls.key, g);
      }
      g.clients.push(c);
    }
  }

  const order =
    groupBy === "type"
      ? ["cat-personal", "cat-media", "cat-iot"]
      : ["band-5g", "band-24g", "iot-5g", "iot-24g", "vpn", "wireless", "wired"];

  const groups = order
    .map((k) => map.get(k))
    .filter((g): g is LivingBucketModel => Boolean(g && g.clients.length > 0));
  for (const group of groups) Object.assign(group, measuredRates(group.clients));
  return groups;
}

export function groupTopologyClients(onlineClients: ClientDevice[], groupBy: TopologyGroupBy) {
  const wiredDirect: ClientDevice[] = [];
  const otherClients: ClientDevice[] = [];

  for (const c of onlineClients) {
    if (c.uplinkNodeId === "router" && c.band === "wired") {
      wiredDirect.push(c);
    } else {
      otherClients.push(c);
    }
  }

  const livingGroups = buildBuckets(otherClients, groupBy);
  return { livingGroups, wiredDirect, bedroomClients: [] as ClientDevice[] };
}
