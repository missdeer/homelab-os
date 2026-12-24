export type SimScenario =
  | "normal"
  | "burst_1370m"
  | "us5_failover"
  | "dual_wan_failover";

export type MihomoMode = "rule" | "global" | "direct";

export type VendorId =
  | "apple"
  | "xiaomi"
  | "huawei"
  | "microsoft"
  | "sony"
  | "nintendo"
  | "intel"
  | "midea"
  | "toshiba"
  | "tuya"
  | "xgimi"
  | "realtek"
  | "unknown";

export type DeviceKind =
  | "mac-mini"
  | "macbook"
  | "ipad"
  | "watch"
  | "iphone"
  | "apple-tv"
  | "homepod"
  | "router-ap"
  | "mesh-ap"
  | "pc-tower"
  | "printer"
  | "laptop"
  | "ethernet-adapter"
  | "tv"
  | "phone"
  | "phone-xiaomi"
  | "phone-huawei"
  | "phone-samsung"
  | "phone-oppo"
  | "phone-vivo"
  | "phone-pixel"
  | "camera"
  | "projector"
  | "speaker"
  | "speaker-screen"
  | "ceiling-light"
  | "ceiling-fan"
  | "vacuum"
  | "ac"
  | "curtain"
  | "kettle"
  | "water-purifier"
  | "range-hood"
  | "clothes-airer"
  | "towel-warmer"
  | "smart-plug"
  | "washer"
  | "dryer"
  | "refrigerator"
  | "pedestal-fan"
  | "air-purifier"
  | "blender"
  | "wall-switch"
  | "wireless-switch"
  | "light-strip"
  | "downlight"
  | "door-lock"
  | "smart-toilet"
  | "smart-scale"
  | "window-sensor"
  | "water-leak"
  | "temp-sensor"
  | "presence-sensor"
  | "appliance"
  | "smart-hub"
  | "console"
  | "iot";

export type ConnectionType = "wired-2.5g" | "wired-1g" | "wifi-7" | "wifi-6" | "tailscale" | "iot";

export type AccessBand = "wired" | "5g" | "2.4g" | "iot" | "vpn";

export type ProxyPolicy = "rule" | "direct" | "hk" | "jp" | "sg" | "tw" | "us-clean";

export type SecurityZoneId = "internal" | "iot" | "vpn" | "external" | "gateway";

export interface ClientDevice {
  id: string;
  name: string;
  alias?: string;
  hostname: string;
  nameSource?: string;
  model: string;
  mac: string;
  ip: string;
  fixedIp: boolean;
  cameraStream?: boolean;
  localDns: string;
  zone: "internal" | "iot" | "vpn";
  band?: AccessBand;
  ssid?: string;
  experiencePct?: number;
  dnsLatencyMs?: number;
  kind: DeviceKind;
  connection?: ConnectionType;
  uplinkLabel?: string;
  uplinkNodeId?: string;
  signalDbm?: number;
  linkSpeedMbps?: number;
  online: boolean;
  uptimeSec?: number;
  rxMbps?: number;
  txMbps?: number;
  totalRxGb?: number;
  totalTxGb?: number;
  historyRx: number[];
  historyTx?: number[];
  policy: ProxyPolicy;
  internetPaused?: boolean;
  scheduleEnabled?: boolean;
  scheduleWindow?: string;
  topApps: Array<{ appId: string; mb: number }>;
  blockedAdsToday: number;
}

export interface ApRadioNode {
  id: string;
  name: string;
  model: string;
  location: string;
  ip: string;
  mac: string;
  backhaul: string;
  /** Measured backhaul link rate. Absent when the gateway did not report it. */
  backhaulSpeedMbps?: number;
  backhaulSignalDbm?: number;
  channel5g: string;
  channel24g: string;
  clients5g: number;
  clients24g: number;
  clientsIot: number;
  clientsWired: number;
  online: boolean;
}

export type MeshNode = ApRadioNode;

export interface FanTelemetry {
  available: boolean;
  chip: string;
  hwmonName: string;
  rpm: number;
  mode: "auto" | "manual" | "full";
  pwm: number;
  dutyPct: number;
  cpuPeciC: number;
  boardTempC: number;
  vrmTempC: number;
  autoStartC: number;
  autoStopC: number;
  autoRampC: number;
  autoFullC: number;
  autoStartPct: number;
  thermalGuard?: boolean;
}

export type FanCommand = Pick<FanTelemetry, "mode"> &
  Partial<Pick<FanTelemetry, "dutyPct" | "autoStartC" | "autoRampC" | "autoFullC" | "autoStartPct">>;

export interface HardwareUSBDevice {
  bus: number;
  devPath: string;
  portLabel?: string;
  name: string;
  vendorId: string;
  productId: string;
  speedMbps?: number;
  maxPowerMa?: number;
  deviceClass: "storage" | "network" | "modem" | "serial" | "hid" | "other";
  blockDevice?: string;
  readMBs?: number;
  writeMBs?: number;
}

interface USBSlot {
  portLabel: string;
  state: "connected" | "empty" | "unknown";
}
export interface HardwareIOTelemetry {
  usb2Slots: [USBSlot, USBSlot];
  usb3Slots: [USBSlot, USBSlot];
  usbDevices: HardwareUSBDevice[];
  hdmi: "connected" | "disconnected" | "unknown";
  dp: "connected" | "disconnected" | "unknown";
  console: string;
  consoleActive?: boolean;
  diskActiveMBs?: number;
  lanPorts?: Record<string,string>;
}

export interface EthernetPort {
  ratesValid?: boolean;
  id: string;
  role: "WAN1" | "WAN2" | "LAN" | "MGMT";
  label: string;
  connectedTo?: string;
  zone: SecurityZoneId;
  vlanLabel: string;
  status: "up-2.5g" | "up-1g" | "down" | "standby";
  speedMbps: number;
  duplex: "Full" | "Half" | "--";
  rxMbps?: number;
  txMbps?: number;
  crcErrors: number;
  linkFlaps: number;
  cableNote?: string;
}

export interface UsNode {
  id: string;
  name: string;
  provider: string;
  region: string;
  countryCode: string;
  asn: string;
  latencyMs?: number;
  lossPct?: number;
  status: "healthy" | "degraded" | "tripped" | "unknown";
  role: string;
  probeMode: string;
  uptimePct?: number;
  trafficGb: number;
  connections: number;
}

export interface ProxyGroup {
  id: string;
  name: string;
  icon: string;
  selected: string;
  options: string[];
  mode: "select" | "fallback" | "url-test" | "load-balance";
}

export interface RegionPool {
  id: string;
  name: string;
  code: string;
  mode: "smart" | "url-test" | "fallback" | "select" | "load-balance";
  availableCount: number;
  totalCount: number;
  bestNode: string;
  latencyMs?: number;
  status: "healthy" | "degraded" | "tripped" | "unknown";
  note?: string;
}

export interface DomainStat {
  id: string;
  domain: string;
  appId: string;
  country: string;
  countryCode: string;
  asn: string;
  rule: string;
  egress: string;
  isProxy: boolean;
  downGb: number;
  upGb: number;
  connections: number;
  durationMin: number;
  lastSeen: string;
}

export interface RuleProvider {
  id: string;
  name: string;
  behavior: "domain" | "ipcidr" | "classical";
  target: string;
  ruleCount: number;
  hits: number;
  trafficGb: number;
  updatedAt: string;
  enabled: boolean;
}

export interface AppTrafficItem {
  id: string;
  name: string;
  category: "AI" | "Media" | "Dev" | "Social" | "Apple" | "Gaming";
  route: string;
  downloadGb: number;
  uploadGb: number;
  liveMbps: number;
  connections: number;
}

export interface LiveFlow {
  source?: "mihomo" | "gateway";
  controllable?: boolean;
  id: string;
  time: string;
  clientId: string;
  clientName: string;
  clientIp: string;
  destination: string;
  port: number;
  protocol: "TCP/TLS" | "QUIC/UDP" | "DNS/DoH" | "SMB3" | "WG/UDP";
  appId: string;
  ruleMatched: string;
  action: "proxy" | "allow" | "block";
  egress: string;
  rateMbps: number;
  totalMb: number;
}

export interface ZoneFirewallRule {
  id: string;
  src: SecurityZoneId;
  dst: SecurityZoneId;
  name: string;
  action: "allow" | "return-only" | "block";
  nftExpr: string;
  hits: number;
  enabled: boolean;
  description: string;
}

export interface BlockedAdEvent {
  id: string;
  time: string;
  domain: string;
  clientName: string;
  clientIp: string;
  ruleSet: string;
  whitelisted?: boolean;
}

export interface SystemEvent {
  id: string;
  time: string;
  severity: "info" | "warning" | "critical";
  source: "mwan3" | "mihomo" | "fw4" | "dhcp" | "sqm" | "storage" | "wol";
  message: string;
  backendApi: string;
}

export interface StorageDrive {
  id: string;
  name: string;
  model: string;
  busType: "Built-in" | "External";
  interface: "M.2 NVMe" | "Internal SATA 3.0" | "USB 3.0 (nofail)";
  mountPoint: string;
  filesystem: string;
  role: string;
  totalGb: number;
  usedGb: number;
  tempC?: number;
  healthPct?: number;
  powerOnHours?: number;
  tbwTb?: number;
  readMBs?: number;
  writeMBs?: number;
  state: "active" | "standby" | "syncing" | "unknown";
}

export interface RawSyncRun {
  id: string;
  time: string;
  addedFiles: number;
  sizeGb: number;
  durationSec: number;
  checksumOk: boolean;
  target: string;
}

export interface DockerContainer {
  id: string;
  name: string;
  image: string;
  stack: string;
  role: string;
  status: "running" | "stopped" | "restarting";
  cpuPct?: number;
  memMb?: number;
  memLimitMb?: number;
  ports: string;
  webUrl?: string;
  network: string;
  volumes: string[];
  uptime: string;
  updateAvailable?: boolean;
  logs: string[];
}

export interface SystemPlugin {
  id: string;
  name: string;
  pkg: string;
  version: string;
  category: "Routing" | "Proxy" | "VPN" | "Storage" | "Utility";
  summary: string;
  enabled: boolean;
  status: "running" | "standby" | "stopped";
}

export interface IspHealthSlot {
  hourLabel: string;
  status: "healthy" | "minor" | "degraded" | "outage" | "unknown";
  latencyMs?: number;
  wanUsed: "WAN1" | "WAN2";
  samples?: number;
  offlineSamples?: number;
}

export interface RateSample { at: number; up: number; down: number }

/** Applications with live connections, grouped by the gateway from its 2 s connection poll. */
export interface ActiveAppsSummary {
  ts: number;
  apps: Array<{ id: string; label: string; color: string; conns: number; bytes?: number }>;
}

export type SnapshotFreshness = "connecting" | "live" | "paused" | "stale";

export interface NetworkSnapshot {
  freshness: SnapshotFreshness;
  flowsFreshness?: "live" | "stale";
  activeApps?: ActiveAppsSummary;
  sampledAt: number;
  wanRates: RateSample[];
  traffic24h?: { total: number; proxy: number };
  wanUptime: number | null;
  wanOnline: boolean;
  tick: number;
  scenario: SimScenario;
  router: {
    remoteGateway?: boolean;
    acState?: string;
    wanBytes24h?: number;
    model: string;
    cpuModel: string;
    osVersion: string;
    kernelVersion: string;
    gatewayIp?: string;
    uptimeSec?: number;
    cpuLoadPct?: number;
    cpuCores?: [number, number, number, number];
    load1?: number;
    conntrackCount?: number;
    memUsedGb?: number;
    memTotalGb?: number;
    tempC?: number;
    fanRpm?: number;
    fan?: FanTelemetry;
    hardwareIo?: HardwareIOTelemetry;
    cpuPowerW?: number;
    powerWatts?: number;
    wanActive: "WAN1" | "WAN2";
    wanIp?: string;
    wanAddress?: {
      ipv6Prefix?: string;
      since: number;
      redials: number;
      ipv4Changes: number;
      prefixChanges: number;
    };
    wan1DownMbps?: number;
    wan1UpMbps?: number;
    wan1LatencyMs?: number;
    /** Router to the carrier gateway, absent when it does not answer */
    carrierHopMs?: number;
    wan2LatencyMs?: number;
    ispName: string;
    ispDisplay?: string;
    ispAsn?: string;
    ispCarrierId?: "telecom" | "unicom" | "mobile" | "other";
    ispPeakMbps?: number;
    publicState: string;
  };
  apNodes: ApRadioNode[];
  mihomo: {
    rates: RateSample[];
    proxyRates: RateSample[];
    proxyRatePending?: boolean;
    path: string[];
    memorySource?: string;
    online: boolean;
    version: string;
    mode: MihomoMode;
    tunStack: string;
    memoryMb?: number;
    activeConnections?: number;
    proxyTrafficGb?: number;
    directTrafficGb?: number;
    proxyRateMbps?: number;
    directRateMbps?: number;
  };
  sqm: {
    enabled: boolean;
    qdisc: "CAKE (piece_of_cake.qos)";
    downLimitMbps: number;
    upLimitMbps: number;
    /** Only set from a real bufferbloat test. */
    bufferbloatGrade?: "A+" | "B" | "C";
    loadedLatencyDeltaMs: number;
    hwOffloadDisabled: boolean;
  };
  dns: {
    mode: "Fake-IP (198.18.0.1/16) + DoH/DoT";
    upstreamCn: string;
    upstreamGlobal: string;
    cacheHitPct: number;
    avgResolveMs: number;
    localRecordCount: number;
  };
  throughputHistory: Array<{
    time: string;
    downMbps: number;
    upMbps: number;
    latencyMs?: number;
    proxyMbps?: number;
    directMbps?: number;
  }>;
  ispTimeline: IspHealthSlot[];
  ports: EthernetPort[];
  clients: ClientDevice[];
  usNodes: UsNode[];
  regionPools: RegionPool[];
  proxyGroups: ProxyGroup[];
  domainStats: DomainStat[];
  ruleProviders: RuleProvider[];
  appTraffic: AppTrafficItem[];
  flows: LiveFlow[];
  firewallRules: ZoneFirewallRule[];
  systemEvents: SystemEvent[];
  adBlock: {
    blockedToday: number;
    totalQueriesToday: number;
    recentEvents: BlockedAdEvent[];
  };
  tailscale: {
    online: boolean;
    version: string;
    subnet: string;
    peersOnline?: number;
    directPeers?: number;
    relayPeers?: number;
    rxMbps?: number;
    txMbps?: number;
  };
  storage: StorageDrive[];
  docker: DockerContainer[];
  plugins: SystemPlugin[];
  historyDb: {
    retentionDays: 7 | 30 | 90 | 365;
    sizeMb: number;
    dnsLogCount: number;
    flowRecordCount: number;
    lastVacuum: string;
  };
  immich: {
    totalPhotos: number;
    rawFiles: number;
    videoFiles: number;
    usedGb: number;
    lastSyncTime: string;
    syncProgressPct: number | null;
    history: RawSyncRun[];
  };
}
