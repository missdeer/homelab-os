import { tr } from "../../../i18n/index.ts";
import type { ApRadioNode, ClientDevice } from "../../../types/network";
import type { ApCoordsMap, ApPinCoord, CalibratedBandField, WallKind, WallSeg } from "../../../engine/rfCalibration";
import { classifyWifiRssi, WIFI_TONES, wifiSignalLabel } from "../../../lib/signalTone.ts";

export const PAD_X = 22;
export const PAD_Y = 22;

export type HeatBand = "5g" | "2.4g" | "off";
export type FloorplanViewMode = "browse" | "survey";
export type RoomTint = "living" | "bedroom" | "wet" | "balcony" | "hall";

export interface RoomDef {
  id: string;
  name: string;
  area?: string;
  poly: Array<[number, number]>;
  labelPos: [number, number];
  probePos: [number, number];
  tint: RoomTint;
  adjacent?: string[];
  excludeFromCoverage?: boolean;
}

export interface FloorplanLayoutConfig {
  version: 1;
  widthMm: number;
  heightMm: number;
  outline: Array<[number, number]>;
  rooms: RoomDef[];
  walls: WallSeg[];
  defaultApPins?: ApCoordsMap;
  gatewayPin?: ApPinCoord;
}

export interface FloorplanStageMetrics {
  scale: number;
  padX: number;
  padY: number;
  vbW: number;
  vbH: number;
  widthMm: number;
  heightMm: number;
}

export const STORAGE_LAYOUT_KEY = "hl-home-fp-layout-v1";
export const STORAGE_PINS_KEY = "hl-home-fp-pins-v5";
const LEGACY_STORAGE_PINS_KEY = "hl-home-real-fp-pins-v4";
export const STORAGE_SURVEY_CLIENT_KEY = "hl-home-fp-survey-client-v1";

const VALID_WALL_KINDS = new Set<WallKind>(["load-bearing", "exterior", "partition", "glass"]);
const VALID_ROOM_TINTS = new Set<RoomTint>(["living", "bedroom", "wet", "balcony", "hall"]);
const LEGACY_PIN_SLOTS = ["living", "bedroom"] as const;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isValidPointTuple(v: unknown): v is [number, number] {
  return Array.isArray(v) && v.length === 2 && Number.isFinite(v[0]) && Number.isFinite(v[1]);
}

function parsePinCoord(v: unknown): ApPinCoord | null {
  if (!isPlainObject(v)) return null;
  const x = v.x;
  const y = v.y;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

export function parsePinsRecord(raw: unknown): ApCoordsMap {
  if (!isPlainObject(raw)) return {};
  const out: ApCoordsMap = {};
  for (const [key, value] of Object.entries(raw)) {
    const coord = parsePinCoord(value);
    if (key.trim() && coord) out[key] = coord;
  }
  return out;
}

export function parseFloorplanLayout(raw: unknown): FloorplanLayoutConfig | null {
  if (!isPlainObject(raw) || raw.version !== 1) return null;
  const widthMm = raw.widthMm;
  const heightMm = raw.heightMm;
  if (typeof widthMm !== "number" || typeof heightMm !== "number" || !Number.isFinite(widthMm) || !Number.isFinite(heightMm)) {
    return null;
  }
  if (widthMm <= 0 || heightMm <= 0) return null;

  if (!Array.isArray(raw.outline) || raw.outline.length < 3) return null;
  const outline: Array<[number, number]> = [];
  for (const pt of raw.outline) {
    if (!isValidPointTuple(pt)) return null;
    outline.push([pt[0], pt[1]]);
  }

  if (!Array.isArray(raw.rooms) || !Array.isArray(raw.walls)) return null;
  const rooms: RoomDef[] = [];
  for (const item of raw.rooms) {
    if (!isPlainObject(item)) return null;
    if (typeof item.id !== "string" || !item.id.trim()) return null;
    if (typeof item.name !== "string" || !item.name.trim()) return null;
    if (!Array.isArray(item.poly) || item.poly.length < 3 || !item.poly.every(isValidPointTuple)) return null;
    if (!isValidPointTuple(item.labelPos) || !isValidPointTuple(item.probePos)) return null;
    const tint = typeof item.tint === "string" && VALID_ROOM_TINTS.has(item.tint as RoomTint)
      ? (item.tint as RoomTint)
      : "living";
    const adjacent = Array.isArray(item.adjacent)
      ? item.adjacent.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : undefined;
    rooms.push({
      id: item.id,
      name: item.name,
      area: typeof item.area === "string" && item.area.trim() ? item.area : undefined,
      poly: item.poly.map(([x, y]) => [x, y]),
      labelPos: [item.labelPos[0], item.labelPos[1]],
      probePos: [item.probePos[0], item.probePos[1]],
      tint,
      adjacent: adjacent && adjacent.length > 0 ? adjacent : undefined,
      excludeFromCoverage: item.excludeFromCoverage === true ? true : undefined,
    });
  }

  const walls: WallSeg[] = [];
  for (const item of raw.walls) {
    if (!isPlainObject(item)) return null;
    if (
      typeof item.x1 !== "number" || !Number.isFinite(item.x1) ||
      typeof item.y1 !== "number" || !Number.isFinite(item.y1) ||
      typeof item.x2 !== "number" || !Number.isFinite(item.x2) ||
      typeof item.y2 !== "number" || !Number.isFinite(item.y2)
    ) {
      return null;
    }
    if (typeof item.kind !== "string" || !VALID_WALL_KINDS.has(item.kind as WallKind)) return null;
    walls.push({
      x1: item.x1,
      y1: item.y1,
      x2: item.x2,
      y2: item.y2,
      kind: item.kind as WallKind,
    });
  }

  const parsedDefaultPins = parsePinsRecord(raw.defaultApPins);
  const gatewayPin = parsePinCoord(raw.gatewayPin) || undefined;

  return {
    version: 1,
    widthMm,
    heightMm,
    outline,
    rooms,
    walls,
    defaultApPins: Object.keys(parsedDefaultPins).length > 0 ? parsedDefaultPins : undefined,
    gatewayPin,
  };
}

export function loadStoredLayout(): FloorplanLayoutConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_LAYOUT_KEY);
    if (!raw) return null;
    return parseFloorplanLayout(JSON.parse(raw));
  } catch (err) {
    void err;
    return null;
  }
}

export function saveStoredLayout(layout: FloorplanLayoutConfig): void {
  try {
    localStorage.setItem(STORAGE_LAYOUT_KEY, JSON.stringify(layout));
  } catch (err) {
    void err;
  }
}

export function clearStoredLayout(): void {
  try {
    localStorage.removeItem(STORAGE_LAYOUT_KEY);
  } catch (err) {
    void err;
  }
}

export async function parseFloorplanLayoutFile(
  file: File,
): Promise<{ ok: true; layout: FloorplanLayoutConfig } | { ok: false; error: string }> {
  try {
    const text = await file.text();
    const parsed = parseFloorplanLayout(JSON.parse(text));
    if (!parsed) {
      return {
        ok: false,
        error: tr("户型配置 JSON 格式无效，需包含 version / widthMm / heightMm / outline / rooms / walls"),
      };
    }
    saveStoredLayout(parsed);
    return { ok: true, layout: parsed };
  } catch (err) {
    void err;
    return { ok: false, error: tr("无法解析 JSON 文件，请检查文件内容") };
  }
}

export function computeStageMetrics(layout: Pick<FloorplanLayoutConfig, "widthMm" | "heightMm">): FloorplanStageMetrics {
  const widthMm = Math.max(1000, layout.widthMm);
  const heightMm = Math.max(1000, layout.heightMm);
  const scale = Math.min(480 / widthMm, 580 / heightMm);
  const vbW = Math.round(widthMm * scale + PAD_X * 2);
  const vbH = Math.round(heightMm * scale + PAD_Y * 2);
  return { scale, padX: PAD_X, padY: PAD_Y, vbW, vbH, widthMm, heightMm };
}

export function mmX(mm: number, m: FloorplanStageMetrics): number {
  return m.padX + mm * m.scale;
}

export function mmY(mm: number, m: FloorplanStageMetrics): number {
  return m.padY + mm * m.scale;
}

export function toStageMm(
  rect: DOMRect,
  clientX: number,
  clientY: number,
  m: FloorplanStageMetrics,
): ApPinCoord {
  const vbX = ((clientX - rect.left) / rect.width) * m.vbW;
  const vbY = ((clientY - rect.top) / rect.height) * m.vbH;
  const margin = Math.min(300, Math.round(Math.min(m.widthMm, m.heightMm) * 0.05));
  return {
    x: Math.max(margin, Math.min(m.widthMm - margin, Math.round((vbX - m.padX) / m.scale))),
    y: Math.max(margin, Math.min(m.heightMm - margin, Math.round((vbY - m.padY) / m.scale))),
  };
}

export function loadPinsMap(): ApCoordsMap {
  try {
    const raw = localStorage.getItem(STORAGE_PINS_KEY) || localStorage.getItem(LEGACY_STORAGE_PINS_KEY);
    if (!raw) return {};
    return parsePinsRecord(JSON.parse(raw));
  } catch (err) {
    void err;
    return {};
  }
}

export function loadSurveyClientMac(): string {
  try {
    return localStorage.getItem(STORAGE_SURVEY_CLIENT_KEY) || "";
  } catch (err) {
    void err;
    return "";
  }
}

function clampPinToLayout(coord: ApPinCoord, layout: Pick<FloorplanLayoutConfig, "widthMm" | "heightMm">): ApPinCoord {
  const margin = Math.min(150, Math.round(Math.min(layout.widthMm, layout.heightMm) * 0.03));
  return {
    x: Math.max(margin, Math.min(layout.widthMm - margin, Math.round(coord.x))),
    y: Math.max(margin, Math.min(layout.heightMm - margin, Math.round(coord.y))),
  };
}

function fallbackPinForIndex(idx: number, total: number, layout: FloorplanLayoutConfig): ApPinCoord {
  if (layout.rooms.length > 0) {
    const room = layout.rooms[idx % layout.rooms.length];
    return clampPinToLayout({ x: room.probePos[0], y: room.probePos[1] }, layout);
  }
  const frac = (idx + 1) / (total + 1);
  return clampPinToLayout({ x: layout.widthMm * frac, y: layout.heightMm * 0.5 }, layout);
}

export function computeDefaultPinsForLayout(apNodes: ApRadioNode[], layout: FloorplanLayoutConfig): ApCoordsMap {
  const out: ApCoordsMap = {};
  const defaults = layout.defaultApPins;
  apNodes.forEach((ap, idx) => {
    const direct = defaults?.[ap.id];
    if (direct) {
      out[ap.id] = clampPinToLayout(direct, layout);
      return;
    }
    const legacyKey = LEGACY_PIN_SLOTS[idx];
    const legacy = legacyKey ? defaults?.[legacyKey] : undefined;
    if (legacy) {
      out[ap.id] = clampPinToLayout(legacy, layout);
      return;
    }
    out[ap.id] = fallbackPinForIndex(idx, apNodes.length, layout);
  });
  return out;
}

export function resolveApPinsForLayout(
  apNodes: ApRadioNode[],
  layout: FloorplanLayoutConfig,
  localPins: ApCoordsMap,
  remotePins?: ApCoordsMap | null,
): ApCoordsMap {
  const defaults = computeDefaultPinsForLayout(apNodes, layout);
  const out: ApCoordsMap = {};
  apNodes.forEach((ap, idx) => {
    const legacyKey = LEGACY_PIN_SLOTS[idx];
    const picked =
      localPins[ap.id] ||
      remotePins?.[ap.id] ||
      (legacyKey ? localPins[legacyKey] : undefined) ||
      (legacyKey ? remotePins?.[legacyKey] : undefined) ||
      defaults[ap.id];
    if (picked) {
      out[ap.id] = clampPinToLayout(picked, layout);
    }
  });
  return out;
}

export function buildWirePinsPayload(pins: ApCoordsMap, apNodes: ApRadioNode[]): ApCoordsMap {
  const payload: ApCoordsMap = {};
  apNodes.forEach((ap, idx) => {
    const coord = pins[ap.id];
    if (!coord) return;
    payload[ap.id] = { x: Math.round(coord.x), y: Math.round(coord.y) };
    const legacyKey = LEGACY_PIN_SLOTS[idx];
    if (legacyKey && !payload[legacyKey]) {
      payload[legacyKey] = { x: Math.round(coord.x), y: Math.round(coord.y) };
    }
  });
  return payload;
}

export function getPrimaryApNode(apNodes: ApRadioNode[]): ApRadioNode | undefined {
  return apNodes.find((a) => !/无线|wireless|mesh/i.test(a.backhaul)) ?? apNodes[0];
}

export function formatApLabel(ap?: ApRadioNode): string {
  return ap?.name?.trim() || "—";
}

export function formatCompactApLabel(ap?: ApRadioNode): string {
  const raw = ap?.name?.trim();
  if (!raw) return "—";
  if (raw.length <= 8) return raw;
  const trimmed = raw
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/[\s_-]+(?:[A-Z]{1,4}\d{2,5}[A-Z0-9]*|Pro|Plus|Max|Lite|Ultra|Mesh|Router|Wi-?Fi\s*\d*)$/gi, "")
    .replace(/[\s_-]+(?:[A-Z]{1,4}\d{2,5}[A-Z0-9]*|Pro|Plus|Max|Lite|Ultra|Mesh|Router|Wi-?Fi\s*\d*)$/gi, "")
    .trim();
  const candidate = trimmed.length >= 2 ? trimmed : raw;
  return candidate.length > 9 ? `${candidate.slice(0, 8)}…` : candidate;
}

export function resolveApLabelById(apId: string, apNodes?: ApRadioNode[]): string {
  if (!apId || !apNodes || apNodes.length === 0) return "—";
  const found = apNodes.find((a) => a.id === apId);
  return found?.name?.trim() || "—";
}

export function rssiToRgba(rssi: number): [number, number, number, number] {
  const stops: Array<[number, [number, number, number, number]]> = [
    [-35, [16, 185, 129, 148]],
    [-55, [34, 197, 94, 140]],
    [-56, [59, 139, 255, 138]],
    [-65, [0, 111, 255, 134]],
    [-66, [245, 158, 11, 136]],
    [-72, [249, 115, 22, 144]],
    [-73, [244, 63, 94, 146]],
    [-80, [239, 68, 68, 148]],
    [-88, [185, 28, 28, 132]],
  ];
  if (rssi >= stops[0][0]) return stops[0][1];
  for (let i = 0; i < stops.length - 1; i++) {
    const [r0, c0] = stops[i];
    const [r1, c1] = stops[i + 1];
    if (rssi >= r1) {
      const t = (r0 - rssi) / (r0 - r1);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * t),
        Math.round(c0[1] + (c1[1] - c0[1]) * t),
        Math.round(c0[2] + (c1[2] - c0[2]) * t),
        Math.round(c0[3] + (c1[3] - c0[3]) * t),
      ];
    }
  }
  return stops[stops.length - 1][1];
}

export function rssiGrade(dbm: number): { label: string; cls: string; dotBg: string } {
  const tone = WIFI_TONES[classifyWifiRssi(dbm)];
  return { label: wifiSignalLabel(dbm), cls: tone.text, dotBg: tone.dot };
}

export function fmtPresenceAge(changedAtSec: number, nowSec: number): string {
  if (!changedAtSec || changedAtSec <= 0) return "";
  const diff = Math.max(0, nowSec - changedAtSec);
  if (diff < 60) return tr("刚刚");
  if (diff < 3600) return tr("{0} 分钟前", Math.floor(diff / 60));
  if (diff < 86400) return tr("{0} 小时前", Math.floor(diff / 3600));
  return tr("{0} 天前", Math.floor(diff / 86400));
}

export function computeRoomCoverage(
  rooms: RoomDef[],
  field5g: CalibratedBandField,
  field24g: CalibratedBandField,
) {
  return rooms
    .filter((r) => !r.excludeFromCoverage)
    .map((room) => {
      const eval5 = field5g.evalPoint(room.probePos[0], room.probePos[1], true);
      const eval24 = field24g.evalPoint(room.probePos[0], room.probePos[1], true);
      const surveyCnt5 = field5g.roomSurveyCount[room.id] || 0;
      const surveyAvg5 = field5g.roomSurveyAvgDbm[room.id];
      const surveyCnt24 = field24g.roomSurveyCount[room.id] || 0;
      const surveyAvg24 = field24g.roomSurveyAvgDbm[room.id];
      const s5 =
        surveyCnt5 > 0 && typeof surveyAvg5 === "number"
          ? { ...eval5, rssiDbm: surveyAvg5, source: "calibrated" as const }
          : eval5;
      const s24 =
        surveyCnt24 > 0 && typeof surveyAvg24 === "number"
          ? { ...eval24, rssiDbm: surveyAvg24, source: "calibrated" as const }
          : eval24;
      return { room, s5, s24, surveyCnt5 };
    });
}

export function buildSurveyClientOptions(clients: ClientDevice[]) {
  const wireless = clients
    .filter((c) => c.online && c.band && c.band !== "wired" && c.mac && c.kind !== "router-ap" && c.kind !== "mesh-ap")
    .sort((a, b) => (a.band === "5g" ? 0 : 1) - (b.band === "5g" ? 0 : 1) || (b.signalDbm ?? -99) - (a.signalDbm ?? -99));
  return [
    { value: "", label: tr("自动识别当前手机") },
    ...wireless.map((c) => ({
      value: c.mac,
      label: `${c.alias || c.name} (${c.band === "5g" ? "5G" : "2.4G"}${typeof c.signalDbm === "number" && c.signalDbm < 0 ? ` ${c.signalDbm} dBm` : ""})`,
    })),
  ];
}
