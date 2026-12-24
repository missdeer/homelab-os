import { tr } from "../../i18n/index.ts";
import type {
  AccessBand,
  ApRadioNode,
  ClientDevice,
  ConnectionType,
  DeviceKind,
  EthernetPort,
  NetworkSnapshot,
} from "../../types/network.ts";
import { resolveMacVendor } from "../../data/ouiDatabase.ts";
import {
  cleanStr,
  defaultPortMeta,
  finiteNum,
  reuseArrayIfEqual,
  type LiveTelemetryPayload,
} from "./baseSnapshot.ts";

const BT_RULES: Array<[RegExp, DeviceKind]> = [
  [/马桶|toilet/, "smart-toilet"],
  [/门锁|\.lock\.|lock\./, "door-lock"],
  [/体脂秤|体重秤|scale/, "smart-scale"],
  [/水浸|漏水|flood/, "water-leak"],
  [/门窗|窗户感应|门磁|magnet|dw2/, "window-sensor"],
  [/温湿度|sensor_ht|thermometer|miaomiaoce/, "temp-sensor"],
  [/人在|人体|感应器|occupy|presence|motion/, "presence-sensor"],
  [/灯带|w00a|nomain|strip/, "light-strip"],
  [/筒灯|射灯|light\.light3|dsplmp/, "downlight"],
  [/吸顶灯|ceil/, "ceiling-light"],
  [/无线开关|无线双开|\.remote\./, "wireless-switch"],
  [/开关|单开|双开|三开|控制器|\.switch\./, "wall-switch"],
  [/插座|蚊香|\.plug\./, "smart-plug"],
  [/空调|\.airc\./, "ac"],
  [/窗帘|窗纱|\.curtain\./, "curtain"],
  [/灯|\.light\./, "downlight"],
];

export function inferBluetoothKind(d: {
  alias?: string;
  name?: string;
  model?: string;
  did?: string;
}): DeviceKind {
  const s = `${d.alias || ""} ${d.name || ""} ${d.model || ""}`.toLowerCase();
  for (const [re, kind] of BT_RULES) {
    if (re.test(s)) return kind;
  }
  return "smart-hub";
}

export function inferDeviceKind(name: string, hostname = "", mac = "", ip = ""): DeviceKind {
  return inferDeviceProfile(name, hostname, mac, ip).kind;
}

const IOT_SENSOR_RULES: Array<[RegExp, DeviceKind, string]> = [
  [/门锁|\.lock\./, "door-lock", tr("小米智能门锁")],
  [/马桶|toilet/, "smart-toilet", tr("智能马桶")],
  [/体脂秤|scale/, "smart-scale", tr("米家体脂秤")],
  [/水浸|flood/, "water-leak", tr("水浸卫士")],
  [/温湿度|sensor_ht/, "temp-sensor", tr("智能温湿度计")],
  [/人在|occupy|presence/, "presence-sensor", tr("人在传感器")],
  [/门窗|窗户感应|magnet/, "window-sensor", tr("门窗感应器")],
  [/灯带|strip/, "light-strip", tr("智能灯带")],
  [/筒灯|射灯/, "downlight", tr("智能筒灯")],
  [/无线开关|无线双开|\.remote\./, "wireless-switch", tr("无线开关")],
  [/墙面开关|单开|双开|三开|\.switch\./, "wall-switch", tr("智能开关")],
];

export function inferDeviceProfile(
  name: string,
  hostname: string,
  mac: string,
  _ip: string
): { kind: DeviceKind; zone: "internal" | "iot"; model: string; smartName?: string } {
  const s = `${name} ${hostname}`.toLowerCase();
  const macUp = mac.toUpperCase();
  const oui = resolveMacVendor(mac);

  // Generic router / Mesh / AP matcher (never hardcoded home model or IP)
  if (/\bmesh\b|mesh[-_\s]?(?:ap|node)/.test(s)) {
    return { kind: "mesh-ap", zone: "internal", model: tr("无线 Mesh 节点") };
  }
  if (/\b(?:router|ap|miwifi)\b|无线\s*ap/.test(s)) {
    return { kind: "router-ap", zone: "internal", model: tr("无线 AP") };
  }

  // Specific appliances before vendor and general text hints
  if (/打印机|\bprinter\b|laserjet|deskjet/.test(s)) return { kind: "printer", zone: "internal", model: tr("打印机") };
  if (/\btl-ipc\d/.test(s)) {
    return { kind: "camera", zone: "iot", model: tr("TP-LINK 安防摄像头") };
  }
  const appliance = (kind: DeviceKind, model: string) => ({ kind, zone: "iot" as const, model, smartName: model });
  if (/\bmidea[._-]dc(?=[._\s-]|$)/.test(s)) return appliance("dryer", tr("美的干衣机"));
  if (/\bmidea[._-]db(?=[._\s-]|$)/.test(s)) return appliance("washer", tr("美的滚筒洗衣机"));
  if (/\bmidea[._-]ac(?=[._\s-]|$)/.test(s)) return appliance("ac", tr("美的智能空调"));
  if (/\btoshiba[._-]ca(?=[._\s-]|$)/.test(s)) return appliance("refrigerator", tr("东芝冰箱"));
  if (/晾衣|airer/.test(s)) return appliance("clothes-airer", tr("米家智能晾衣机"));
  if (/毛巾架|tow_w/.test(s)) return appliance("towel-warmer", tr("智能电热毛巾架"));
  if (/干衣机|烘干机|\bdryer\b/.test(s)) return appliance("dryer", /midea|美的/.test(s) ? tr("美的干衣机") : tr("干衣机"));
  if (/洗衣机|\bwasher\b/.test(s)) return appliance("washer", /midea|美的/.test(s) ? tr("美的滚筒洗衣机") : tr("洗衣机"));
  if (/冰箱|refrigerator|fridge/.test(s)) return appliance("refrigerator", /toshiba|东芝/.test(s) ? tr("东芝冰箱") : tr("冰箱"));
  if (/空调|air[._-]?conditioner/.test(s)) return appliance("ac", /midea|美的/.test(s) ? tr("美的智能空调") : tr("空调"));
  if (/风扇灯|吊扇|[._-]cfan/.test(s)) return appliance("ceiling-fan", tr("米家智能吊扇灯"));
  if (/落地扇|风扇|\bfan\b|[._-]fan[._-]/.test(s)) return appliance("pedestal-fan", tr("智能风扇"));
  if (/净化器|airp(?:uri|[._-])|air[ -]purifier/.test(s)) return appliance("air-purifier", tr("空气净化器"));
  if (/榨汁|破壁机|juicer|blender/.test(s)) return appliance("blender", s.includes("榨汁") ? tr("榨汁机") : tr("破壁机"));

  if (/有线网卡|以太网卡|ethernet adapter/.test(s) || (oui.vendorId === "realtek" && s.includes("usb"))) {
    return { kind: "ethernet-adapter", zone: "internal", model: oui.vendorName };
  }
  // Apple & Personal Computers
  if (/macbook|mbp/.test(s)) return { kind: "macbook", zone: "internal", model: "Apple MacBook Pro" };
  if (/mac-mini|macmini|mac studio|imac/.test(s)) return { kind: "mac-mini", zone: "internal", model: oui.vendorName };
  if (s.includes("ipad")) return { kind: "ipad", zone: "internal", model: "Apple iPad" };
  if (s.includes("watch")) return { kind: "watch", zone: "internal", model: "Apple Watch" };
  if (s.includes("homepod")) return { kind: "homepod", zone: "internal", model: "Apple HomePod" };
  if (/apple[ -]?tv/.test(s)) return { kind: "apple-tv", zone: "internal", model: "Apple TV 4K" };
  if (/电视|mitv|\btv\b|smarttv/.test(s)) {
    return { kind: "tv", zone: "internal", model: /小米|mitv|xiaomi/.test(s) ? tr("小米智能电视") : tr("智能电视") };
  }
  if (/笔记本|laptop|notebook|thinkpad|lenovo|联想|小新|yoga|ideapad|matebook|surface/.test(s)) {
    const model = /lenovo|联想|thinkpad|小新|yoga|ideapad/.test(s)
      ? tr("联想笔记本电脑")
      : s.includes("windows")
        ? tr("Windows 笔记本")
        : tr("笔记本电脑");
    return { kind: "laptop", zone: "internal", model };
  }
  if (s.includes("iphone")) return { kind: "iphone", zone: "internal", model: "Apple iPhone" };

  // Smartphones & Consoles
  if (/redmi|小米 1|xiaomi[- ]1|poco|mix/.test(s)) return { kind: "phone-xiaomi", zone: "internal", model: tr("小米 / Redmi 手机") };
  if (/huawei|mate[- ]|pura|nova|honor/.test(s) || oui.vendorId === "huawei") {
    return { kind: "phone-huawei", zone: "internal", model: tr("华为 / 荣耀手机") };
  }
  if (/samsung|galaxy|sm-s|sm-g/.test(s)) return { kind: "phone-samsung", zone: "internal", model: "Samsung Galaxy" };
  if (/oppo|oneplus|realme|find x/.test(s)) return { kind: "phone-oppo", zone: "internal", model: tr("OPPO / 一加手机") };
  if (/vivo|iqoo/.test(s)) return { kind: "phone-vivo", zone: "internal", model: tr("vivo / iQOO 手机") };
  if (s.includes("pixel")) return { kind: "phone-pixel", zone: "internal", model: "Google Pixel" };
  if (/android|phone|手机/.test(s)) return { kind: "phone", zone: "internal", model: tr("{0} 智能手机", oui.shortName) };
  if (/playstation|ps5|nintendo|switch|xbox/.test(s) || oui.vendorId === "sony" || oui.vendorId === "nintendo") {
    return { kind: "console", zone: "internal", model: tr("{0} 游戏主机", oui.shortName) };
  }

  // Smart home equipment
  if (/xgimi|极米|投影/.test(s) || macUp.startsWith("38:54:39")) {
    return { kind: "projector", zone: "internal", model: tr("极米智能投影仪"), smartName: tr("极米投影仪") };
  }
  if (/camera|chuangmi|摄像|华来|监控/.test(s) || macUp.startsWith("CC:D8:43")) {
    return {
      kind: "camera",
      zone: "iot",
      model: s.includes("华来") ? tr("华来智能摄像机") : macUp.startsWith("CC:D8:43") ? tr("米家智能摄像机") : tr("智能摄像机"),
      smartName: macUp.startsWith("CC:D8:43") ? tr("米家智能摄像机") : tr("创米小白摄像头"),
    };
  }
  if (/lx04|86v1|触屏音箱|智能屏|家庭屏|homehub|echo show/.test(s)) {
    return { kind: "speaker-screen", zone: "iot", model: /86v1|智能屏/.test(s) ? tr("小爱智能家庭屏") : tr("小爱触屏音箱") };
  }
  if (/miaisoundbox|小爱|音箱|speaker/.test(s)) {
    return { kind: "speaker", zone: "iot", model: /oh2p|pro/.test(s) ? tr("小米小爱音箱 Pro") : tr("小米小爱音箱") };
  }
  if (/yeelink|吸顶灯|ceil/.test(s)) return { kind: "ceiling-light", zone: "iot", model: tr("Yeelight 易来吸顶灯"), smartName: tr("易来吸顶灯") };
  if (/roborock|vacuum|扫地/.test(s)) return { kind: "vacuum", zone: "iot", model: tr("石头扫地机器人"), smartName: tr("石头扫地机器人") };
  if (/curtain|窗帘/.test(s)) return { kind: "curtain", zone: "iot", model: /lumi|aqara/.test(s) ? tr("Aqara 绿米智能窗帘") : tr("米家智能窗帘") };
  if (/kettle|水壶/.test(s)) return { kind: "kettle", zone: "iot", model: s.includes("yunmi") ? tr("云米智能电水壶") : tr("米家恒温电水壶") };
  if (/waterpuri|净水器/.test(s)) return { kind: "water-purifier", zone: "iot", model: tr("云米智能净水器") };
  if (/hood|油烟机/.test(s)) return { kind: "range-hood", zone: "iot", model: tr("米家智能油烟机") };
  if (/plug|插座/.test(s)) return { kind: "smart-plug", zone: "iot", model: tr("米家智能计量插座") };
  if (/midea|toshiba|美的|东芝/.test(s) || oui.vendorId === "midea" || oui.vendorId === "toshiba") {
    return { kind: "appliance", zone: "iot", model: oui.vendorName };
  }
  for (const [re, kind, model] of IOT_SENSOR_RULES) {
    if (re.test(s)) return { kind, zone: "iot", model };
  }
  if (/hub|网关/.test(s)) return { kind: "smart-hub", zone: "iot", model: tr("智能家居网关") };
  if (/涂鸦|tuya/.test(s) || oui.vendorId === "tuya") return { kind: "iot", zone: "iot", model: tr("涂鸦智能家居设备") };
  if (s.includes("mibt") || oui.shortName === "Mijia" || oui.shortName === "Yeelight" || oui.shortName === "Aqara") {
    return { kind: "iot", zone: "iot", model: oui.vendorName };
  }
  if (oui.vendorId === "apple") return { kind: "iphone", zone: "internal", model: oui.vendorName };
  return { kind: "pc-tower", zone: "internal", model: oui.vendorName };
}

function formatPortBackhaul(portId: string, speedMbps: number): string {
  const rate =
    speedMbps >= 1000
      ? `${speedMbps % 1000 === 0 ? speedMbps / 1000 : (speedMbps / 1000).toFixed(1)}G`
      : `${speedMbps}M`;
  return `${portId.toUpperCase()} ${rate}`;
}

function nextRateHistory(
  online: boolean,
  rate: number | undefined,
  sameSample: boolean,
  prevOnline: boolean | undefined,
  prevHist: number[] | undefined,
  rawHist: number[] | undefined
): number[] {
  if (!online || rate == null) return prevHist && prevHist.length === 0 ? prevHist : [];
  if (prevOnline && sameSample) return prevHist ?? [];
  if (prevOnline && prevHist && prevHist.length > 0) return [...prevHist.slice(-29), rate];
  if (Array.isArray(rawHist) && rawHist.length > 0) {
    const clean = rawHist.filter((n) => typeof n === "number" && Number.isFinite(n));
    if (clean.length > 0) return [...clean.slice(-29), rate];
  }
  return [rate];
}

export function normalizeClients(
  base: NetworkSnapshot,
  live: LiveTelemetryPayload
): ClientDevice[] {
  const previousByMac = new Map(base.clients.map((client) => [client.mac, client]));
  const rawApNodes = Array.isArray(live.apNodes) ? live.apNodes : [];
  const controllerAPs = new Map(rawApNodes.filter(n => live.system?.acState === "online" && cleanStr(n?.mac))
    .map(n => [cleanStr(n.mac).toUpperCase(), n]));
  const apNameById = new Map(
    rawApNodes
      .filter((n) => n && typeof n === "object" && typeof n.id === "string" && n.id.trim())
      .map((n) => [n.id.trim(), cleanStr(n.name) || n.id.trim()])
  );

  const rawClients = Array.isArray(live.clients) ? live.clients : [];
  const nextClients: ClientDevice[] = [];
  const sameSample = finiteNum(live.timestamp) === base.sampledAt;

  for (const c of rawClients) {
    if (!c || typeof c !== "object" || typeof c.mac !== "string") continue;
    const macTrim = c.mac.trim();
    if (!macTrim) continue;
    const mac = macTrim.toUpperCase();
    const ip = cleanStr(c.ip);
    const hostname = typeof c.hostname === "string" ? c.hostname : "";
    const alias = typeof c.alias === "string" && c.alias ? c.alias : undefined;
    const ap = controllerAPs.get(mac);
    const model = cleanStr(c.model) || cleanStr(ap?.model);
    const discovered = cleanStr(c.discoveredName);
    const rawDisplay = alias || discovered || hostname || ip;
    let inferred = inferDeviceProfile(model || rawDisplay, model ? "" : hostname, mac, ip);
    if (model && ["pc-tower", "iot", "appliance"].includes(inferred.kind)) {
      const fallback = inferDeviceProfile(rawDisplay, hostname, mac, ip);
      if (fallback.kind !== "pc-tower") inferred = fallback;
    }
    if (c.discoveredKind === "printer" || c.discoveredKind === "tv") {
      inferred = { kind: c.discoveredKind, zone: "internal", model: c.discoveredKind === "printer" ? tr("打印机") : tr("智能电视") };
    }
    if (c.cameraStream && inferred.kind !== "camera") {
      inferred = { kind: "camera", zone: "iot", model: tr("智能摄像机") };
    }
    const displayName =
      alias || cleanStr(ap?.name) || discovered || (hostname && hostname !== ip ? hostname : inferred.smartName || ip || model || mac);

    const online = Boolean(c.online || ap?.online);
    const uplinkNodeId = cleanStr(c.uplinkNode) || undefined;
    const signalDbm = typeof c.signalDbm === "number" && Number.isFinite(c.signalDbm) && c.signalDbm < 0 ? c.signalDbm : undefined;
    // The remote gateway leaves the band empty for LAN clients outside the controller's station list.
    const wiredByExclusion = live.system?.remoteGateway && live.system.acState === "online" && online &&
      !c.band && !c.ssid && !uplinkNodeId && signalDbm === undefined;
    const band: AccessBand | undefined =
      c.band === "wired" || c.band === "5g" || c.band === "2.4g" || c.band === "iot" || c.band === "vpn"
        ? c.band
        : wiredByExclusion ? "wired" : undefined;
    const linkSpeed = finiteNum(c.linkSpeedMbps);
    const connection: ConnectionType | undefined =
      band === "wired"
        ? linkSpeed !== undefined && linkSpeed >= 2000
          ? "wired-2.5g"
          : "wired-1g"
        : band === "iot"
          ? "iot"
          : band === "5g"
            ? "wifi-7"
            : band === "2.4g"
              ? "wifi-6"
              : band === "vpn"
                ? "tailscale"
                : undefined;

    const realSnr = typeof c.snr === "number" && Number.isFinite(c.snr) && c.snr > 0 ? c.snr : undefined;
    const previous = previousByMac.get(mac);
    const experiencePct = !online
      ? undefined
      : realSnr !== undefined
        ? realSnr >= 30
          ? 100
          : realSnr >= 25
            ? 96
            : realSnr >= 20
              ? 90
              : realSnr >= 15
                ? 82
                : 72
        : undefined;

    const resolvedUplinkLabel =
      uplinkNodeId === "router"
        ? tr("主路由有线")
        : uplinkNodeId
          ? apNameById.get(uplinkNodeId) ?? uplinkNodeId
          : undefined;
    const rxMbps = live.system?.remoteGateway ? undefined : finiteNum(c.rxMbps);
    const txMbps = live.system?.remoteGateway ? undefined : finiteNum(c.txMbps);
    const uptimeSec = finiteNum(c.uptimeSec);
    // Totals come from the AP. The gateway sends 0 for a wired device: not measured, not zero.
    const apTotals = !live.system?.remoteGateway && (c.band !== "wired" || Boolean(c.totalRxGb || c.totalTxGb));

    nextClients.push({
      id: mac.toLowerCase().replace(/:/g, "-"),
      name: displayName,
      nameSource: !alias && cleanStr(ap?.name) ? "AC" : c.nameSource === "manual" ? tr("手动别名") : c.nameSource,
      alias,
      hostname: hostname || ip,
      model: model || inferred.model,
      mac,
      ip,
      fixedIp: Boolean(c.fixedIp),
      cameraStream: c.cameraStream === true,
      localDns: hostname && hostname !== ip ? `${hostname.toLowerCase()}.lan` : "--",
      zone: band === "iot" || inferred.zone === "iot" ? "iot" : "internal",
      band,
      ssid: typeof c.ssid === "string" && c.ssid ? c.ssid : undefined,
      experiencePct,
      dnsLatencyMs: undefined,
      signalDbm,
      kind: ap ? "router-ap" : inferred.kind,
      connection: live.system?.remoteGateway ? undefined : connection,
      uplinkLabel: resolvedUplinkLabel,
      uplinkNodeId,
      linkSpeedMbps: linkSpeed !== undefined && linkSpeed > 0 ? linkSpeed : undefined,
      online,
      uptimeSec: uptimeSec !== undefined && uptimeSec > 0 ? uptimeSec : undefined,
      rxMbps,
      txMbps,
      totalRxGb: apTotals ? finiteNum(c.totalRxGb) : undefined,
      totalTxGb: apTotals ? finiteNum(c.totalTxGb) : undefined,
      historyRx: nextRateHistory(online, rxMbps, sameSample, previous?.online, previous?.historyRx, c.historyRx),
      historyTx: nextRateHistory(online, txMbps, sameSample, previous?.online, previous?.historyTx, c.historyTx),
      policy: "rule",
      topApps: previous?.topApps && previous.topApps.length === 0 ? previous.topApps : [],
      blockedAdsToday: 0,
    });
  }

  return reuseArrayIfEqual(base.clients, nextClients, (c) => c.mac);
}

export function normalizePorts(
  live: LiveTelemetryPayload,
  nextClients: ClientDevice[],
  lanPortsMap: Record<string, string>
): EthernetPort[] {
  const clientsByPort = new Map<string, ClientDevice[]>();
  for (const client of nextClients) {
    const portId = lanPortsMap[client.mac.toLowerCase()];
    if (!portId) continue;
    const key = portId.toLowerCase();
    const list = clientsByPort.get(key) ?? [];
    list.push(client);
    clientsByPort.set(key, list);
  }
  const inferPortPeer = (portId: string): string | undefined => {
    const attached = clientsByPort.get(portId.toLowerCase()) ?? [];
    if (attached.length === 0) return undefined;
    const apPeer = attached.find((c) => c.kind === "router-ap" || c.kind === "mesh-ap");
    if (apPeer) return apPeer.name;
    if (attached.length === 1) return attached[0].name;
    return tr("{0} 等 {1} 台", attached[0].name, attached.length);
  };

  const rawPorts = Array.isArray(live.ports) ? live.ports : [];
  const wanOnline = live.system?.wanOnline === true;
  const out: EthernetPort[] = [];

  for (const lp of rawPorts) {
    if (!lp || typeof lp !== "object" || typeof lp.id !== "string") continue;
    const idTrim = lp.id.trim();
    if (!idTrim) continue;
    const status = lp.status === "up-2.5g" || lp.status === "up-1g" || lp.status === "down" ? lp.status : "down";
    const peerName = status !== "down" ? inferPortPeer(idTrim) : undefined;
    const meta = live.system?.remoteGateway && lp.role ? {
      role: lp.role, label: lp.role, connectedTo: peerName, vlanLabel: lp.role,
      zone: lp.role === "LAN" ? "internal" as const : "external" as const,
    } : defaultPortMeta(idTrim, peerName, wanOnline);
    const duplex = lp.duplex === "Full" || lp.duplex === "Half" ? lp.duplex : "--";
    const speedNum = finiteNum(lp.speedMbps);
    const crcNum = finiteNum(lp.crcErrors);
    out.push({
      id: live.system?.remoteGateway ? idTrim : idTrim.toUpperCase(),
      ...meta,
      status,
      speedMbps: speedNum !== undefined ? speedNum : 0,
      duplex,
      rxMbps: lp.ratesValid === false ? undefined : finiteNum(lp.rxMbps),
      txMbps: lp.ratesValid === false ? undefined : finiteNum(lp.txMbps),
      crcErrors: crcNum !== undefined ? crcNum : 0,
      ratesValid: lp.ratesValid,
      linkFlaps: 0,
    });
  }
  return out;
}

export function buildDynamicApNodes(
  live: LiveTelemetryPayload,
  nextClients: ClientDevice[],
  lanPortsMap: Record<string, string>
): ApRadioNode[] {
  const clientsByUplink = new Map<string, ClientDevice[]>();
  for (const c of nextClients) {
    if (!c.online || c.kind === "router-ap" || c.kind === "mesh-ap") continue;
    const up = c.uplinkNodeId;
    if (!up || up === "router") continue;
    const list = clientsByUplink.get(up) ?? [];
    list.push(c);
    clientsByUplink.set(up, list);
  }

  const countBands = (attached: ClientDevice[]) => ({
    clients5g: attached.filter((c) => c.band === "5g").length,
    clients24g: attached.filter((c) => c.band === "2.4g").length,
    clientsIot: attached.filter((c) => c.band === "iot").length,
    clientsWired: attached.filter((c) => c.band === "wired").length,
  });

  const validApNodes = Array.isArray(live.apNodes)
    ? live.apNodes.filter((raw) => raw && typeof raw === "object" && typeof raw.id === "string" && raw.id.trim().length > 0)
    : [];

  if (validApNodes.length > 0) {
    return validApNodes.map((raw) => {
      const id = raw.id.trim();
      const attached = clientsByUplink.get(id) ?? [];
      const counts = countBands(attached);
      const speed = finiteNum(raw.backhaulSpeedMbps);
      const rssi = finiteNum(raw.backhaulSignalDbm);
      return {
        id,
        name: cleanStr(raw.name) || id,
        model: cleanStr(raw.model),
        location: cleanStr(raw.location),
        ip: cleanStr(raw.ip),
        mac: cleanStr(raw.mac),
        backhaul: cleanStr(raw.backhaul),
        backhaulSpeedMbps: speed != null && speed > 0 ? speed : undefined,
        backhaulSignalDbm: rssi != null && rssi < 0 ? rssi : undefined,
        channel5g: cleanStr(raw.channel5g),
        channel24g: cleanStr(raw.channel24g),
        clients5g: finiteNum(raw.clients5g) ?? counts.clients5g,
        clients24g: finiteNum(raw.clients24g) ?? counts.clients24g,
        clientsIot: finiteNum(raw.clientsIot) ?? counts.clientsIot,
        clientsWired: finiteNum(raw.clientsWired) ?? counts.clientsWired,
        online: typeof raw.online === "boolean" ? raw.online : attached.length > 0,
      };
    });
  }

  const rawClients = Array.isArray(live.clients) ? live.clients : [];
  const rawClientByMac = new Map(
    rawClients
      .filter((c) => c && typeof c === "object" && typeof c.mac === "string" && c.mac.trim())
      .map((c) => [c.mac.trim().toUpperCase(), c])
  );
  const rawPorts = Array.isArray(live.ports) ? live.ports : [];
  const portById = new Map(
    rawPorts
      .filter((p) => p && typeof p === "object" && typeof p.id === "string" && p.id.trim())
      .map((p) => [p.id.trim().toLowerCase(), p])
  );
  const apClients = nextClients.filter((c) => c.kind === "router-ap" || c.kind === "mesh-ap");

  const matchedUplinks = new Set<string>();
  const nodes: ApRadioNode[] = [];

  for (const ap of apClients) {
    const rawAp = rawClientByMac.get(ap.mac);
    const nodeId =
      typeof rawAp?.apNodeId === "string" && rawAp.apNodeId.trim() ? rawAp.apNodeId.trim() : ap.id;

    matchedUplinks.add(nodeId);
    const attached = clientsByUplink.get(nodeId) ?? [];
    const counts = countBands(attached);

    const attachedPortId = lanPortsMap[ap.mac.toLowerCase()];
    const attachedPort = attachedPortId ? portById.get(attachedPortId.toLowerCase()) : undefined;
    const rawPortSpeed = finiteNum(attachedPort?.speedMbps);
    const portSpeed =
      attachedPort && attachedPort.status !== "down" && rawPortSpeed !== undefined && rawPortSpeed > 0
        ? rawPortSpeed
        : undefined;
    const rawLink = finiteNum(rawAp?.linkSpeedMbps);
    const backhaulSpeedMbps = portSpeed ?? (rawLink != null && rawLink > 0 ? rawLink : undefined);
    const backhaul = attachedPort && portSpeed ? formatPortBackhaul(attachedPort.id, portSpeed) : "";

    nodes.push({
      id: nodeId,
      name: ap.name,
      model: ap.model,
      location: "",
      ip: ap.ip,
      mac: ap.mac,
      backhaul,
      backhaulSpeedMbps,
      backhaulSignalDbm: ap.signalDbm,
      channel5g: "",
      channel24g: "",
      ...counts,
      online: ap.online,
    });
  }

  for (const [uplinkId, attached] of clientsByUplink.entries()) {
    if (matchedUplinks.has(uplinkId)) continue;
    const counts = countBands(attached);
    nodes.push({
      id: uplinkId,
      name: uplinkId,
      model: "",
      location: "",
      ip: "",
      mac: "",
      backhaul: "",
      backhaulSpeedMbps: undefined,
      backhaulSignalDbm: undefined,
      channel5g: "",
      channel24g: "",
      ...counts,
      online: attached.length > 0,
    });
  }

  return nodes;
}
