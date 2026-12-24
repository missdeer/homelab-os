import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { createLiveBaseSnapshot, mergeLiveTelemetry } from "../src/engine/liveAdapter.ts";
import { classifyWifiRssi, wifiSignalColorVar, wifiSignalTextClass } from "../src/lib/signalTone.ts";

test("Wi-Fi grades have distinct text and chart colours at their RSSI boundaries", () => {
  const readings = [-55, -65, -72, -73, undefined];
  assert.deepEqual(readings.map(classifyWifiRssi), ["excellent", "good", "fair", "poor", "unknown"]);
  assert.equal(new Set(readings.map(wifiSignalTextClass)).size, readings.length);
  assert.equal(new Set(readings.map(wifiSignalColorVar)).size, readings.length);
});

test("Hardware views use reported measurements, including a stopped fan, and clear missing samples", async (t) => {
  const vite = await createServer({
    configFile: false,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    esbuild: { jsx: "automatic" },
    server: { middlewareMode: true, watch: null, hmr: false, ws: false },
  });
  t.after(() => vite.close());
  const { N150ChassisTwin, PortInspector, FrontPorts } = await vite.ssrLoadModule("/src/components/N150ChassisTwin.tsx");
  const { N150Chassis, N150Defs, activityInterval, frontKeys } = await vite.ssrLoadModule("/src/components/N150Chassis.tsx");
  await t.test("dragging, shortest preset turns and framing on phones and desktop", async () => {
    const { shell, dragIntent, framePose, stableOrbitScale, projectCord, orbitPose, presetPose, tappedView, visibleFace } = await vite.ssrLoadModule("/src/components/useChassisOrbit.ts");
    assert.equal(dragIntent(1, 2, true), "tap");
    assert.equal(dragIntent(3, 18, true), "scroll");
    assert.equal(dragIntent(0, 10, false), "rotate");
    assert.equal(dragIntent(-20, 8, true), "rotate");
    assert.ok(Math.abs(shell.height / shell.width - 280 / 966) < .002);
    const rear = presetPose("rear", 0);
    assert.equal(tappedView("top", rear, false, "top"), "rear");
    assert.equal(visibleFace(rear), "rear");
    assert.equal(tappedView("top", rear, false), "top");
    assert.equal(tappedView("top", presetPose("top", 152), false), "front");
    assert.equal(tappedView("rear", rear, false), "front");
    assert.equal(tappedView("front", presetPose("front", 0), false), "rear");
    assert.equal(tappedView("rear", {yaw: 45, pitch: 18}, true), "rear");
    assert.equal(visibleFace(orbitPose(rear, 320, 0, 320, 126)), "front");
    assert.equal(visibleFace(orbitPose(rear, 640, 0, 320, 126)), "rear");
    assert.equal(orbitPose(rear, 0, -400, 348, 156).pitch, 0);
    assert.equal(orbitPose(rear, 0, 400, 348, 156).pitch, 90);
    assert.equal(presetPose("front", -123).yaw, -180);
    assert.equal(presetPose("rear", 345).yaw, 360);
    assert.deepEqual(presetPose("top", 165), {yaw: 180, pitch: 90});
    const preset = framePose(rear, 132, 66, false);
    assert.ok(Math.abs(preset.height / preset.width - .465) < .025);
    for (const yaw of [0, 180]) {
      const {project} = framePose({yaw, pitch:0}, 348, 164);
      for (const x of [-405,405]) {
        // The far and near openings of the ventilation channels line up head on.
        const front = project(x, 0, -shell.depth/2), back = project(x, 0, shell.depth/2);
        assert.ok(Math.hypot(front.u - back.u, front.v - back.v) < 1e-6);
      }
    }
    for (let yaw = -360; yaw <= 360; yaw += 10) {
      for (const view of ["rear", "front", "top"]) {
        const pose = presetPose(view, yaw);
        assert.equal(visibleFace(pose), view);
        assert.ok(Math.abs(pose.yaw - yaw) <= (view === "top" ? 90 : 180));
      }
      for (const pitch of [0, 23, 45, 60, 90]) {
        for (const [w,h] of [[268,126], [348,156]]) {
          const box = framePose({yaw, pitch}, w, h);
          for (const side of [-1,1]) {
            const cord = projectCord(box.project, 260, 10, side * 287, side, 25);
            assert.match(cord.d, /^M0,0C/);
            assert.doesNotMatch(cord.d, /NaN|Infinity/);
            assert.ok(cord.end.every(Number.isFinite));
          }
          assert.ok(box.scale > 0 && box.width <= w - 10 && box.height <= h - 10);
        }
      }
    }
    // The orbit scale is fixed, including during a switch between presets.
    for (const [w, h] of [[358, 228], [540, 256]]) {
      const locked = stableOrbitScale(w, h);
      const scales = new Set();
      for (const yaw of [0, 35, 45, 90, 135, 180, 270, 360]) {
        for (const pitch of [0, 20, 45, 90]) {
          const framed = framePose({ yaw, pitch }, w, h, true, locked);
          scales.add(framed.scale);
          assert.equal(framed.x, 0);
        }
      }
      assert.equal(scales.size, 1);
      assert.equal([...scales][0], locked);
    }
  });
  await t.test("interactive orbit preserves constant 3D perspective and fixed orbit centre", async () => {
    const { framePose, stableOrbitScale, shell } = await vite.ssrLoadModule("/src/components/useChassisOrbit.ts");
    for (const [w, h] of [[260, 260], [330, 320], [540, 372]]) {
      const scale = stableOrbitScale(w, h);
      const centre = framePose({ yaw: 0, pitch: 0 }, w, h, true, scale);
      for (const yaw of [0, 3, 34, 90, 177, 180, -180]) {
        for (const pitch of [0, 5, 10, 15, 19.9, 20, 20.1, 35, 60, 90]) {
          const frame = framePose({ yaw, pitch }, w, h, true, scale);
          assert.match(frame.transform, /perspective\(2550px\)/);
          assert.equal(frame.x, centre.x);
          assert.equal(frame.y, centre.y);
        }
      }
      // At default rear/front 20° tilt, the near port face must be clearly wider than the far top edge.
      for (const [yaw, nearZ, farZ] of [[0, shell.depth / 2, -shell.depth / 2], [180, -shell.depth / 2, shell.depth / 2]]) {
        const frame = framePose({ yaw, pitch: 20 }, w, h, true, scale);
        const spanAt = (y, z) => Math.abs(frame.project(shell.width / 2, y, z).u - frame.project(-shell.width / 2, y, z).u);
        const nearTop = spanAt(-shell.height / 2, nearZ);
        const nearBot = spanAt(shell.height / 2, nearZ);
        const farTop = spanAt(-shell.height / 2, farZ);
        assert.ok(nearTop > farTop * 1.2, `yaw ${yaw}: nearTop ${nearTop} should clearly exceed farTop ${farTop}`);
        assert.ok(nearBot > farTop * 1.15, `yaw ${yaw}: nearBot ${nearBot} should clearly exceed farTop ${farTop}`);
      }
    }
  });
  await t.test("diagonal top views keep the case and power lead clear of the title and port controls", async () => {
    const { framePose, stableOrbitScale, shell, projectCord, panelScaleY } = await vite.ssrLoadModule("/src/components/useChassisOrbit.ts");
    for (const [w, h] of [[260, 260], [330, 320], [540, 372]]) {
      const scale = stableOrbitScale(w, h);
      for (let yaw = 0; yaw < 360; yaw += 5) {
        for (const pitch of [0, 20, 45, 60, 75, 77, 90]) {
          const { project, x, y } = framePose({ yaw, pitch }, w, h, true, scale);
          const fits = (u, v) => {
            assert.ok(Math.abs(x + u * scale) <= w / 2 && Math.abs(y + v * scale) <= h / 2,
              `${w}x${h} yaw ${yaw} pitch ${pitch}: projected point outside stage`);
          };
          for (const dx of [-shell.width / 2, shell.width / 2]) {
            for (const dy of [-shell.height / 2, shell.height / 2]) {
              for (const dz of [-shell.depth / 2, shell.depth / 2]) {
                const corner = project(dx, dy, dz);
                fits(corner.u, corner.v);
              }
            }
          }
          const dc = [-276, 23 * panelScaleY, shell.depth / 2 + 59];
          const start = project(...dc);
          const { end } = projectCord(project, ...dc, 1, -37);
          fits(start.u + end[0], start.v + end[1]);
        }
      }
    }
  });
  const fan = {
    available: true,
    chip: "ITE IT8784E (it8728)",
    mode: "auto",
    rpm: 0,
    cpuPeciC: 39,
    boardTempC: 42,
    vrmTempC: 47,
    autoStopC: 37,
    autoStartC: 40,
    autoRampC: 45,
    autoFullC: 75,
    autoStartPct: 100,
  };
  const hardwareIo = {
    hdmi: "connected",
    dp: "disconnected",
    diskActiveMBs: 0,
    usbDevices: [],
    usb2Slots: [{ state: "empty" }, { state: "empty" }],
    usb3Slots: [{ state: "connected" }, { state: "empty" }],
  };
  const live = {
    timestamp: 1000,
    system: { fan, fanRpm: 0, hardwareIo },
    ports: [
      {
        id: "eth0",
        status: "up-2.5g",
        speedMbps: 2500,
        duplex: "Full",
        ratesValid: true,
        rxMbps: 2.5,
        txMbps: 1.1,
        crcErrors: 2,
      },
    ],
  };
  const snap = mergeLiveTelemetry(createLiveBaseSnapshot(), live);
  const render = (feed) => renderToStaticMarkup(createElement(N150ChassisTwin, { snap, feed }));
  const html = render("live");
  assert.equal(snap.router.fanRpm, 0);
  const css = (await import("node:fs")).readFileSync(new URL("../src/components/n150.css", import.meta.url), "utf8");
  assert.match(css, /\.bk-drawing\s*\{[^}]*height: clamp\(150px, 19dvh, 164px\)/);
  assert.doesNotMatch(css, /\.bk-inspector\s*\{[^}]*min-height/);
  const chassis = html;
  assert.match(chassis, /fill="transparent" data-port="ETH0"/);
  assert.doesNotMatch(chassis, /bk-chosen|bk-outline/);
  // All three faces stay attached to one rotor when the view changes.
  assert.equal(chassis.match(/class="bk-orbit"/g)?.length, 1);
  assert.equal(chassis.match(/data-face="(front|rear)"/g)?.length, 2);
  assert.equal(chassis.match(/fill="url\(#bk-blade\)"/g)?.length, 7);
  assert.match(chassis, /tabindex="0"[^>]*aria-label="机箱/i);
  assert.match(css, /touch-action: pan-y pinch-zoom/);
  assert.match(css, /transform-style: preserve-3d/);
  assert.doesNotMatch(chassis, /bk-views|aria-label="机箱视角"/);
  assert.match(chassis, /aria-label="查看内部"/);
  assert.match(chassis, /data-face="top"/);
  const rail = html.split('aria-label="以太网端口"')[1].split('<div class="bk-inspector')[0];
  assert.deepEqual([...rail.matchAll(/<strong>(ETH\d)<\/strong>/g)].map(m => m[1]), ["ETH0", "ETH1", "ETH2", "ETH3", "ETH4", "ETH5"]);
  assert.doesNotMatch(rail, /DC-12V/);
  assert.equal(rail.match(/class="bk-socket"/g)?.length, 6);
  assert.match(rail, /data-link="up" aria-pressed="true"><strong>ETH0/);
  assert.match(rail, /上传 Mbps <\/span>1.1.*下载 Mbps <\/span>2.5/);
  assert.match(render("paused"), /data-link="unknown" aria-pressed="true">.*?class="bk-negotiated">—/s);
  await t.test("only measured traffic on linked ports pulses, capped at 2.5 Hz", () => {
    const port = snap.ports.find(p => p.id === "ETH0");
    for (const change of [{status:"down"}, {ratesValid:false}, {rxMbps:0,txMbps:0}, {rxMbps:-1}, {txMbps:NaN}]) {
      assert.equal(activityInterval({...port,...change}), undefined);
    }
    assert.equal(activityInterval(), undefined);
    const fast = activityInterval({...port, rxMbps:2500});
    assert.equal(fast, 400);
    assert.ok(fast < activityInterval(port));
    assert.ok(activityInterval(port) < activityInterval({...port, rxMbps:0.01, txMbps:0}));
    assert.equal(chassis.match(/class="bk-activity"/g)?.length, 1);
    assert.match(css, /data-visible="false".*?bk-activity.*?animation: none/s);
    assert.match(css, /prefers-reduced-motion: reduce.*?bk-activity.*?animation: none/s);
    assert.doesNotMatch(render("paused"), /class="bk-activity"|data-plugged="true"/);
  });
  await t.test("single N150Chassis renders static compact mode without duplicate mini assets or active cables", async () => {
    const small = renderToStaticMarkup(createElement(N150Chassis, { size: 132, ports: snap.ports }));
    assert.match(small, /class="bk-shadow"/);
    assert.equal(small.match(/class="bk-vent"/g)?.length, 2);
    assert.equal(small.match(/class="bk-side"/g)?.length, 2);
    assert.match(small, /data-face="top".*data-face="rear"/s);
    assert.doesNotMatch(small, /bk-lead|data-port|bk-activity|tabindex|bk-drawing|bk-mini-/);
    const defs = renderToStaticMarkup(createElement(N150Defs));
    assert.match(defs, /id="bk-body"/);
    assert.doesNotMatch(defs, /bk-mini-lid|bk-mini-rear/);
    assert.equal(chassis.match(/class="bk-vent"/g)?.length, 2);
    assert.equal(chassis.match(/width:29px;height:610px/g)?.length, 4);
    assert.equal(chassis.match(/fill-rule="evenodd"/g)?.length, 4);
    assert.doesNotMatch(chassis, /clip-path=/);
    assert.match(chassis, /data-kind="dc" data-plugged="true" data-port="DC-12V"/);
    assert.equal(chassis.match(/data-kind="rj45" data-plugged="true"/g)?.length, 1);
    assert.match(chassis, /data-kind="rj45" data-plugged="true" data-port="ETH0".*?bk-insert" style="width:64px.*?bk-latch.*?offset="\.56".*?offset="\.92".*?stop-opacity="0"/s);
    const idle = renderToStaticMarkup(createElement(N150Chassis, {view:"rear",online:true,ports:[
      {...snap.ports[0], id:"ETH2", status:"up-1g", ratesValid:true, rxMbps:0, txMbps:0},
      {...snap.ports[0], id:"ETH3", status:"down"},
    ]}));
    assert.match(idle,/data-plugged="true" data-port="ETH2"/);
    assert.doesNotMatch(idle,/data-plugged="true" data-port="ETH3"|class="bk-activity"/);
    assert.doesNotMatch(chassis, /data-kind="usb-a"/);
    const { ChassisLead, cordFlowProfile } = await vite.ssrLoadModule("/src/components/ChassisLead.tsx");
    const usb = renderToStaticMarkup(createElement(ChassisLead,{id:"USB 3.0 #1",kind:"usb-a",x:368,y:316,spread:0,plugged:true}));
    assert.match(usb,/data-kind="usb-a" data-plugged="true".*?data-side="-1"/s);
    // Live RJ45 cord light pulses scale logarithmically with measured Mbps and preserve cable feathering
    assert.equal(cordFlowProfile(undefined), null);
    assert.equal(cordFlowProfile(0), null);
    assert.equal(cordFlowProfile(0.01), null);
    const slowFlow = cordFlowProfile(0.5);
    const fastFlow = cordFlowProfile(120);
    assert.ok(slowFlow && fastFlow && fastFlow.durationMs < slowFlow.durationMs && fastFlow.opacity > slowFlow.opacity);
    const wanCord = renderToStaticMarkup(createElement(ChassisLead, {
      id: "ETH0", kind: "rj45", x: 280, y: 330, spread: -25, plugged: true, isWan: true, rxMbps: 42, txMbps: 4,
    }));
    assert.match(wanCord, /class="bk-cord-flow bk-cord-in" data-flow="down"/);
    assert.match(wanCord, /class="bk-cord-flow bk-cord-out" data-flow="up"/);
    const lanCord = renderToStaticMarkup(createElement(ChassisLead, {
      id: "ETH1", kind: "rj45", x: 372, y: 330, spread: -15, plugged: true, isWan: false, rxMbps: 2, txMbps: 38,
    }));
    assert.match(lanCord, /class="bk-cord-flow bk-cord-out" data-flow="down"/);
    assert.match(lanCord, /class="bk-cord-flow bk-cord-in" data-flow="up"/);
    const idleCord = renderToStaticMarkup(createElement(ChassisLead, {
      id: "ETH2", kind: "rj45", x: 464, y: 330, spread: -5, plugged: true, isWan: false, rxMbps: 0, txMbps: 0,
    }));
    assert.doesNotMatch(idleCord, /bk-cord-flow/);
  });
  const paused = renderToStaticMarkup(createElement(PortInspector, {
    id: "ETH0", clients: [], frames: [{ at: 1000, ports: snap.ports }],
  }));
  assert.match(paused, /端口时光机.*bk-detail.*↑1.1.*↓2.5.*CRC 2/s);
  assert.doesNotMatch(paused, /bk-port-stats|链路断开|等待下一次采样/);
  const missing = renderToStaticMarkup(createElement(PortInspector, {
    id: "ETH0", port: snap.ports.find(p => p.id === "ETH0"), clients: [],
    frames: [{ at: 1000, ports: snap.ports }, { at: 2000, ports: [] }],
  }));
  assert.match(missing, /回看端口采样.*CRC —/s);
  assert.doesNotMatch(missing.split("bk-detail")[1].split("</details>")[0], /↓2.5|↑1.1/);
  assert.equal(snap.router.hardwareIo, hardwareIo);
  assert.match(html, /起步 PWM 100%/);
  assert.match(html, /2500 Mbps \/ Full/);
  assert.match(html, /CRC 2/);
  assert.match(html, /bk-power.*DC-12V 电源与 CPU 功耗/s);
  assert.match(html, /bk-compact bk-port-stats">.*2.5G \/ 全双工.*↑1.1.*↓2.5/s);
  assert.match(css, /\.bk-ports\s*\{\s*grid-template-columns: repeat\(6, minmax\(0, 1fr\)\)/);
  assert.match(css, /@container \(max-width: 425px\)[\s\S]*?\.bk-wide\s*\{\s*display: none;/);
  assert.match(html, /预设参数.*原厂静音.*日常均衡.*积极散热/s);
  assert.match(html, /已停转/);
  assert.match(css, /\.bk-segments button\[aria-pressed="true"\].*?var\(--u5-shadow-seg\)/s);
  assert.match(html, /↓2.5/);
  assert.doesNotMatch(render("paused"), /起步 PWM|2500 Mbps|↓2.5|智能停转/);
  const front = renderToStaticMarkup(
    createElement(N150Chassis, { view: "front", ports: [], io: hardwareIo, online: true }),
  );
  await t.test("compact rear rates and all twelve front selectors use the matching panel artwork", () => {
    assert.match(css, /[.]bk-port-live\s*\{[^}]*display: inline-flex/);
    assert.match(rail, /data-speed="2500" data-link="up"/);
    assert.match(css, /data-speed="2500"/);
    assert.match(css, /[.]bk-front\s*\{\s*grid-template-columns: repeat\(12,/);
    assert.match(css, /[.]bk-front\s*\{\s*grid-template-columns: repeat\(6,/);
    assert.doesNotMatch(css, /data-stack|grid-auto-flow: column/);
    const panel = renderToStaticMarkup(createElement(N150Chassis, { view: "front", ports: [], io: hardwareIo, online: true, artPrefix:"front" }));
    const bar = renderToStaticMarkup(createElement(FrontPorts,{ active:"HDMI", io:hardwareIo, artPrefix:"front" }));
    assert.equal(frontKeys.length,12);
    assert.equal(bar.match(/aria-pressed="true"/g)?.length,1);
    assert.match(bar,/aria-pressed="true" aria-label="HDMI \/ 已连接"/);
    assert.match(bar,/aria-label="DP \/ 未连接"/);
    frontKeys.forEach((key,i) => {
      assert.ok(panel.includes(`id="front-${i}"`),key);
      assert.ok(bar.includes(`href="#front-${i}"`) && bar.includes(`aria-label="${key} /`),key);
    });
  });
  assert.match(front, /CONSOLE/);
  assert.match(front, /SIM-1/);
  assert.equal(front.match(/stroke="#52e6ff"/g)?.length, 1);
  const top = renderToStaticMarkup(createElement(N150Chassis, { view: "top", ports: [], rpm: 0 }));
  assert.equal(top.match(/fill="url\(#bk-blade\)"/g)?.length, 7);
  assert.doesNotMatch(top, /will-change:transform/);
  const stopped = mergeLiveTelemetry(snap, { ...live, system: { fan: { available: false }, fanRpm: 0 } });
  assert.equal(stopped.router.fanRpm, undefined);
  assert.equal(stopped.router.hardwareIo, undefined);
  const moving = mergeLiveTelemetry(snap, { ...live, system: { fan: { ...fan, rpm: 1520 }, fanRpm: 1520 } });
  assert.equal(moving.router.fanRpm, 1520);

  const { N150ExplodedView, ExplodedInspector } = await vite.ssrLoadModule("/src/components/N150ExplodedView.tsx");
  const explodedStorage = [
    {
      id: "nvme-docker",
      name: "NVMe Docker & 应用盘",
      model: "Samsung SSD 970 EVO 250GB",
      busType: "Built-in",
      interface: "M.2 NVMe",
      mountPoint: "/mnt/nvme-docker",
      filesystem: "ext4",
      role: "Docker",
      totalGb: 225.8,
      usedGb: 4.4,
      tempC: 43,
      healthPct: 100,
      powerOnHours: 100,
      tbwTb: 1,
      readMBs: 1.2,
      writeMBs: 0.4,
      state: "active",
    },
    {
      id: "sata-data",
      name: "数据盘",
      model: "ST1000LM035-1RK1",
      busType: "Built-in",
      interface: "Internal SATA 3.0",
      mountPoint: "/mnt/sata2-2",
      filesystem: "exFAT",
      role: "影音",
      totalGb: 931.3,
      usedGb: 558.2,
      tempC: 0,
      healthPct: 100,
      powerOnHours: 100,
      tbwTb: 0,
      readMBs: 0,
      writeMBs: 0,
      state: "standby",
    },
  ];
  const explodedLive = renderToStaticMarkup(
    createElement(N150ExplodedView, {
      router: { ...snap.router, tempC: 33, cpuPowerW: 0.7, memUsedGb: 1.3, memTotalGb: 15.4 },
      storage: explodedStorage,
      ports: snap.ports,
      fan,
      io: hardwareIo,
      online: true,
      exploded: true,
      selected: "board",
      onSelect: () => {},
    }),
  );
  assert.match(explodedLive, /CPU 39°C \/ 1\.3\/15\.4 GB/);
  assert.match(explodedLive, /RAPL 0\.7 W/);
  assert.match(explodedLive, /NVMe 43°C \/ SATA 休眠/);
  assert.match(explodedLive, /0 RPM \/ 智能停转/);
  assert.match(explodedLive, /data-fan-rpm="0"/);
  assert.doesNotMatch(explodedLive, /\u00b7/);

  const explodedSpinning = renderToStaticMarkup(
    createElement(N150ExplodedView, {
      router: snap.router,
      storage: explodedStorage,
      ports: snap.ports,
      fan: { ...fan, rpm: 2500 },
      io: hardwareIo,
      online: true,
      exploded: true,
      selected: "cooling",
      onSelect: () => {},
    }),
  );
  assert.match(explodedSpinning, /data-fan-rpm="2500"/);
  assert.match(explodedSpinning, /2500 RPM/);
  const { changeSpin, sampleSpin } = await vite.ssrLoadModule("/src/components/FanRotor.tsx");
  const starting = changeSpin(undefined, 1500, 0);
  assert.equal(sampleSpin(starting, 0).rpm, 0);
  assert.equal(sampleSpin(starting, 375).rpm, 750);
  const cruising = sampleSpin(starting, 1000);
  assert.equal(cruising.rpm, 1500);
  // At 1500 RPM a quarter turn is 10 ms, regardless of refresh rate.
  assert.equal((sampleSpin(starting, 1010).angle - cruising.angle + 360) % 360, 90);
  const stopping = changeSpin(starting, 0, 1000);
  assert.deepEqual(sampleSpin(stopping, 1000), cruising);
  assert.equal(sampleSpin(stopping, 1575).rpm, 750);
  assert.equal(sampleSpin(stopping, 2150).rpm, 0);
  assert.deepEqual(sampleSpin(stopping, 2150), sampleSpin(stopping, 4000));
  const restarted = changeSpin(stopping, 2000, 1400);
  assert.deepEqual(sampleSpin(restarted, 1400), sampleSpin(stopping, 1400));

  const explodedOffline = renderToStaticMarkup(
    createElement(N150ExplodedView, {
      router: { ...snap.router, tempC: 33, cpuPowerW: 0.7, memUsedGb: 1.3, memTotalGb: 15.4 },
      storage: explodedStorage,
      ports: snap.ports,
      fan: undefined,
      io: undefined,
      online: false,
      exploded: true,
      selected: "storage",
      onSelect: () => {},
    }),
  );
  assert.doesNotMatch(explodedOffline, /NVMe 43°C|RAPL 0\.7 W|2500 RPM/);

  const storageInspector = renderToStaticMarkup(
    createElement(ExplodedInspector, {
      layer: "storage",
      router: snap.router,
      storage: explodedStorage,
      ports: snap.ports,
      fan,
      io: hardwareIo,
      online: true,
      status: "",
    }),
  );
  assert.match(storageInspector, /Samsung SSD 970 EVO 250GB/);
  assert.match(storageInspector, /休眠中/);
  assert.doesNotMatch(storageInspector, /\u00b7/);
});
