import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { api, routes } from "../demo/api.ts";
import { devices, rate, state, wan } from "../demo/home.ts";
import { proxies } from "../demo/proxy.ts";

const get = async (path, init) => {
  const res = await api(new URL(path, "http://demo/api/v1/"), init);
  return { status: res.status, body: await res.json() };
};
const post = (path, body) => get(path, { method: "POST", body: JSON.stringify(body) });

// The demo runs without a toast area here.
globalThis.window ??= globalThis;
const element = () => ({ setAttribute() {}, toggleAttribute() {}, append() {} });
globalThis.document ??= { querySelector: () => null, createElement: element, body: element() };

test("every request the page can make is answered or refused on purpose", () => {
  const files = readdirSync("src", { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f) && !f.startsWith("i18n"));
  const used = new Set(files.flatMap((f) => [...readFileSync(`src/${f}`, "utf8").matchAll(/["`]\/api\/v1\/([a-z0-9/_-]*[a-z0-9])/g)].map((m) => m[1])));
  const refused = new Set([
    "auth/login", "bluetooth/alias", "cameras/stream", "control/upnp/revoke", "control/wol", "dhcp/static", "files/batch-rename", "files/delete", "files/mkdir", "files/move",
    "files/raw", "files/upload", "floorplan/surveys", "floorplan/surveys/capture", "floorplan/surveys/mark-moved", "nikki/action", "nikki/dns-rewrites",
    "notify/test", "service", "system/backup", "system/config-restore", "system/reboot", "system/sqm", "system/wan-reconnect",
  ]);
  const streams = ["speedtest/stream", "proxy-speedtest/stream", "tools/docker/logs/stream"];
  const known = new Set([...Object.keys(routes.GET), ...Object.keys(routes.POST), ...refused, ...streams, "docker"]);
  assert.ok(used.size > 80);
  assert.deepEqual([...used].filter((path) => !known.has(path)).sort(), []);
});

test("every read works without an error", async () => {
  for (const path of Object.keys(routes.GET)) if (path !== "lan-speed/down") assert.equal((await get(path)).status, 200, path);
});

test("the device rates add up to the internet line", () => {
  const ts = Date.now();
  const sum = devices.reduce((a, d) => a + rate(d, "down", ts), 0);
  assert.ok(Math.abs((sum / 8) * 1e6 - wan(ts).down) < 2);
});

test("pausing a device stops it from now on and leaves its past alone", async () => {
  const d = devices.find((x) => x.name === "MacBook Pro 14"), before = Date.now() - 60e3, past = rate(d, "down", before);
  await post("control/device", { action: "pause", mac: d.mac, duration: "1h" });
  assert.equal(rate(d, "down", Date.now()), 0);
  assert.equal(rate(d, "down", before), past);
  assert.equal((await get("control/status")).body.devices[0].mac, d.mac);
  await post("control/device", { action: "release", mac: d.mac });
  assert.ok(rate(d, "down", Date.now()) > 0);
  assert.equal(state.paused.size, 0);
});

test("choosing another node changes the group and its connections", async () => {
  const group = Object.values(proxies).find((p) => p.type === "Selector" && p.all.length > 3 && p.name !== "GLOBAL");
  const next = group.all.find((n) => n !== group.now);
  assert.equal((await post("mihomo/select", { group: group.name, name: next })).body.ok, true);
  assert.equal((await get("telemetry")).body.mihomo.selections[group.name], next);
});

test("changes to a router are refused, not faked", async () => {
  for (const path of ["system/reboot", "files/delete", "system/port-forwards", "system/crontab", "nikki/action", "something/new"]) {
    const { status, body } = await post(path, {});
    assert.equal(status, 403, path);
    assert.equal(body.ok, false, path);
  }
});

test("the console itself does not contain the demo", () => {
  for (const f of readdirSync("src", { recursive: true }).map(String).filter((x) => /\.tsx?$/.test(x))) assert.doesNotMatch(readFileSync(`src/${f}`, "utf8"), /from "[./]*\/demo\//, f);
  assert.doesNotMatch(readFileSync("index.html", "utf8"), /demo/);
});
