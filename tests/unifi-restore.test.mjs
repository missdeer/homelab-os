import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { createLiveBaseSnapshot, mergeLiveTelemetry, fetchOverviewRadios } from "../src/engine/liveAdapter.ts";

let vite;
const preferences = new Map();
const component = name => vite.ssrLoadModule("/src/components/" + name + ".tsx");
const render = (type, props) => renderToStaticMarkup(createElement(type, props));
const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("remote clients outside the two Wi-Fi bands count as wired only with a working controller", () => {
  const clients = ["5g", "2.4g", "iot", "", undefined, "wired", ""].map((band, i) => ({
    mac: `02:00:00:00:00:0${i + 1}`, band, online: i < 5,
  }));
  const system = { remoteGateway: true, acState: "online" };
  const snap = mergeLiveTelemetry(createLiveBaseSnapshot(), { system, clients });
  const online = snap.clients.filter(c => c.online);
  const wired = online.filter(c => c.band === "wired");
  assert.equal(wired.length, online.length - online.filter(c => c.band === "5g").length - online.filter(c => ["2.4g", "iot"].includes(c.band)).length);
  assert.deepEqual(wired.map(c => c.mac), [clients[3].mac, clients[4].mac]);
  assert.ok(wired.every(c => c.uplinkNodeId == null && c.linkSpeedMbps == null && c.connection == null));
  assert.equal(snap.clients[6].band, undefined);
  for (const state of [{}, { ...system, acState: "unavailable" }, { remoteGateway: true }]) {
    assert.equal(mergeLiveTelemetry(snap, { system: state, clients }).clients[3].band, undefined);
  }
  const other = [{ ...clients[3], ssid: "Lab" }, { ...clients[4], band: "vpn" }];
  assert.deepEqual(mergeLiveTelemetry(snap, { system, clients: other }).clients.map(c => c.band), [undefined, "vpn"]);
});

test("discovery preserves DHCP, configured names, device icons and access flags", () => {
  const raw = { mac: "02:00:00:00:00:11", ip: "192.0.2.11", hostname: "prn", discoveredName: "Studio", nameSource: "mDNS", discoveredKind: "printer", model: "Laser 5" };
  const clients = [raw, { ...raw, mac: "02:00:00:00:00:12", alias: "Office", nameSource: "macip.txt" }];
  const [auto, bound] = mergeLiveTelemetry(createLiveBaseSnapshot(), { clients }).clients;
  assert.deepEqual([auto.name, auto.nameSource, auto.kind, auto.model, auto.hostname], ["Studio", "mDNS", "printer", "Laser 5", "prn"]);
  assert.deepEqual([auto.alias, auto.fixedIp, auto.cameraStream], [undefined, false, false]);
  assert.deepEqual([bound.name, bound.nameSource], ["Office", "macip.txt"]);
});

test("TP-LINK cameras have camera icons and only configured streams are viewable", () => {
  const clients = [
    { mac: "02:00:00:00:00:21", alias: "TL-IPC40C-Focus 1.0" },
    { mac: "02:00:00:00:00:22", alias: "Hall", cameraStream: true },
  ];
  const snap = mergeLiveTelemetry(createLiveBaseSnapshot(), { clients });
  assert.deepEqual(snap.clients.map(c => [c.kind, c.cameraStream]), [["camera", false], ["camera", true]]);
});

test.before(async () => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { getItem: key => preferences.get(key) ?? null },
  });
  vite = await createServer({
    configFile: false, appType: "custom", optimizeDeps: { noDiscovery: true }, esbuild: { jsx: "automatic" },
    plugins: [{
      name: "render-phone-layout",
      transform(_, id) {
        if (id.endsWith("/hooks/useCompactLayout.ts")) return "export const useCompactLayout = () => true";
      },
    }],
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
  });
});
test.after(() => { delete globalThis.localStorage; return vite.close(); });

test("compact tree geometry and fit work on both axes including a very wide or tall tree", async () => {
  const {phoneTree, fitTree} = await vite.ssrLoadModule("/src/components/observe/topologyLayout.ts");
  for (const vertical of [true, false]) {
    const nodes = ["isp", "gateway", "ap-living", "ap-bedroom", "router-wired", "one", "two", "three"].map((id, i) =>
      ({ id, kind: i < 4 ? id : "ssid", collapsibleKey: i ? id : undefined, x: 100 * i, y: 50 + i * 50 }));
    const edges = [{from: "gateway", to: "ap-living"}];
    const {canvasW, canvasH} = phoneTree(nodes, edges, vertical);
    for (const n of nodes) {
      assert.ok(n.x > 0 && n.x < canvasW && n.y > 0 && n.y < canvasH);
    }
    const zoom = fitTree(320, 415, canvasW, canvasH);
    assert.ok(canvasW * zoom <= 296 && canvasH * zoom <= 391);
    assert.ok([edges[0].x1,edges[0].y1,edges[0].x2,edges[0].y2].every(Number.isFinite));
    const big = vertical ? [3400, 544] : [598, 3400];
    const smallZoom = fitTree(320, 415, ...big, true);
    assert.ok(big[0] * smallZoom <= 296 && big[1] * smallZoom <= 391);
  }
});

test("three and four measurements share equal tracks with centered labels and readings", async () => {
  const { SummaryStrip } = await component("ui/Primitives");
  for (const n of [3,4]) {
    const html = render(SummaryStrip, {items: Array.from({length: n}, (_,i) => ({label: "L"+i, value: i*10}))});
    assert.ok(html.includes("--strip-cols:"+n));
    assert.equal(html.match(/class="ui-summary-cell"/g).length, n);
  }
  const css = read("src/styles/foundation.css");
  assert.ok(css.includes("repeat(var(--strip-cols, 4), minmax(0, 1fr))"));
  assert.match(css, /\.ui-summary-cell \{[^}]*justify-items: center;[^}]*text-align: center/);
});

test("cold dashboard reads the current radio sample without refreshing the AP or retaining an expired reading", async t => {
  const ctl = new AbortController();
  const fresh = [{band:"5 GHz", strongestDbm:-55, coChannelExternal:4}];
  const data = [{ok:true, radios:fresh}, {ok:false, radios:[]}];
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push([url, init.signal]);
    return Response.json(data.shift());
  });
  assert.deepEqual(await fetchOverviewRadios(ctl.signal), fresh);
  assert.equal(await fetchOverviewRadios(ctl.signal), undefined);
  assert.deepEqual(requests.map((r) => r[0]), ["/api/v1/radios?cached=1", "/api/v1/radios?cached=1"]);
  ctl.abort();
  assert.equal(requests[0][1].aborted, true);
});

test("phone pages render unified 5-icon Liquid Glass dock across all routes", async () => {
  const { UniFiShell } = await component("v5/UniFiShell");
  const snap = createLiveBaseSnapshot();
  for (const activeModule of ["overview","clients","proxy","topology","console","speed","hardware","policy","docker","drive","settings"]) {
    const html = render(UniFiShell, {
      snap, activeModule, tabs: [{ id: "main", label: "页面标题" }], activeTab: "main", children: "正文",
    });
    assert.doesNotMatch(html, /<header|u5-m-glass/);
    assert.match(html, /<main aria-label="页面标题"[^>]*safe-area-inset-top[^>]*safe-area-inset-bottom[^>]*>正文<\/main>/);
    assert.match(html, /aria-label="底部主导航".*aria-label="概览".*aria-label="网关设备".*aria-label="网络终端".*aria-label="代理洞察".*aria-label="控制台"/s);
    assert.equal(html.match(/class="u5-m-dock-btn[^"]*"/g)?.length, 5);
    assert.equal(html.match(/class="u5-m-dock-btn on"/g)?.length, 1);
  }
  const { MobileConsoleV6 } = await component("v5/MobileConsoleV6");
  const hub = render(MobileConsoleV6, { snap, unreadAlarms: 0 });
  assert.match(hub, /u5-glass-btn/);
  assert.match(hub, />控制台</);
  assert.match(hub, /硬件与网口/);
  const app = read("src/App.tsx");
  const router = read("src/hooks/useRouter.ts");
  assert.doesNotMatch(app, /mobilePush|onMobileBack/);
  assert.match(router, /clientId:\s*null/);
  assert.match(router, /proxy:\s*"overview"/);
});

test("mobile hardware specs stack each label above its full value with the original type and colors", async () => {
  const { HardwareRadioV5 } = await component("v5/HardwareRadioV5");
  const snap = createLiveBaseSnapshot();
  snap.router.cpuModel = "Intel N150 (4C / 4T)";
  const html = render(HardwareRadioV5, { snap, subTab: "ports" });
  const specs = html.split("平台规格、内置存储与接口状态")[1].split("</dl>")[0];
  assert.match(specs, /<dl class="[^"]*grid-cols-1[^"]*text-\[(?:12px|(?:length:)?var\(--u5-fs-sm\))\].*grid-cols-2/);
  assert.equal(specs.match(/flex-col[^"]*md:flex-row/g)?.length, 4);
  for (const label of ["处理器", "温控芯片", "网卡阵列", "温控阈值"]) assert.ok(specs.includes(">" + label + "</dt>"));
  assert.equal(specs.match(/<dt class="[^"]*text-\[var\(--u5-ink-3\)\]"/g)?.length, 4);
  assert.equal(specs.match(/<dd class="u5-mono font-medium text-\[var\(--u5-ink\)\]/g)?.length, 4);
  assert.doesNotMatch(specs, / truncate|line-clamp/);
  assert.ok(specs.includes(snap.router.cpuModel));
});

test("the three speed modes stay together above run speed test after removal of the mobile page title", async () => {
  const { SpeedV5 } = await component("v5/SpeedV5");
  const { CapsuleSeg } = await component("v5/UniFiPrimitives");
  const html = render(SpeedV5, {
    snap: createLiveBaseSnapshot(), mode: "wan",
    modePicker: createElement(CapsuleSeg, {
      className: "u5-speed-modes", value: "wan", onChange() {},
      options: [{id:"wan",label:"外网"},{id:"lan",label:"内网"},{id:"proxy",label:"代理"}],
    }),
  });
  assert.match(html, /u5-speed-modes.*外网.*内网.*代理.*aria-label="开始测速".*测速历史/s);
  const modesSegment = html.match(/u5-speed-modes[\s\S]*?<\/div>/)?.[0] ?? "";
  assert.equal(modesSegment.match(/role="tab"/g)?.length, 3);
  const app = read("src/App.tsx");
  assert.match(app, /modePicker=\{speedModes\}/);
  assert.doesNotMatch(app, /speedSubTab|setSpeedSubTab/);
  assert.match(read("src/styles/unifi-v5.css"), /\.u5-speed-modes,[^}]*grid-auto-columns: minmax\(0, 1fr\)/);
});

test("all three idle speed tests render Speedtest GO hero and collapsed speed history by default", async () => {
  const { SpeedV5, SpeedHistory, buildProxyNodeTree } = await component("v5/SpeedV5");
  const snap = createLiveBaseSnapshot();
  for (const mode of ["wan", "lan", "proxy"]) {
    const html = render(SpeedV5, { snap, mode });
    assert.match(html, /u5-go-ring.*aria-label="开始测速"|aria-label="开始测速".*u5-go-ring/s);
    assert.match(html, /u5-speed-history.*aria-expanded="false".*测速历史/s);
    assert.doesNotMatch(html, /确认删除|导出 CSV|测速趋势|u5-spd-trend-dl/);
  }
  const tree = buildProxyNodeTree([
    { id: "🇺🇸 US2", name: "🇺🇸 US2", icon: "globe", selected: "🇺🇸 US2 Reality", options: ["🇺🇸 US2 Reality", "🇺🇸 US2 AnyTLS"], mode: "select" },
    { id: "🇺🇸 US1", name: "🇺🇸 US1", icon: "globe", selected: "🇺🇸 US1 Reality", options: ["🇺🇸 US1 Reality", "🇺🇸 US1 AnyTLS"], mode: "select" },
    { id: "🇭🇰 HK", name: "🇭🇰 HK", icon: "zap", selected: "🇭🇰 香港 E0", options: ["🇭🇰 香港 E0", "🇭🇰 香港 P1"], mode: "fallback" },
    { id: "🇯🇵 JP", name: "🇯🇵 JP", icon: "zap", selected: "🇯🇵 日本 E0", options: ["🇯🇵 日本 E0", "🇯🇵 日本 P1"], mode: "fallback" },
    { id: "Speedtest", name: "Speedtest", icon: "globe", selected: "DIRECT", options: ["DIRECT", "🇺🇸 US1 Trojan", "🇭🇰 香港 E0"], mode: "select" },
    { id: "🌐 Others", name: "🌐 Others", icon: "globe", selected: "🇰🇷 韩国 01", options: ["🇰🇷 韩国 01", "🇬🇧 英国 01"], mode: "select" },
  ]);
  assert.deepEqual(tree.map((g) => g.label), ["🇺🇸 US1", "🇺🇸 US2", "🇭🇰 香港", "🇯🇵 日本", "🌐 其他地区"]);
  assert.deepEqual(tree[0].children.map((c) => c.value), ["🇺🇸 US1 Reality", "🇺🇸 US1 AnyTLS", "🇺🇸 US1 Trojan"]);
  assert.equal(tree[4].value, null);
  const { shortNodeLabel, shortNodeLabels, ProxyNodeTreeSelect } = await vite.ssrLoadModule("/src/features/speed/SpeedNodeSelector.tsx");
  assert.deepEqual(
    [["🇺🇸 美国 (公共)", "美国 E0"], ["🇺🇸 US1", "US1 Reality"], ["🇺🇸 US1", "US10 Reality"], ["🇸🇬 新加坡", "狮城 E0"], ["🇨🇳 台湾", "台湾-A"], ["🇵🇭 菲律宾", "菲律宾"], ["🌐 其他地区", "🇰🇷 韩国 01"]].map(([g, n]) => shortNodeLabel(g, n)),
    ["E0", "Reality", "US10 Reality", "E0", "A", "菲律宾", "🇰🇷 韩国 01"], "node names drop only what the group already says");
  assert.deepEqual(shortNodeLabels("🇭🇰 香港", ["香港 01", "香港01", "香港 02"]), ["香港 01", "香港01", "02"], "clashing short names stay full");
  const trigger = value => render(ProxyNodeTreeSelect, { tree, value, onChange() {} });
  assert.match(trigger("🇭🇰 HK"), />香港<.*>E0</s, "a group shows the node its policy uses");
  assert.match(trigger("🇭🇰 香港 P1"), />香港 P1<.*>指定节点</s);
  const history = render(SpeedHistory, {
    history: [{ id: "h1", type: "wan", target: "China Telecom", downMbps: 920.4, upMbps: 108.2, latencyMs: 12.1, timestamp: "2026-12-20 14:22" }],
    loading: false,
    error: false,
  });
  assert.match(history, /aria-expanded="false".*测速历史.*>1</s);
  assert.doesNotMatch(history, /China Telecom/);
  const source = read("src/components/v5/SpeedV5.tsx").split("export function SpeedHistory")[1];
  assert.doesNotMatch(source, /stopTest|resetMeasurements|setMode|onSubTabChange/);
  assert.match(source, /if \(!armed\).*return;.*deleteSpeedHistory\(item.id\)/s);
  assert.match(source, /filteredHistory\.map|visibleHistory\.map/);

  const { buildSpeedShareMeta } = await component("v5/SpeedShareCard");
  (await vite.ssrLoadModule("/src/engine/siteHints.ts")).setProxyView({ nodeProviders: { US1: "DMIT" } });
  const proxyMeta = buildSpeedShareMeta(
    {
      id: "p1",
      type: "proxy",
      timestamp: "2026-12-20 21:46:37",
      downMbps: 831.6,
      upMbps: 36.6,
      latencyMs: 137,
      jitterMs: 0,
      target: "🇺🇸 US1 → 🇺🇸 US1 Reality",
      device: "N150 (6T)",
      source: "cloudflare-proxy",
    },
    { ispName: "China Telecom" },
  );
  assert.equal(proxyMeta.kind, "proxy");
  assert.equal(proxyMeta.providerName, "DMIT");
  assert.equal(proxyMeta.regionCode, "US");
  assert.equal(proxyMeta.routeLine, "中国电信 → HomeLab → 美国");
  assert.equal(proxyMeta.down.value, "831.6 Mbps");
  assert.equal(proxyMeta.up.value, "36.6 Mbps");
  assert.deepEqual(proxyMeta.up.curve, [], "a record without samples draws no curve");
  assert.equal(proxyMeta.latency, "延迟 137 ms");
  assert.equal(proxyMeta.secondary, "抖动 —", "unmeasured proxy jitter is never shown as zero");
  assert.deepEqual(proxyMeta.rows.map((r) => [r.label, r.value]), [
    ["测速模式", "代理测速"], ["上传峰值", "—"], ["下载峰值", "—"], ["消耗流量", "—"], ["出口地区", "美国 (DMIT)"], ["测速节点", "Cloudflare"],
  ]);
  assert.doesNotMatch(JSON.stringify(proxyMeta), /Reality|AnyTLS|US1|策略组|协议|跨境|家庭主路由/);

  const wanMeta = buildSpeedShareMeta(
    {
      id: "w1",
      type: "wan",
      timestamp: "2026-12-20 20:47:32",
      downMbps: 1147.0,
      upMbps: 44.3,
      latencyMs: 8.3,
      jitterMs: 0.2,
      target: "Shanghai / China Telecom",
      source: "speedtest-go",
      downBytes: 1536 * 1024 ** 2,
      upBytes: 64 * 1024 ** 2,
      downSamples: [{ ms: 200, mbps: 800 }, { ms: 400, mbps: 1000 }, { ms: 600, mbps: 1200 }, { ms: 602, mbps: 9000 }],
      upSamples: [{ ms: 200, mbps: 60 }, { ms: 400, mbps: 40 }, { ms: 800, mbps: 40 }],
    },
    { ispName: "China Telecom" },
  );
  assert.equal(wanMeta.kind, "wan");
  assert.equal(wanMeta.rows[3].value, "1.6 GB");
  assert.equal(wanMeta.routeLine, "中国电信 → HomeLab");
  assert.ok(wanMeta.rows.some((r) => r.label === "测速节点" && r.value === "上海电信"));
  assert.deepEqual(wanMeta.up.curve.map((p) => p.v), [60, 50, 45], "curve is volume so far over time so far");
  assert.deepEqual([wanMeta.up.curve[0].t, wanMeta.up.curve[2].t], [0, 1]);
  assert.equal(buildSpeedShareMeta({ id: "z", type: "wan", timestamp: "", downMbps: 0, upMbps: null, latencyMs: 0, jitterMs: 0 }).secondary, "抖动 0.0 ms", "a measured zero jitter stays");
  const lanMeta = buildSpeedShareMeta({ id: "l1", type: "lan", timestamp: "", downMbps: 2350, upMbps: 2280, latencyMs: 0.6, jitterMs: 0.1, device: "Laptop" }, { has25g: true });
  assert.deepEqual([true, false, undefined].map((has25g) => buildSpeedShareMeta({ id: "l2", type: "lan", timestamp: "", downMbps: 1, upMbps: 1, latencyMs: 0, jitterMs: 0 }, { has25g }).rows[4].value), ["2.5 GbE", "1 GbE", "—"]);
  const { drawSpeedDetail, drawSpeedPoster } = await vite.ssrLoadModule("/src/features/speed/speedShareCanvas.ts");
  const sizes = [wanMeta, lanMeta, proxyMeta].map((meta) => {
    assert.deepEqual(meta.rows.map((row) => row.label).slice(0, 4), ["测速模式", "上传峰值", "下载峰值", "消耗流量"]);
    assert.equal(meta.rows.length, 6);
    const canvas = { style: {}, getContext: () => null };
    drawSpeedPoster(canvas, meta, "light", 0);
    const poster = [canvas.width, canvas.height];
    drawSpeedDetail(canvas, meta, "light", 420, 2);
    return [...poster, canvas.height];
  });
  assert.deepEqual(sizes[1], sizes[0], "LAN and WAN pictures share one size");
  assert.deepEqual(sizes[2], sizes[0], "proxy pictures match, even without samples");
  assert.match(read("src/styles/tokens.css"), /:root,\s*\.light \{/, "light export theme must work inside a dark page");
  assert.deepEqual(wanMeta.rows.slice(1, 3).map((r) => [r.label, r.value]), [["上传峰值", "44.3 Mbps"], ["下载峰值", "1.15 Gbps"]], "under one second of samples falls back to the average");
  const { measuredPeak, rollingAverageMbps } = await vite.ssrLoadModule("/src/features/speed/speedCurve.ts");
  const { appendLiveSpeedSample } = await vite.ssrLoadModule("/src/features/speed/useSpeedTestRunner.ts");
  const every220 = (values) => values.map((mbps, i) => ({ ms: (i + 1) * 220, mbps }));
  const line = [900, 1000, 1100, 1000, 900, 1000, 1100, 1000, 900, 1000];
  const bursty = every220([0, ...line, 2521, ...line, 0, 2208]);
  assert.ok(measuredPeak(bursty) < 1100 && measuredPeak(bursty) > 950, "buffer bursts must not become the peak");
  assert.equal(measuredPeak(every220([0, 24, 281, 0, 0, 0, 26, 431, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 76, 0, 76]), 36.6), 36.6, "a bursty upload falls back to its average");
  assert.equal(measuredPeak(every220(Array(20).fill(1150))), 1150, "a steady line keeps its rate");
  const stop = Array.from({ length: 24 }, (_, i) => (i % 2 ? 0 : 2300));
  assert.ok(measuredPeak(every220(stop)) < 1300, "stalls keep their time, bursts must not be joined");
  assert.ok(measuredPeak([...every220(Array(10).fill(1000)), { ms: 2202, mbps: 9000 }]) <= 1000, "a 2 ms tail slice is not a peak");
  assert.equal(measuredPeak(every220([2500, 2400, 1000])), null, "no live peak before a full second");
  assert.equal(measuredPeak([]), null);
  assert.equal(rollingAverageMbps([]), null);
  assert.equal(rollingAverageMbps([{ ms: 220, mbps: 0 }]), 0, "real zero live speed stays zero");
  assert.equal(rollingAverageMbps([{ ms: 220, mbps: 20 }, { ms: 440, mbps: 60 }]), 40, "sub-1s averages elapsed time");
  assert.equal(rollingAverageMbps([{ ms: 200, mbps: 100 }, { ms: 1000, mbps: 500 }]), 420, "uneven slices are time-weighted");
  const proxyBurst = [
    { ms: 2200, mbps: 1521.1 }, { ms: 2420, mbps: 972.6 },
    { ms: 2640, mbps: 0 }, { ms: 2860, mbps: 264.3 }, { ms: 3080, mbps: 2521.4 },
  ];
  const smoothedBurst = rollingAverageMbps(proxyBurst);
  assert.ok(smoothedBurst != null && smoothedBurst > 950 && smoothedBurst < 1100, "rolling 1s cancels stall+burst jump");
  const tailBurst = [...every220(Array(6).fill(850)), { ms: 1322, mbps: 9000 }];
  assert.ok(rollingAverageMbps(tailBurst) < 880, "a 2 ms tail spike cannot flash 9 Gbps");
  assert.equal(rollingAverageMbps([...every220(Array(5).fill(1000)), ...every220(Array(5).fill(0)).map((s) => ({ ms: s.ms + 1100, mbps: 0 }))]), 0, "a genuine 1s stall drops to 0");
  let liveStream = { samples: [], liveMbps: null };
  for (const s of proxyBurst) liveStream = appendLiveSpeedSample(liveStream.samples, s.ms, s.mbps, 220);
  assert.ok(liveStream.liveMbps != null && liveStream.liveMbps > 950 && liveStream.liveMbps < 1100, "appendLiveSpeedSample feeds smoothed readout");
  const missingMs1 = appendLiveSpeedSample([], undefined, 120, 250);
  const missingMs2 = appendLiveSpeedSample(missingMs1.samples, undefined, 240, 250);
  assert.deepEqual(missingMs2.samples.map((s) => s.ms), [250, 500], "missing timestamps step monotonically from positive ms");
  assert.equal(missingMs2.liveMbps, 180);
  const badSample = appendLiveSpeedSample(missingMs2.samples, 750, -5, 250);
  assert.equal(badSample.samples.length, 2, "invalid negative sample is ignored");
  assert.equal(badSample.liveMbps, 180);
  const dupMs = appendLiveSpeedSample(missingMs2.samples, 500, 9999, 250);
  assert.equal(dupMs.samples.length, 2, "duplicate timestamp cannot spike readout or curve");
  assert.equal(dupMs.liveMbps, 180);
  const { SpeedHeroSection } = await vite.ssrLoadModule("/src/features/speed/SpeedHeroSection.tsx");
  const { speedReadout } = await component("v5/SpeedV5");
  const upBurst = [
    { ms: 220, mbps: 0 }, { ms: 440, mbps: 0 }, { ms: 660, mbps: 225 },
  ];
  let upLive = { samples: [], liveMbps: null };
  for (const s of upBurst) upLive = appendLiveSpeedSample(upLive.samples, s.ms, s.mbps, 220);
  assert.equal(upLive.liveMbps, 75, "sub-1s upload burst is smoothed across elapsed time");
  const heroBase = {
    mode: "proxy",
    compact: false,
    livePing: 141,
    liveJitter: null,
    errorMsg: null,
    sourceMeta: { icon: null, label: "代理链路", title: "Mihomo 代理", subtitle: "10 个可用节点" },
    targetMeta: { title: "US1 Reality", subtitle: "目标节点" },
    proxyNodeTree: [],
    selectedProxyNode: "US1 Reality",
    onSelectProxyNode: () => {},
    onStart: () => {},
    onStop: () => {},
    onReset: () => {},
  };
  const runningDownHtml = render(SpeedHeroSection, {
    ...heroBase,
    stage: "down",
    running: true,
    valueMbps: speedReadout("down", liveStream.liveMbps, null).value,
    liveDown: liveStream.liveMbps,
    liveUp: null,
    downSamples: liveStream.samples,
    upSamples: [],
    phaseText: "下载测速中 (US1)…",
  });
  assert.match(runningDownHtml, /↓<\/span>下载 Mbps<\/span><span[^>]*>1009\.36<\/span>/, "top download readout shows rolling 1s average with 2 decimals");
  assert.match(runningDownHtml, /font-size="31"[^>]*>1009\.36<\/text>/, "gauge big number shows rolling 1s average with fixed 31px 2-decimal readout");
  assert.match(runningDownHtml, />1000<\/text>/, "top scale stop renders plain 1000 without + suffix");
  assert.doesNotMatch(runningDownHtml, /1000\+/, "top scale stop must not append +");
  // Crossing 1000 Mbps (999.996 vs 1000.000 vs LAN 2500.00) must keep identical fixed font-size with zero size jump.
  const sub1kHtml = render(SpeedHeroSection, { ...heroBase, stage: "down", running: true, valueMbps: 999.996, liveDown: 999.996, liveUp: null, downSamples: [], upSamples: [], phaseText: "下载测速中…" });
  const over1kHtml = render(SpeedHeroSection, { ...heroBase, stage: "down", running: true, valueMbps: 1000.0, liveDown: 1000.0, liveUp: null, downSamples: [], upSamples: [], phaseText: "下载测速中…" });
  const lan2500Html = render(SpeedHeroSection, { ...heroBase, mode: "lan", stage: "down", running: true, valueMbps: 2500.0, liveDown: 2500.0, liveUp: null, downSamples: [], upSamples: [], phaseText: "下载测速中…" });
  assert.match(sub1kHtml, /font-size="31"[^>]*>1000\.00<\/text>/, "999.996 rounding to 1000.00 keeps fixed 31px size");
  assert.match(over1kHtml, /font-size="31"[^>]*>1000\.00<\/text>/, "1000.000 keeps identical fixed 31px size");
  assert.match(lan2500Html, /font-size="31"[^>]*>2500\.00<\/text>/, "LAN 4-digit 2500.00 keeps identical fixed 31px size");
  assert.doesNotMatch(runningDownHtml, /2,521|2521/, "single-slice 2.5 Gbps spike must not appear in live UI");
  const runningUpHtml = render(SpeedHeroSection, {
    ...heroBase,
    stage: "up",
    running: true,
    valueMbps: speedReadout("up", liveStream.liveMbps, upLive.liveMbps).value,
    liveDown: liveStream.liveMbps,
    liveUp: upLive.liveMbps,
    downSamples: liveStream.samples,
    upSamples: upLive.samples,
    phaseText: "上传测速中 (US1)…",
  });
  assert.match(runningUpHtml, /↑<\/span>上传 Mbps<\/span><span[^>]*>75\.00<\/span>/, "top upload readout shows smoothed rate with 2 decimals");
  assert.match(runningUpHtml, /↓<\/span>下载 Mbps<\/span><span[^>]*>1009\.36<\/span>/, "download stays on smoothed 1s average during upload");
  assert.match(runningUpHtml, /font-size="31"[^>]*>75\.00<\/text>/, "gauge switches to smoothed upload rate with fixed 31px 2-decimal readout");
  const doneHtml = render(SpeedHeroSection, {
    ...heroBase,
    stage: "done",
    running: false,
    valueMbps: speedReadout("done", 849.6, 48.8).value,
    liveDown: 849.6,
    liveUp: 48.8,
    downSamples: liveStream.samples,
    upSamples: upLive.samples,
    phaseText: "已完成 (US1 Reality)",
  });
  assert.match(doneHtml, /↓<\/span>下载 Mbps<\/span><span[^>]*>849\.60<\/span>/, "completed stage switches back to full-run download average");
  assert.match(doneHtml, /↑<\/span>上传 Mbps<\/span><span[^>]*>48\.80<\/span>/, "completed stage switches back to full-run upload average");
  assert.match(doneHtml, /u5-go-ring-sm.*aria-label="开始测速"|aria-label="开始测速".*u5-go-ring-sm/s, "completed stage includes compact GO retest button");
  assert.match(doneHtml, /US1 Reality/, "proxy done stage retains the resolved outbound node alongside the curve");
  const runnerSrc = read("src/features/speed/useSpeedTestRunner.ts");
  assert.equal((runnerSrc.match(/appendLiveSpeedSample\(/g) || []).length, 5, "WAN and Proxy down/up all wire through appendLiveSpeedSample");
  assert.equal((runnerSrc.match(/rollingAverageMbps\(/g) || []).length, 5, "LAN down/up and appendLiveSpeedSample all wire through rollingAverageMbps");
  const { pickBackdrop, BACKDROP_COUNT } = await vite.ssrLoadModule("/src/features/speed/speedPosterBackdrop.ts");
  for (let prev = 0; prev < BACKDROP_COUNT; prev++) {
    const next = Array.from({ length: BACKDROP_COUNT - 1 }, (_, i) => pickBackdrop(prev, () => (i + 0.5) / (BACKDROP_COUNT - 1)));
    assert.equal(new Set(next).size, BACKDROP_COUNT - 1, "every other backdrop stays reachable");
    assert.ok(!next.includes(prev) && next.every((n) => n >= 0 && n < BACKDROP_COUNT), "never the same backdrop twice in a row");
  }
  assert.equal(measuredPeak(every220([0, 0, 0])), null);
  assert.doesNotMatch(JSON.stringify({ proxyMeta, wanMeta }), /\u00b7|115\.194|跨境|家庭主路由/);
});

test("speed dial keeps the measured download on completion, including real zero and missing values", async () => {
  const { speedReadout } = await component("v5/SpeedV5");
  assert.deepEqual(speedReadout("done", 550.8, 65), { value:550.8, label:"Mbps 下载速度" });
  assert.equal(speedReadout("up", 400, 65).value, 65);
  assert.equal(speedReadout("done", 0, 65).value, 0);
  assert.equal(speedReadout("done", null, 65).value, null);
  assert.equal(speedReadout("ping", 123, 45).value, null);
  const source = read("src/components/v5/SpeedV5.tsx");
  assert.doesNotMatch(source, /sqm.enabled \? "A\+"/);
  assert.match(source, /valueMbps=\{gauge.value\}/);
});

test("rate charts and tiny network charts draw uploads above zero and downloads below, even with one sample", async () => {
  const { DualAreaChart, InlineSparkline, rateSpanLabel } = await component("v5/UniFiPrimitives");
  assert.equal(rateSpanLabel([{ at:1000 }, { at:719000 }]), "近 12 分钟");
  assert.equal(rateSpanLabel([{ at:2000 }, { at:42000 }]), "近 40 秒");
  assert.equal(rateSpanLabel([]), "");
  assert.match(render(DualAreaChart, { downSeries:[], upSeries:[] }), /暂无采样/);
  for (const [chart, props] of [
    [DualAreaChart, { downSeries:[1], upSeries:[4], height:120 }],
    [DualAreaChart, { downSeries:[1], upSeries:[4], height:120, stretch:true }],
    [InlineSparkline, { values:[1], upValues:[4], height:24 }],
  ]) {
    const html = render(chart, props);
    assert.match(html, /上方上传，下方下载/);
    const segments = Object.fromEntries([...html.matchAll(/<path d="M[\d.]+ (\d+)v(-?[\d.]+)" stroke="var\(--rate-(up|down)\)"/g)]
      .map(([,y,dy,name]) => [name, {y:+y,dy:+dy}]));
    assert.ok(segments.up.y < segments.down.y && segments.up.dy < 0 && segments.down.dy > 0);
    assert.equal(-segments.up.dy, 2 * segments.down.dy);
    if (chart === DualAreaChart) {
      assert.doesNotMatch(html, /↑ 上传|↓ 下载|pl-11/);
      assert.match(html, /峰值 ↑ 4.0 Mbps \/ ↓ 1.0 Mbps/);
    }
  }
  const single = render(DualAreaChart, { downSeries:[7,9], unit:"dB" });
  assert.doesNotMatch(single, /上传|下载|↓|↑/);
  assert.match(single, /9.0 dB/);
  const partial = render(DualAreaChart, { downSeries:[0], upSeries:[] });
  assert.match(partial, /峰值 ↑ — \/ ↓ 0 Mbps/);
  assert.doesNotMatch(partial, /<path /);
  assert.doesNotMatch(read("src/components/v5/ProxyV5.tsx"), /throughputHistory\.map\(\(h\) => h\.proxyMbps\)/);
});

test("speed test curves overlay both trends without a middle divider and port direction follows the client", async () => {
  const { SpeedProcessCurve } = await component("v5/SpeedV5");
  const html = render(SpeedProcessCurve, { downSeries:[40,10,0], upSeries:[0,10,20], peakDown:40, peakUp:20, height:120 });
  assert.doesNotMatch(html, /↑ 上传|↓ 下载|ml-11|<line\b/, "no center divider line or side legend on speed trend curve");
  assert.match(html, /上传峰值 20.0 Mbps.*下载峰值 40.0 Mbps/s);
  const strokes = [...html.matchAll(/<path d="([^"]+)" fill="none" stroke="var\(--rate-(up|down)\)"/g)];
  assert.equal(strokes.length, 2, "both upload and download trend strokes render independently");
  for (const [, path] of strokes) {
    const ys = path.match(/[\d.]+/g).filter((_, i) => i % 2).map(Number);
    assert.ok(ys.every((y) => y >= 6 && y <= 91), "monotone upward trend stays cleanly inside plot bounds");
  }
  const huge = render(SpeedProcessCurve, { downSeries: [0, Number.MAX_VALUE], upSeries: [], peakDown: null, peakUp: null, height: 120 });
  const hugeYs = [...huge.matchAll(/<path d="([^"]+)" fill="none" stroke="var\(--rate-down\)"/g)][0][1].match(/[\d.]+/g).filter((_, i) => i % 2).map(Number);
  assert.ok(Math.max(...hugeYs) - Math.min(...hugeYs) > 50, "MAX_VALUE normalization does not overflow to a flat line");
  const initial = render(SpeedProcessCurve, { downSeries:[1,2], upSeries:[], peakDown:2, peakUp:null });
  assert.match(initial, /下载峰值/);
  assert.doesNotMatch(initial, /上传峰值|stroke="var\(--rate-up\)"/);
  const { SpeedHeroSection } = await vite.ssrLoadModule("/src/features/speed/SpeedHeroSection.tsx");
  const heroBase = {
    mode: "wan", running: true, compact: false, valueMbps: 0, liveDown: null, liveUp: null, livePing: null, liveJitter: null,
    phaseText: "正在连接测速节点…", errorMsg: null,
    sourceMeta: { icon: null, label: "运营商", title: "中国电信", subtitle: "203.0.113.1" },
    targetMeta: { title: "自动优选节点", subtitle: "公网多流测速" },
    proxyNodeTree: [], selectedProxyNode: "", onSelectProxyNode() {}, onStart() {}, onStop() {}, onReset() {},
  };
  const idle = render(SpeedHeroSection, { ...heroBase, running: false, stage: "idle", downSamples: [], upSamples: [] });
  const probing = render(SpeedHeroSection, { ...heroBase, stage: "ping", downSamples: [], upSamples: [] });
  const doneNoSamples = render(SpeedHeroSection, { ...heroBase, running: false, stage: "done", liveDown: 950, liveUp: 45, downSamples: [], upSamples: [] });
  const doneInvalidSamples = render(SpeedHeroSection, { ...heroBase, running: false, stage: "done", liveDown: 950, liveUp: 45, downSamples: [{ ms: 200, mbps: Number.NaN }, { ms: 400, mbps: -5 }], upSamples: [] });
  const doneWithSamples = render(SpeedHeroSection, { ...heroBase, running: false, stage: "done", liveDown: 950, liveUp: 45, downSamples: [{ ms: 200, mbps: 900 }, { ms: 1400, mbps: 980 }], upSamples: [{ ms: 200, mbps: 50 }, { ms: 1400, mbps: 45 }] });
  const proxyDoneWithCurve = render(SpeedHeroSection, {
    ...heroBase,
    mode: "proxy",
    running: false,
    stage: "done",
    liveDown: 980,
    liveUp: 48,
    livePing: 141,
    phaseText: "已完成 (🇺🇸 长策略组名称-America-Auto → 🇺🇸 US1 Reality)",
    proxyNodeTree: [{ id: "grp-us1", label: "🇺🇸 US1", value: "🇺🇸 US1", children: [{ value: "🇺🇸 US1 Reality", label: "US1 Reality", isCurrent: true }] }],
    selectedProxyNode: "🇺🇸 US1",
    downSamples: [{ ms: 200, mbps: 900 }, { ms: 1400, mbps: 980 }],
    upSamples: [{ ms: 200, mbps: 50 }, { ms: 1400, mbps: 48 }],
  });
  for (const stateHtml of [idle, probing, doneNoSamples, doneWithSamples, proxyDoneWithCurve]) {
    assert.match(stateHtml, /u5-speed-stage/, "all states share the locked-height speed stage");
    assert.doesNotMatch(stateHtml, /lg:!border-b/, "hero never adds a duplicate bottom divider");
    assert.match(stateHtml, /中国电信/, "bottom route bar stays anchored across idle, running, and done");
  }
  assert.doesNotMatch(probing, /测速过程趋势/, "running state keeps gauge clean without empty curve placeholder");
  assert.doesNotMatch(doneNoSamples, /测速过程趋势/, "done state without samples omits empty curve");
  assert.doesNotMatch(doneInvalidSamples, /aria-label="测速过程趋势曲线/, "invalid NaN/negative samples do not mount empty curve");
  assert.match(doneWithSamples, /aria-label="测速过程趋势曲线，蓝色上传，绿色下载".*上传峰值.*下载峰值/s, "done state with samples renders unified dual-trend curve");
  assert.match(proxyDoneWithCurve, /title="🇺🇸 长策略组名称-America-Auto → 🇺🇸 US1 Reality">🇺🇸 US1 Reality<\/span>/, "proxy done surfaces the resolved outbound leaf directly while preserving full chain in title");
  assert.match(proxyDoneWithCurve, /aria-expanded="false"/, "proxy done keeps bottom node selector interactive");
  const lanFullDone = render(SpeedHeroSection, {
    ...heroBase,
    mode: "lan",
    running: false,
    stage: "done",
    liveDown: 2350,
    liveUp: 2210,
    livePing: 0.8,
    phaseText: "已完成",
    errorMsg: null,
    targetMeta: { title: "HomeLab", subtitle: "2.5 GbE" },
    downSamples: [{ ms: 200, mbps: 2300 }, { ms: 1400, mbps: 2350 }],
    upSamples: [{ ms: 200, mbps: 2200 }, { ms: 1400, mbps: 2210 }],
  });
  assert.match(lanFullDone, />HomeLab<\/div>/, "LAN full done with bare '已完成' keeps HomeLab target label");
  assert.doesNotMatch(lanFullDone, />已完成<\/div>/, "bare '已完成' never overwrites bottom target label");
  const lanPartialUp = render(SpeedHeroSection, {
    ...heroBase,
    mode: "lan",
    running: false,
    stage: "done",
    liveDown: null,
    liveUp: 420,
    livePing: 1.2,
    phaseText: "仅上传完成",
    errorMsg: "HTTP 502 Bad Gateway 内网下载测速失败（未写入测速历史）",
    targetMeta: { title: "HomeLab", subtitle: "2.5 GbE" },
    downSamples: [],
    upSamples: [{ ms: 200, mbps: 400 }, { ms: 1400, mbps: 420 }],
  });
  assert.match(lanPartialUp, /role="alert"[^>]*>仅上传完成，未写入测速历史：HTTP 502 Bad Gateway 内网下载测速失败<\/span>/, "LAN upload-only done leads with one-way + unsaved notice ahead of verbose error");
  assert.match(lanPartialUp, />HomeLab<\/div>/, "LAN upload-only done never overwrites bottom target label");
  const lanPartialDown = render(SpeedHeroSection, {
    ...heroBase,
    mode: "lan",
    running: false,
    stage: "done",
    liveDown: 1850,
    liveUp: null,
    livePing: 0.9,
    phaseText: "仅下载完成",
    errorMsg: "HTTP 500 内网上传测速失败（未写入测速历史）",
    targetMeta: { title: "HomeLab", subtitle: "2.5 GbE" },
    downSamples: [{ ms: 200, mbps: 1800 }, { ms: 1400, mbps: 1850 }],
    upSamples: [],
  });
  assert.match(lanPartialDown, /role="alert"[^>]*>仅下载完成，未写入测速历史：HTTP 500 内网上传测速失败<\/span>/, "LAN download-only done leads with one-way + unsaved notice");
  assert.match(lanPartialDown, />HomeLab<\/div>/, "LAN download-only done never overwrites bottom target label");
  const { portDirections } = await component("v5/HardwareRadioV5");
  assert.deepEqual(portDirections("WAN1", 100, 20), { up:20, down:100 });
  assert.deepEqual(portDirections("LAN", 20, 100), { up:20, down:100 });
});

test("network directions use Upload Blue and Download Green in both themes without redundant side legends", () => {
  const css = read("src/styles/tokens.css");
  const colors = [...css.matchAll(/--rate-(up|down): (#[0-9a-f]+);/g)].map(([,dir,color]) => [dir,color]);
  assert.deepEqual(colors, [["up","#006fff"],["down","#16a34a"],["up","#3b8bff"],["down","#22c55e"]]);
  const clients = read("src/components/v5/ClientsV5.tsx");
  assert.doesNotMatch(clients, /[↑↓]<\/span>\s*<\/div>\s*<InlineSparkline/);
  assert.doesNotMatch(read("src/components/v5/ProxyV5.tsx"), /--rate-down\)\]">\s*(实时 )?\{fmtCompactRate\(snap\.mihomo\.proxyRateMbps/);
});

test("hardware rows omit peer address suffixes, keep link metadata and bind rate arrows to values", async () => {
  const { HardwareRadioV5 } = await component("v5/HardwareRadioV5");
  const snap = createLiveBaseSnapshot();
  snap.ports = ["小米 BE6500 Pro AP (192.0.2.2)", "局域网盲插口 (br-lan)", "光猫 / 上联 WAN (PPPoE)"].map((connectedTo,i) => ({
    id:"eth"+i, role:i===2 ? "WAN1" : "LAN", connectedTo, status:"up-2.5g", speedMbps:2500, rxMbps:2100, txMbps:2400, crcErrors:18,
  }));
  const html = render(HardwareRadioV5, { snap, subTab:"ports" });
  assert.match(html, /小米 BE6500 Pro AP/);
  assert.doesNotMatch(html, /192\.0\.2\.2/);
  assert.match(html, /u5-port-links whitespace-nowrap/);
  assert.match(html, /container-type:inline-size[^>]*>.*物理网口链路详情/s);
  // Measured at 1024px: the five columns need 400px before padding to fit PPPoE.
  const sizing = read("src/styles/unifi-v5.css").match(
    /\.u5-port-links\.u5-table :is\(th, td\)\s*\{\s*padding-inline: clamp\(([\d.]+)px, ([\d.]+)cqi - ([\d.]+)px, ([\d.]+)px\)/);
  assert.ok(sizing);
  const [min, percent, offset, max] = sizing.slice(1).map(Number);
  for (const width of [439, 480, 500, 501, 524, 650]) {
    const padding = Math.min(max, Math.max(min, width * percent / 100 - offset));
    assert.ok(width - 10 * padding >= 400, "PPPoE clipped at " + width);
  }
  assert.match(html, /\(br-lan\).*\(PPPoE\)/s);
  assert.match(html, /2\.5G Full.*whitespace-nowrap[^>]*>↑ (?:2100M|2\.1G).*whitespace-nowrap[^>]*>↓ (?:2400M|2\.4G)/s);
  assert.match(snap.ports[0].connectedTo, /192\.0\.2\.2/);
});

test("WAN source selection precedes the display limit and the time label reflects only displayed samples", async () => {
  const { OverviewV5 } = await component("v5/OverviewV5");
  const snap = createLiveBaseSnapshot();
  snap.wanRates = Array.from({ length: 1200 }, (_, i) => ({ at: i * 2000, up: 125000, down: 500000 }));
  snap.throughputHistory = Array.from({ length: 400 }, () => ({ time: "12:00:00", upMbps: 6, downMbps: 3 }));
  const html = render(OverviewV5, { snap });
  assert.match(html, /近 12 分钟/);
  assert.match(html, /峰值 ↑ 1.0 Mbps \/ ↓ 4.0 Mbps/);
});

const v5 = name => read("src/components/v5/" + name + ".tsx");
function phoneData() {
  const snap = createLiveBaseSnapshot();
  snap.clients = [{
    id: "test", name: "Test Phone", alias: "手机测试", hostname: "test.lan", mac: "02:00:00:00:00:01",
    model: "Phone", policy: "rule", kind: "iphone", band: "5g", online: true, ip: "192.0.2.88",
    signalDbm: -42, uplinkLabel: "AP-test", linkSpeedMbps: 1200, rxMbps: 2, txMbps: 1, experiencePct: 92,
    historyRx:[2], historyTx:[1], fixedIp:false, localDns:"test.lan", zone:"internal", dnsLatencyMs:1,
    connection:"wifi", uplinkNodeId:"ap-living", uptimeSec:20, topApps:[], blockedAdsToday:0,
  }];
  return snap;
}

test("UI01 mobile alias edit uses a complete row and one focus ring", async () => {
  const { AliasForm } = await component("v5/AliasForm");
  const html = render(AliasForm, {initial:"很长的设备名".repeat(9)});
  assert.match(html, /<form[^>]*flex-wrap.*<input[^>]*class="u5-input[^>]*.*取消.*保存/s);
  assert.doesNotMatch(html, /ring-offset|focus:ring/);
  assert.match(read("src/styles/unifi-v5.css"), /\.u5-input \{\s*width: 100%;/);
  assert.match(read("src/styles/foundation.css"), /\.u5-input:focus-visible \{ outline: none; \}/);
});

test("UI02 both editors preserve the draft until a confirmed, non-duplicate save", async () => {
  const form = v5("AliasForm");
  assert.match(form, /if \(saving.current\) return;.*await keepPageFor\(save\(draft.trim\(\)\)\).*if \(ok\) close\(\);.*else setFailed\(true\)/s);
  assert.match(form, /role="alert".*重试/);
  assert.match(v5("ClientsV5"), /<AliasForm key=\{activeClient.id\}/);
  assert.match(read("src/components/gateway/BluetoothPanel.tsx"), /<AliasForm.*res.ok && .*ok === true/s);
  const { sendLiveClientAlias } = await import("../src/engine/liveAdapter.ts");
  const previous = globalThis.fetch;
  try {
    for (const [status, accepted, expected] of [[500,true,false],[200,false,false],[200,true,true]]) {
      globalThis.fetch = async () => Response.json({ ok: accepted }, {status});
      assert.equal(await sendLiveClientAlias("02:00:00:00:00:01", "新名"), expected);
    }
  } finally { globalThis.fetch = previous; }
});

test("UI03 Docker list, detail and action share the management lock and server confirmation", async () => {
  const { dockerProtection } = await vite.ssrLoadModule("/src/components/tools/toolsApi.ts");
  assert.equal(dockerProtection("caddy-tls"), "locked");
  for (const name of ["home-assistant", "go2rtc"]) assert.equal(dockerProtection(name), "guarded");
  const src =
    read("src/features/docker/DockerView.tsx") +
    read("src/features/docker/DockerContainerList.tsx") +
    read("src/features/docker/DockerContainerDetail.tsx");
  for (const key of ["active","c"]) {
    assert.ok(src.includes("disabled={busy || locked(" + key + ")}"));
    assert.ok(src.includes("locked(" + key + ") && !canStart(" + key + ")"));
  }
  assert.match(src, /act !== "start" \|\| !canStart\(c\)/);
  assert.match(src, /onDockerAction\(c.id, act, token\).*guard.press/s);
  assert.match(read("src/App.tsx"), /sendLiveDockerAction\(id, action, token\)/);
});

test("UI04 gateway maintenance is isolated from exports and armed operations expire", () => {
  const src = v5("SettingsV5");
  assert.match(src, /导出脱敏配置备份.*<\/section>.*网关维护.*确认 PPPoE 重拨.*确认重启主路由.*中断网络和管理连接/s);
  assert.match(src, /setArmedKey\(null\), 5000/);
  assert.match(src, /setArmedKey\(null\);[\s\S]*\[section\]/);
});

test("UI05 configured zone rules never imply enforcement and deletion identifies its target", async () => {
  const { zoneState, summarizeCell } = await component("v5/PolicyV5");
  const r = {srcZone:"iot",dstZone:"internal",enabled:true,action:"block"};
  assert.match(zoneState(r), /待核实/);
  assert.match(summarizeCell("iot","internal",[r]).title, /未确认/);
  assert.equal(zoneState({...r,kernelEnforced:true}), "已生效");
  assert.match(zoneState({...r,enabled:false,kernelEnforced:true}), /待核实/);
  assert.match(v5("PolicyV5"),/zoneRead !== "ok".*安全域状态未知/s);
  assert.match(v5("DevicePolicyEditor"), /清除 .*的设备策略.*policySummary.*放行 30 分钟.*border-t.*清除策略/s);
});

test("UI06 no alerts and no pending transaction are not guardian heartbeats", async () => {
  const { recoveryLabel } = await component("v5/MobileConsoleV6");
  assert.match(recoveryLabel(null), /未知/);
  assert.match(recoveryLabel({pending:false}), /未知/);
  assert.equal(recoveryLabel({pending:false,guardianAlive:true}), "正常");
  assert.match(recoveryLabel({pending:true,guardianAlive:true}), /待确认/);
  assert.match(recoveryLabel({pending:true,manual:true}), /人工/);
  assert.match(recoveryLabel({pending:false,guardianAlive:false}), /失联/);
  for (const name of ["OverviewV5","PolicyV5","MobileConsoleV6"]) {
    assert.doesNotMatch(v5(name), /SafeOps (正常|自动回滚守护中)|运行平稳/);
  }
});

test("UI07 totals accept only complete data from the selected time window", async () => {
  const { windowTotals } = await component("v5/ProxyV5");
  const summary = {proxyUp:2**29,proxyDown:2**29,directUp:2**30,directDown:2**30};
  const report = {ok:true,window:"7d",summary};
  assert.deepEqual(windowTotals(report,"7d"), {proxy:1,direct:2});
  for (const stale of [null, {...report,window:"24h"}, {...report,ok:false}, {...report,summary:{}},
      {...report,summary:{...summary,directDown:-1}}]) assert.equal(windowTotals(stale,"7d"),null);
  assert.match(v5("ClientsV5"), /activeSeries\s*=\s*tpData\?\.window === seriesWindow[\s\S]*totalDownBytes.*: undefined/s);
  assert.match(v5("ClientDetailLogsPanel"), /result\?\.client === clientKey.*res.window !== effectiveWindow/s);
  assert.match(read("src/features/proxy/ProxyOverviewTab.tsx"), /if \(ctrl.signal.aborted\) return;.*setReportState\(/s);
});

test("UI08 compact client detail uses UniFi glass header, summary card and quick actions", async () => {
  const { ClientsV5 } = await component("v5/ClientsV5");
  const snap = phoneData();
  for (const online of [true,false]) {
    snap.clients[0].online = online;
    const html = render(ClientsV5,{snap,live:true,subTab:"list",selectedClientId:"test",onOpenFlows() {}});
    const header = html.split('role="tablist"')[0];
    assert.match(header,/aria-label="返回终端列表".*aria-label="查看连接流".*手机测试.*AP-test.*192\.0\.2\.88.*02:00:00:00:00:01.*-42 dBm/s);
    assert.doesNotMatch(header,/返回在线设备/);
    assert.match(header,/测试延迟.*改名.*固定 IP.*限速/s);
    assert.doesNotMatch(header,/唤醒/);
    assert.ok(html.includes("02:00:00:00:00:01"));
  }
});

test("UI09 terminal and detail navigation use UniFi glass header and OutlineSeg without horizontal overflow", async () => {
  const { ClientsV5 } = await component("v5/ClientsV5");
  const html = render(ClientsV5,{snap:phoneData(),live:true,subTab:"list"});
  assert.match(html,/u5-glass-pill.*aria-label="蓝牙终端".*aria-label="时光机"/s);
  assert.match(html,/u5-seg-outline/);
  const detail = render(ClientsV5,{snap:phoneData(),live:true,subTab:"list",selectedClientId:"test"});
  const tabs = detail.split('aria-label="设备详情与日志切换"')[1].split('</div>')[0];
  assert.match(tabs,/u5-seg-outline/);
  assert.deepEqual([...tabs.matchAll(/role="tab"[^>]*>(?:<span>)?([^<]+)/g)].map(m=>m[1]),
    ["概览", "访问", "日志", "DNS"]);
  assert.doesNotMatch(tabs,/overflow-x-auto/);
});

test("UI10 timeline controls keep six periods together and center complete metric pairs", async () => {
  const { ClientDetailLogsPanel } = await component("v5/ClientDetailLogsPanel");
  const html = render(ClientDetailLogsPanel,{client:phoneData().clients[0],tab:"timeline",flows:[]});
  assert.doesNotMatch(html,/窗口下行.{0,180}>0 B</s);
  assert.match(html,/grid-cols-6.*90d.*u5-search.*筛选访问域名.*时间线/s);
  assert.doesNotMatch(html,/导出 CSV/);
  assert.match(html,/text-center sm:grid-cols-4.*窗口下行.*窗口上行.*代理占比.*命中域名/s);
});

test("UI11 both event logs suppress repeated SSIDs and keep event clocks intact", () => {
  const shared = v5("ConnectionLogList");
  assert.ok(shared.includes("!ev.detail?.includes(ev.ssid)"));
  assert.match(shared, /<time[^>]*whitespace-nowrap[^>]*>/);
  assert.match(shared, /title=\{ev.time\}/);
  for (const src of [v5("ClientDetailLogsPanel"), read("src/features/timeline/TimelineView.tsx")]) {
    assert.ok(src.includes("ConnectionLogList"));
  }
});

test("UI12 tablet canvas fits the branch bounds while explicit zoom survives telemetry", async () => {
  const { fitTree } = await vite.ssrLoadModule("/src/components/observe/topologyLayout.ts");
  for (const width of [536,586]) for (const tree of [930,1220]) {
    assert.ok(fitTree(width,880,tree,700,true)*tree <= width-24);
  }
  assert.match(v5("TopologyV5"), /md:hidden.*拓扑图.*户型图/s);
  const src = read("src/components/UniFiFlowTopology.tsx");
  assert.match(src,/right \+ 135.*!narrow && !anchor.current.*last === size \|\| userPositioned.current/s);
  assert.match(read("src/components/HomeFloorplan.tsx"), /弱信号设备.*shrink-0 whitespace-nowrap/s);
});

test("UI13 radio rows expose device icon, live signal and both rates before expanding without mobile subtext clutter", async () => {
  const { HardwareRadioV5 } = await component("v5/HardwareRadioV5");
  const html = render(HardwareRadioV5, {snap:phoneData(),subTab:"radio"});
  assert.match(html, /<summary[^>]*>.*<svg[^>]*>.*手机测试.*-42 dBm.*↑.*↓.*<\/summary>.*协商速率 1200 Mbps/s);
  assert.match(html, /aria-label="无线终端频段筛选".*全部.*5G.*2\.4G.*IoT.*弱信号/s);
  assert.doesNotMatch(html, /功率 0 dBm|5 GHz 功率|3 个射频接口/);
});

test("UI14 overview strips ignore idle devices and adapt to container width", () => {
  const src = v5("OverviewV5");
  assert.match(src, /clientVolume\(c\) > 0 \|\| clientRate\(c\) > 0/);
  // The column says 24 hours. AP totals count from when a device joined and are 0 for wired ones.
  assert.match(src, /dayBytesOf\(dayBytes, c\)/);
  assert.doesNotMatch(src, /totalRxGb|totalTxGb/);
  assert.match(read("src/styles/unifi-v5.css"), /@container .*\.u5-active-strip.*nth-child\(n\+4\)/s);
});

test("UI15 unavailable fan, automatic stop and active PWM are distinct", async () => {
  const { HardwareRadioV5 } = await component("v5/HardwareRadioV5");
  for (const [available,rpm,dutyPct,label] of [[false,0,0,"—"],[true,0,0,"自动停转"],[true,800,47,"47%"]]) {
    const snap = phoneData();
    snap.router.fan = {available,mode:"auto",rpm,dutyPct,pwm:120};
    const row = render(HardwareRadioV5,{snap,subTab:"ports"}).split("PWM 占空比").at(-1).split("平台规格")[0];
    assert.ok(row.includes(label));
    assert.equal(row.includes("寄存器 120"),available);
  }
});

test("UI16 desktop policy selection fits entirely within the scrollable rail", () => {
  const src = read("src/features/proxy/ProxyPolicyTab.tsx");
  assert.match(src, /-mx-[23] flex min-h-0.*overflow-y-auto.*aria-pressed=\{isSel\}.*flex w-full shrink-0.*rounded-(?:lg|\[var\(--u5-r-sm\)\]) px-2.*(?:u5-selected|u5-subtle).*u5-blue/s);
});

test("UI17 mobile entry folds visible groups and leaves internal groups hidden", async () => {
  const { ProxyV5 } = await component("v5/ProxyV5");
  const snap = phoneData();
  (await vite.ssrLoadModule("/src/engine/siteHints.ts")).setProxyView({ hiddenGroups: ["US-Own"] });
  snap.proxyGroups = ["Proxy","Media","US-Own"].map(name=>({id:name,name,mode:"select",selected:"DIRECT",options:["DIRECT","REJECT"]}));
  const html = render(ProxyV5,{snap,subTab:"policy"});
  for (const name of ["Proxy","Media"]) assert.ok(html.includes(name));
  assert.ok(!html.includes("US-Own"));
  const toggles = [...html.matchAll(/<button[^>]*aria-expanded="(true|false)"[^>]*>(.*?)<\/button>/gs)]
    .map(([,open,label]) => [open,label.replace(/<[^>]+>/g,"")]);
  for (const name of ["Proxy","Media","更多操作"]) {
    assert.equal(toggles.find(([,label]) => label.includes(name))?.[0],"false",name);
  }
  assert.doesNotMatch(html, /aria-expanded="true"/);
  assert.match(read("src/features/proxy/ProxyPolicyTab.tsx"), /defaultExpanded.*openGroups\[g\.id\].*Boolean\(policyQuery\.trim\(\)\)/s);
});

test("UI18 batch actions are disclosed on demand and narrow rule sets are lists", () => {
  const src = read("src/features/proxy/ProxyPolicyTab.tsx");
  assert.match(src,/更多操作.*bulkOpen &&.*全部测延迟/s);
  assert.match(src, /<li key=\{rp.id\}.*rp.ruleCount.*<\/li>/s);
  assert.match(src, /route\.at\(-1\).*<LatencyBadge/s);
  const iconSrc = read("src/features/proxy/PolicyGroupIcon.tsx");
  assert.match(iconSrc, /\/download\|\\b\(bt\|pt\)\\b\|aria\|下载\//);
  assert.match(iconSrc, /\/crypto\|btc\|.*<Coins/s);
  assert.match(iconSrc, /\/final\|match\|.*<Route/s);
});

test("UI19 flow targets disambiguate IPv6 and keep domain endings and full titles", async () => {
  const { flowTarget } = await component("v5/ProxyV5");
  const src = read("src/features/proxy/ProxyFlowsTab.tsx");
  assert.match(src, /max-sm:grid-cols-4.*flowFilter === item.id/s);
  assert.equal(flowTarget("2001:db8::1",443),"[2001:db8::1]:443");
  assert.equal(flowTarget("[::1]",53),"[::1]:53");
  assert.equal(flowTarget("test.example",0),"test.example");
  assert.match(src, /formatCompactHost\(host, compact \? 19 : 34\).*text-left" title=\{text\}.*shrink-0.*flowTarget\(selectedFlow\.destination, selectedFlow\.port\)/s);
});

test("UI20 container details keep short equal tabs and wrap long identity fields", () => {
  const src = read("src/features/docker/DockerContainerDetail.tsx");
  assert.match(src, /<CapsuleSeg.*max-sm:\[&>button\]:flex-1.*趋势.*配置.*日志.*路由/s);
  assert.match(src, /whitespace-normal \[overflow-wrap:anywhere\].*active.image/s);
  assert.match(src, /\[overflow-wrap:anywhere\].*active.role/s);
});

test("UI21 storage retains both the path leaf and the full path and allows directory wrapping", () => {
  const src = read("src/components/tools/StorageDeepPanel.tsx");
  assert.match(src,/fullPath\.split.*\.pop\(\).*<summary.*shortPath.*group-open:inline.*fullPath/s);
  assert.match(src, /\[overflow-wrap:anywhere\] sm:truncate.*t.name/s);
});

test("UI22 gateway settings uses iOS grouped index on mobile, lease times and long commands stay available", () => {
  assert.match(v5("SettingsV5"), /mobileGroups.*网关设置.*onOpenSetting=\{onSelectSection\}/s);
  assert.match(read("src/components/gateway/DhcpLedgerPanel.tsx"), /<summary.*r.name.*r.ip.*r.mac.*<\/summary>.*租约到期.*最后在线/s);
  assert.match(read("src/components/tools/CrontabPanel.tsx"), /<summary.*group-open:whitespace-pre-wrap.*job.command/s);
});

test("UI23 restoring a saved route resets the dock baseline and cancels stale frames", () => {
  assert.match(read("src/hooks/useRouter.ts"), /window\.scrollTo.*homelab:scroll-restored.*cancelAnimationFrame\(restoreFrame\)/s);
  assert.match(v5("UniFiShell"), /onRestore = .*lastScrollRef.current = window.scrollY;.*setDockCollapsed\(false\).*removeEventListener\("homelab:scroll-restored"/s);
});

test("UI24 global design-system guard prevents stray full-pill switchers and inconsistent control radii", async () => {
  const { readdirSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const walk = (dir) => {
    const out = [];
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) out.push(...walk(p));
      else if (p.endsWith(".tsx")) out.push(p);
    }
    return out;
  };
  const violations = [];
  for (const file of walk("src/components")) {
    const src = read(file);
    const lines = src.split("\n");
    lines.forEach((line, idx) => {
      if (/u5-capsule-seg[^>]*rounded-full/.test(line)) {
        violations.push(`${file}:${idx + 1} segmented container uses rounded-full`);
      }
      if (/(?:u5-btn)[^\n"]*!?(?:rounded-full)/.test(line)) {
        violations.push(`${file}:${idx + 1} button uses rounded-full instead of --ui-ctrl-radius`);
      }
    });
  }
  assert.deepEqual(violations, []);
  const css = read("src/styles/unifi-v5.css");
  assert.doesNotMatch(css, /\.u5-seg-outline-btn\.on\s*\{[^}]*border-color:\s*color-mix\([^)]*--u5-blue/);
  assert.match(read("src/index.css"), /font-family:\s*-apple-system,\s*BlinkMacSystemFont,\s*"SF Pro Text"/);
});

test("filters and the searches beside them share one fill and one line", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../src/styles/unifi-v5.css", import.meta.url), "utf8");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => ({ sel: sel.replace(/\/\*[\s\S]*?\*\//g, "").split(",").map((x) => x.trim()), body }));
  for (const name of [".u5-capsule-seg", ".u5-search"]) {
    const fills = rules.filter((r) => r.sel.includes(name)).flatMap((r) => [...r.body.matchAll(/(?:background|border): [^;]+;/g)].map((m) => m[0]));
    assert.deepEqual(fills, ["background: var(--u5-pill-track);", "border: 1px solid var(--u5-ctrl-line);"], name);
  }
});

test("every hop on the connection path has an icon and weak Wi-Fi is not shown as healthy", async () => {
  const { ClientPathStrip } = await component("v5/ClientPathStrip");
  const client = { id: "c", name: "Lamp", kind: "ceiling-light", ip: "192.0.2.10", band: "2.4g", signalDbm: -76, online: true, uplinkNodeId: "ap1", ssid: "Home" };
  const snap = { apNodes: [{ id: "ap1", name: "AP", online: true, backhaul: "2.5G" }], ports: [], router: { ispCarrierId: "telecom", ispName: "ISP", wan1LatencyMs: 3, gatewayIp: "192.0.2.1" }, wanOnline: true };
  for (const compact of [false, true]) {
    const html = render(ClientPathStrip, { client, snap, compact });
    assert.equal(html.match(/data-hop/g).length, 4);
    assert.equal(html.match(/id="hgBe6500Side"/g).length, 1);
    assert.match(html, /china-telecom\.svg/);
    assert.match(html, /text-\[var\(--u5-bad\)\]/);
  }
});

test("retired control styles and the second icon set stay gone", async () => {
  const { readdirSync } = await import("node:fs");
  const files = readdirSync("src", { recursive: true }).map(String).filter((f) => /\.(tsx?|css)$/.test(f));
  const retired = /\bu5-(?:pill-btn|pill-search|side-search|toolbar-search)\b|\btool-input\b|\bu5-seg(?:-item)?(?=[\s"`{.,:])|\bui-(?:segment-active|segments|action|icon-button)\b|\bctrl-(?:sm|md|lg)\b|\bfont-mono-num\b|\bSegmentedControl\b|lucide-react/;
  const hits = [];
  for (const f of files) {
    read(`src/${f}`).split("\n").forEach((line, i) => {
      if (retired.test(line)) hits.push(`src/${f}:${i + 1}`);
      // A filled blue button drawn by hand instead of u5-btn-primary.
      if (/className="[^"]*inline-flex h-(?:8|9)[^"]*bg-\[var\(--u5-blue\)\][^"]*text-white/.test(line)) hits.push(`src/${f}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, []);
  // Tinted labels share .u5-badge instead of drawing their own pill.
  const pills = files.filter((f) => f.endsWith(".tsx")).flatMap((f) => [...read(`src/${f}`).matchAll(/<span\s+className=(?:"|\{`)([^"`]*)/g)]
    .filter(([, c]) => /\brounded-full\b/.test(c) && /\bpx-/.test(c) && /-soft\)\]|--u5-subtle\)\]/.test(c) && !/absolute|md:px|u5-badge|backdrop-blur|sm:rounded-full/.test(c)).map(([, c]) => `${f}: ${c}`));
  assert.deepEqual(pills, []);
  assert.equal(JSON.parse(read("package.json")).dependencies["lucide-react"], undefined);
});

test("selecting something changes its colour, never the width of its text", async () => {
  const { readdirSync } = await import("node:fs");
  const files = readdirSync("src", { recursive: true }).map(String);
  const hits = [];
  const weight = (c) => c.match(/font-(?:normal|medium|semibold|bold)/)?.[0] ?? "";
  for (const f of files.filter((x) => x.endsWith(".tsx"))) {
    for (const [, a, b] of read(`src/${f}`).matchAll(/\?\s*"([^"]*)"\s*:\s*"([^"]*)"/g)) {
      if (weight(a) !== weight(b)) hits.push(`${f}: ${a} | ${b}`);
    }
  }
  for (const f of files.filter((x) => x.endsWith(".css"))) {
    for (const [, sel, body] of read(`src/${f}`).replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/\.on\b|\.active\b|\[aria-(?:pressed|selected|current)|:hover|:active/.test(sel) && /font-(?:weight|size)|letter-spacing/.test(body)) hits.push(`${f}: ${sel.trim()}`);
    }
  }
  assert.deepEqual(hits, []);
  assert.match(read("src/index.css"), /"SF Pro Text"[^;]*;\s*font-variant-numeric: tabular-nums;/);
});

test("the product version comes from package.json", async () => {
  const { readdirSync } = await import("node:fs");
  const files = readdirSync("src", { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f));
  assert.deepEqual(files.filter((f) => /HomeLab OS v?\d/.test(read(`src/${f}`))), []);
  assert.match(read("src/lib/version.ts"), /import \{ version \} from "\.\.\/\.\.\/package\.json"/);
});
