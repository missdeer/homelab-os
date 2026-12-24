import { tr } from "../../i18n/index.ts";
import type { ProxyView } from "../siteHints.ts";
import type { observedHours } from "../monitor.ts";
import type {
  ActiveAppsSummary,
  EthernetPort,
  FanTelemetry,
  HardwareIOTelemetry,
  LiveFlow,
  NetworkSnapshot,
  StorageDrive,
} from "../../types/network.ts";

export const ACTIVE_APPS_MAX = 8;
export const ACTIVE_APPS_MAX_AGE_MS = 10_000;

export function finiteNum(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

export function cleanStr(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * Bounded structural sharing for plain objects and nested arrays/objects.
 * Returns `prev` when `next` is structurally identical, preserving referential identity.
 */
export function reuseObjectIfEqual<T>(prev: T, next: T, depth = 3): T {
  if (Object.is(prev, next)) return prev;
  if (depth < 0) return next;
  if (Array.isArray(prev) && Array.isArray(next)) {
    if (prev.length === 0 && next.length === 0) return prev;
    if (prev.length !== next.length) return next;
    let allSame = true;
    const out = new Array(next.length);
    for (let i = 0; i < next.length; i++) {
      const reused = reuseObjectIfEqual(prev[i], next[i], depth - 1);
      out[i] = reused;
      if (!Object.is(reused, prev[i])) allSame = false;
    }
    return (allSame ? prev : out) as unknown as T;
  }
  if (!isPlainObject(prev) || !isPlainObject(next)) return next;
  const keysA = Object.keys(prev);
  const keysB = Object.keys(next);
  if (keysA.length !== keysB.length) return next;
  let allSame = true;
  let patched: Record<string, unknown> | null = null;
  for (let i = 0; i < keysB.length; i++) {
    const k = keysB[i];
    if (!Object.prototype.hasOwnProperty.call(prev, k)) return next;
    const pv = prev[k];
    const nv = next[k];
    const reused = reuseObjectIfEqual(pv, nv, depth - 1);
    if (!Object.is(reused, pv)) allSame = false;
    if (!Object.is(reused, nv)) {
      if (!patched) patched = { ...next };
      patched[k] = reused;
    }
  }
  return allSame ? prev : ((patched ?? next) as T);
}

/**
 * Structural sharing for arrays: matches items by optional keyFn (or index),
 * reuses unchanged item references, and returns `prev` when the entire array is identical.
 */
export function reuseArrayIfEqual<T>(
  prev: T[],
  next: T[],
  keyFn?: (item: T) => string | number,
  depth = 3,
): T[] {
  if (prev === next) return prev;
  if (prev.length === 0 && next.length === 0) return prev;
  if (next.length === 0 || prev.length === 0) return next;

  let byKey: Map<string | number, T> | undefined;
  if (keyFn) {
    byKey = new Map<string | number, T>();
    for (let i = 0; i < prev.length; i++) {
      const k = keyFn(prev[i]);
      if (!byKey.has(k)) byKey.set(k, prev[i]);
    }
  }

  let allSame = prev.length === next.length;
  let anyReused = false;
  const out = new Array<T>(next.length);

  for (let i = 0; i < next.length; i++) {
    const nextItem = next[i];
    const prevItem = byKey ? byKey.get(keyFn!(nextItem)) : i < prev.length ? prev[i] : undefined;
    const resolved = prevItem !== undefined ? reuseObjectIfEqual(prevItem, nextItem, depth) : nextItem;
    out[i] = resolved;
    if (Object.is(resolved, prevItem)) anyReused = true;
    if (allSame && !Object.is(resolved, prev[i])) allSame = false;
  }

  if (allSame) return prev;
  return anyReused ? out : next;
}

export function sanitizeActiveApps(raw: unknown): ActiveAppsSummary | undefined {
  if (!isPlainObject(raw) || typeof raw.ts !== "number" || !Number.isFinite(raw.ts) || !Array.isArray(raw.apps)) {
    return undefined;
  }
  const apps: ActiveAppsSummary["apps"] = [];
  for (const item of raw.apps) {
    if (!isPlainObject(item)) continue;
    if (typeof item.id !== "string" || !item.id.trim()) continue;
    if (typeof item.label !== "string" || !item.label.trim()) continue;
    if (typeof item.conns !== "number" || !Number.isFinite(item.conns) || item.conns < 0) continue;
    if (item.bytes !== undefined && (typeof item.bytes !== "number" || !Number.isFinite(item.bytes) || item.bytes < 0)) {
      continue;
    }
    apps.push({
      id: item.id,
      label: item.label,
      color: typeof item.color === "string" ? item.color : "",
      conns: item.conns,
      ...(typeof item.bytes === "number" ? { bytes: item.bytes } : {}),
    });
  }
  return { ts: raw.ts, apps };
}

/** An empty list is a fresh observation. Missing or expired summaries are unknown. */
export function activeAppsOf(snap: NetworkSnapshot): ActiveAppsSummary["apps"] | undefined {
  const summary = sanitizeActiveApps(snap.activeApps);
  if (
    !summary ||
    !(summary.ts > 0 && summary.ts <= snap.sampledAt && snap.sampledAt - summary.ts <= ACTIVE_APPS_MAX_AGE_MS)
  ) {
    return undefined;
  }
  return summary.apps.filter((a) => a.conns > 0).slice(0, ACTIVE_APPS_MAX);
}

export interface LiveTelemetryPayload {
  mode: "live";
  compact?: boolean;
  timestamp: number;
  activeApps?: ActiveAppsSummary;
  wanRates?: NetworkSnapshot["wanRates"];
  traffic24h?: NetworkSnapshot["traffic24h"];
  wanHours?: Parameters<typeof observedHours>[1];
  apNodes?: Array<{
    id: string;
    name?: string;
    model?: string;
    location?: string;
    ip?: string;
    mac?: string;
    backhaul?: string;
    backhaulSpeedMbps?: number;
    backhaulSignalDbm?: number;
    channel5g?: string;
    channel24g?: string;
    clients5g?: number;
    clients24g?: number;
    clientsIot?: number;
    clientsWired?: number;
    online?: boolean;
  }>;
  system: {
    remoteGateway?: boolean;
    acState?: string;
    wanBytes24h?: number;
    cpuModel?: string;
    host: string;
    osVersion: string;
    kernelVersion?: string;
    cpuPct?: number;
    cpuCores?: [number, number, number, number];
    memUsedGb?: number;
    memTotalGb?: number;
    uptimeSec?: number;
    tempC?: number;
    cpuPowerW?: number;
    fan?: FanTelemetry;
    fanRpm?: number;
    hardwareIo?: HardwareIOTelemetry;
    load1?: number;
    wanIp?: string;
    wanAddress?: NetworkSnapshot["router"]["wanAddress"];
    wanIsp?: string;
    wanAsn?: string;
    wanCarrierId?: "telecom" | "unicom" | "mobile" | "other";
    wanOnline?: boolean;
    wanLatencyMs?: number;
    wanHopMs?: number;
    conntrackCount?: number;
  };
  ports: Array<{
    id: string;
    role?: "WAN1" | "WAN2" | "LAN";
    status: "up-2.5g" | "up-1g" | "down";
    speedMbps: number;
    duplex: string;
    rxMbps: number;
    txMbps: number;
    crcErrors: number;
    ratesValid?: boolean;
  }>;
  disks: Array<{
    id?: string;
    name?: string;
    model?: string;
    mount: string;
    device: string;
    filesystem?: string;
    role?: string;
    usedGb: number;
    totalGb: number;
    tempC: number;
    healthPct?: number;
    powerOnHours?: number;
    tbwTb?: number;
    readMBs?: number;
    writeMBs?: number;
    state?: string;
  }>;
  clients: Array<{
    mac: string;
    ip: string;
    hostname: string;
    discoveredName?: string;
    discoveredKind?: "printer" | "tv";
    nameSource?: string;
    alias?: string;
    model?: string;
    fixedIp?: boolean;
    cameraStream?: boolean;
    online: boolean;
    iface?: string;
    band?: string;
    ssid?: string;
    uplinkNode?: string;
    apNodeId?: string;
    signalDbm?: number;
    snr?: number;
    linkSpeedMbps?: number;
    rxMbps?: number;
    txMbps?: number;
    totalRxGb?: number;
    totalTxGb?: number;
    uptimeSec?: number;
    conns?: number;
    historyRx?: number[];
    historyTx?: number[];
  }>;
  docker: Array<{
    id: string;
    name: string;
    image: string;
    stack: string;
    status: "running" | "stopped";
    uptime: string;
    ports: string;
    network: string;
    volumes: string[];
    cpuPct?: number;
    memMb?: number;
    memLimitMb?: number;
    role?: string;
    webUrl?: string;
  }>;
  privateDomains?: string[];
  proxyView?: ProxyView;
  mihomo?: {
    rates?: NetworkSnapshot["wanRates"];
    proxyRates?: NetworkSnapshot["wanRates"];
    proxyRatePending?: boolean;
    memorySource?: string;
    selections?: Record<string, string>;
    online: boolean;
    version?: string;
    mode?: string;
    memoryMb?: number;
    connections?: number;
    proxyTrafficGb?: number;
    directTrafficGb?: number;
    proxyRateMbps?: number;
    directRateMbps?: number;
    proxies?: Record<
      string,
      {
        name?: string;
        type?: string;
        now?: string;
        all?: string[];
        alive?: boolean;
        hidden?: boolean;
        history?: Array<{ time?: string; delay?: number }>;
      }
    >;
    flows?: Array<{
      source?: "mihomo" | "gateway";
      controllable?: boolean;
      id: string;
      time: string;
      sourceIp: string;
      host: string;
      port: number;
      network: string;
      rule: string;
      rulePayload: string;
      egress: string;
      isProxy: boolean;
      downloadMb: number;
      uploadMb: number;
    }>;
    domainStats?: Array<{
      domain: string;
      rule: string;
      egress: string;
      isProxy: boolean;
      downGb: number;
      upGb: number;
      connections: number;
    }>;
    ruleProviders?: Array<{
      name: string;
      behavior: string;
      ruleCount: number;
      updatedAt: string;
    }>;
  };
  tailscale?: {
    online: boolean;
    ip?: string;
    subnet?: string;
    version?: string;
    peersOnline?: number;
    directPeers?: number;
    relayPeers?: number;
    rxMbps?: number;
    txMbps?: number;
  };
  services?: Array<{
    id: string;
    name: string;
    running: boolean;
    enabled: boolean;
  }>;
  sqm?: {
    enabled: boolean;
    iface: string;
    downKbps: number;
    upKbps: number;
    qdisc: string;
  };
}

export function canCloseFlow(flow: Pick<LiveFlow, "id" | "source" | "controllable">): boolean {
  return (
    typeof flow.id === "string" &&
    flow.id.length > 0 &&
    !flow.id.startsWith("gw:") &&
    flow.source !== "gateway" &&
    flow.controllable !== false
  );
}

export function inferGatewayIp(reported?: string, subnet?: string): string | undefined {
  if (typeof reported === "string" && reported.trim()) return reported.trim();
  if (typeof window !== "undefined" && typeof window.location?.hostname === "string") {
    const h = window.location.hostname;
    if (/^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(h)) return h;
  }
  if (typeof subnet === "string" && subnet) {
    const m = subnet.match(/^(\d+\.\d+\.\d+)\.\d+\/\d+$/);
    if (m) return `${m[1]}.1`;
  }
  return undefined;
}

export function defaultPortMeta(
  id: string,
  peerName?: string,
  wanOnline?: boolean
): Pick<EthernetPort, "role" | "label" | "connectedTo" | "zone" | "vlanLabel" | "cableNote"> {
  if (id.toLowerCase() === "eth0") {
    return {
      role: "WAN1",
      label: "ETH0 / WAN",
      connectedTo: wanOnline ? tr("上联 WAN (PPPoE)") : undefined,
      zone: "external",
      vlanLabel: "WAN",
      cableNote: undefined,
    };
  }
  return {
    role: "LAN",
    label: `${id.toUpperCase()} / LAN`,
    connectedTo: peerName,
    zone: "internal",
    vlanLabel: "br-lan",
    cableNote: undefined,
  };
}

// Links come only from the site config; these are generic descriptions of well-known containers.
export function inferContainerRole(name: string): string {
  switch (name) {
    case "caddy-tls":
      return tr("HTTPS 自动证书反代 (Cloudflare DNS-01)");
    case "home-assistant":
      return tr("智能家居中枢 (米家 / HomeKit)");
    case "openlist":
      return tr("网盘聚合与 WebDAV (Infuse)");
    default:
      return name;
  }
}

export function inferCountryCode(name: string): string {
  const flagMap: Array<[string, string]> = [
    ["🇺🇸", "US"], ["🇭🇰", "HK"], ["🇯🇵", "JP"], ["🇸🇬", "SG"],
    ["🇹🇼", "TW"], ["🇵🇭", "PH"], ["🇬🇧", "UK"], ["🇩🇪", "DE"],
    ["🇰🇷", "KR"], ["🇨🇦", "CA"], ["🇦🇺", "AU"], ["🇫🇷", "FR"],
    ["🇳🇱", "NL"], ["🇮🇳", "IN"], ["🇹🇷", "TR"], ["🇷🇺", "RU"],
    ["🇨🇳", "TW"],
  ];
  for (const [flag, code] of flagMap) {
    if (name.includes(flag)) return code;
  }
  const upper = name.toUpperCase();
  for (const code of ["US", "HK", "JP", "SG", "TW", "PH", "UK", "DE", "KR", "CA", "AU", "CN"]) {
    if (new RegExp(`(^|[^A-Z])${code}([0-9]|[^A-Z]|$)`).test(upper)) return code;
  }
  if (name.includes("美国") || upper.includes("AMERICA")) return "US";
  if (name.includes("香港")) return "HK";
  if (name.includes("日本")) return "JP";
  if (name.includes("狮城") || name.includes("新加坡")) return "SG";
  if (name.includes("台湾")) return "TW";
  if (name === "DIRECT" || name.includes("直连")) return "CN";
  return "GL";
}

export function createLiveBaseSnapshot(): NetworkSnapshot {
  return {
    freshness: "connecting",
    flowsFreshness: undefined,
    tick: 0,
    sampledAt: 0,
    wanRates: [],
    wanUptime: null,
    wanOnline: false,
    scenario: "normal",
    router: {
      model: "BKHD H31XF-N150",
      cpuModel: "Intel N150 (4C / 4T)",
      osVersion: "OpenWrt",
      kernelVersion: "",
      gatewayIp: inferGatewayIp(),
      uptimeSec: undefined,
      cpuLoadPct: undefined,
      cpuCores: undefined,
      memUsedGb: undefined,
      memTotalGb: undefined,
      tempC: undefined,
      powerWatts: undefined,
      wanActive: "WAN1",
      wan1DownMbps: undefined,
      wan1UpMbps: undefined,
      wan1LatencyMs: undefined,
      wan2LatencyMs: undefined,
      ispName: "WAN (PPPoE)",
      ispPeakMbps: 1000,
      publicState: tr("WAN 未拨号"),
    },
    apNodes: [],
    mihomo: {
      rates: [],
      proxyRates: [],
      path: [],
      online: false,
      version: tr("未启动 (Nikki 已停止)"),
      mode: "direct",
      tunStack: "tproxy / fw4",
      memoryMb: undefined,
      activeConnections: undefined,
      proxyTrafficGb: undefined,
      directTrafficGb: undefined,
      proxyRateMbps: undefined,
      directRateMbps: undefined,
    },
    sqm: {
      enabled: false,
      qdisc: "CAKE (piece_of_cake.qos)",
      downLimitMbps: 0,
      upLimitMbps: 0,
      loadedLatencyDeltaMs: 0,
      hwOffloadDisabled: false,
    },
    dns: {
      mode: "Fake-IP (198.18.0.1/16) + DoH/DoT",
      upstreamCn: "—",
      upstreamGlobal: tr("随 Nikki 代理分流"),
      cacheHitPct: 0,
      avgResolveMs: 0,
      localRecordCount: 4,
    },
    throughputHistory: [],
    ispTimeline: [],
    ports: [],
    clients: [],
    usNodes: [],
    regionPools: [],
    proxyGroups: [],
    domainStats: [],
    ruleProviders: [],
    appTraffic: [],
    flows: [],
    firewallRules: [],
    systemEvents: [],
    adBlock: {
      blockedToday: 0,
      totalQueriesToday: 0,
      recentEvents: [],
    },
    tailscale: {
      online: false,
      version: "--",
      subnet: "",
      peersOnline: undefined,
      directPeers: undefined,
      relayPeers: undefined,
      rxMbps: undefined,
      txMbps: undefined,
    },
    storage: [],
    docker: [],
    plugins: [],
    historyDb: {
      retentionDays: 30,
      sizeMb: 0,
      dnsLogCount: 0,
      flowRecordCount: 0,
      lastVacuum: "--",
    },
    immich: {
      totalPhotos: 0,
      rawFiles: 0,
      videoFiles: 0,
      usedGb: 0,
      lastSyncTime: tr("未启用"),
      syncProgressPct: null,
      history: [],
    },
  };
}

// The system shares the NVMe device with the app volume. Count only data volumes.
export function dataVolumes(storage: StorageDrive[]) {
  return storage.filter((d) => d.id !== "nvme-overlay" && d.mountPoint !== "/overlay" && d.mountPoint !== "/");
}
