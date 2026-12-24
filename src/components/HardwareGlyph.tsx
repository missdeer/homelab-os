import { tr } from "../i18n/index.ts";
import { N150Chassis } from "./N150Chassis";
import { IconNetwork } from "./v5/KubaiIcons";
import type { DeviceKind, EthernetPort } from "../types/network";

export type GlyphKind =
  | "isp"
  | "gateway"
  | "ap"
  | "mesh"
  | "proxy-node"
  | "docker"
  | "drive"
  | DeviceKind;

const productClass = "h-10 w-10 drop-shadow-[0_2px_4px_rgba(15,23,42,0.14)]";

const SCALE_MAP = {
  xs: "scale-[0.60]",
  sm: "scale-[0.76]",
  md: "scale-100",
  lg: "scale-[1.45]",
} as const;

type Pt2 = readonly [number, number];

function makeRouterProjector(
  yawDeg: number,
  pitchDeg: number,
  focal: number,
  cx: number,
  cy: number,
  scale: number,
  ox: number,
  oy: number,
  oz: number,
) {
  const yr = (yawDeg * Math.PI) / 180;
  const pr = (pitchDeg * Math.PI) / 180;
  const cyaw = Math.cos(yr);
  const syaw = Math.sin(yr);
  const cp = Math.cos(pr);
  const sp = Math.sin(pr);
  return (x: number, y: number, z: number): Pt2 => {
    const dx = x - ox;
    const dy = -(y - oy);
    const dz = z - oz;
    const rx = dx * cyaw + dz * syaw;
    const rz = -dx * syaw + dz * cyaw;
    const ry = dy * cp - rz * sp;
    const rz2 = dy * sp + rz * cp;
    const k = focal / (focal + rz2);
    return [Number((cx + rx * scale * k).toFixed(2)), Number((cy + ry * scale * k).toFixed(2))];
  };
}

const polyPts = (...arr: Pt2[]) => arr.map((p) => `${p[0]},${p[1]}`).join(" ");

// Precomputed 3D-projected geometry for Xiaomi Router BE6500 Pro (RD08: 70 x 300 x 250 mm true rectangular prism)
const BE6500_GEOM = (() => {
  const p = makeRouterProjector(38, 10.5, 1500, 32, 31.8, 0.165, 35, 150, 125);
  const flT = p(0, 300, 0);
  const frT = p(70, 300, 0);
  const brT = p(70, 300, 250);
  const blT = p(0, 300, 250);
  const flB = p(0, 14, 0);
  const frB = p(70, 14, 0);
  const gT = p(70, 295, 11);
  const gB = p(70, 14, 11);
  const srBT = p(70, 295, 250);
  const srBB = p(70, 14, 250);
  const bfL = p(-2, 7, -2);
  const bfR = p(71, 7, -2);
  const bbR = p(71, 7, 251);
  const bfLB = p(-2, 0, -2);
  const bfRB = p(71, 0, -2);
  const bbRB = p(71, 0, 251);
  const flutes = Array.from({ length: 9 }, (_, idx) => {
    const x = (idx + 1) * 7;
    return { t: p(x, 299, 0), b: p(x, 15, 0) };
  });
  const highlights = Array.from({ length: 8 }, (_, idx) => {
    const x = (idx + 1) * 7 + 3.2;
    return { t: p(x, 299, 0), b: p(x, 15, 0) };
  });
  const grains = Array.from({ length: 10 }, (_, idx) => {
    const z = 30 + idx * 22;
    return { t: p(70, 293, z), b: p(70, 16, z) };
  });
  const logoAngle = Number(((Math.atan2(frB[1] - flB[1], frB[0] - flB[0]) * 180) / Math.PI).toFixed(1));
  return {
    topFace: polyPts(flT, frT, brT, blT),
    frontFace: polyPts(flT, frT, frB, flB),
    sideFace: polyPts(gT, srBT, srBB, gB),
    revealGroove: polyPts(frT, gT, gB, frB),
    baseFront: polyPts(bfL, bfR, bfRB, bfLB),
    baseSide: polyPts(bfR, bbR, bbRB, bfRB),
    neckFront: polyPts(flB, frB, bfR, bfL),
    neckSide: polyPts(frB, srBB, bbR, bfR),
    sideBevelT: [gT[0] + 0.5, gT[1] + 0.4] as Pt2,
    sideBevelB: [gB[0] + 0.5, gB[1] - 0.4] as Pt2,
    flutes,
    highlights,
    grains,
    glowT: p(35, 255, 0),
    glowB: p(35, 105, 0),
    logoP: p(35, 32, 0),
    logoAngle,
  };
})();

// Precomputed 3D-projected geometry for Xiaomi Router BE3600 / RD15 (facing front-left):
// Vertical back wall (Z=0) flush with 4 vertical ribbed paddle antennas; front faceplate slants forward toward bottom.
const RD15_GEOM = (() => {
  const p = makeRouterProjector(34, 8, 1050, 31, 30.5, 0.215, 105, 108, -18);
  const blT = p(0, 114, 0);
  const brT = p(210, 114, 0);
  const brB = p(210, 0, 0);
  const flT = p(0, 114, -20);
  const frT = p(210, 114, -20);
  const flB = p(0, 0, -46);
  const frB = p(210, 0, -46);
  const footL = p(4, -4, -42);
  const footR = p(206, -4, -42);
  const antennas = [0, 61, 122, 183].map((x0, idx) => {
    const x1 = x0 + 27;
    const ablT = p(x0, 218, 0);
    const aflT = p(x0, 218, -10);
    const afrT = p(x1, 218, -10);
    const abrT = p(x1, 218, 0);
    const abrB = p(x1, 114, 0);
    const aflB = p(x0, 114, -10);
    const afrB = p(x1, 114, -10);
    const ribs = [1, 2, 3, 4].map((r) => {
      const rx = x0 + (27 * r) / 5;
      return { t: p(rx, 216, -10), b: p(rx, 116, -10) };
    });
    const badge =
      idx === 3
        ? {
            poly: polyPts(p(x0 + 4, 200, -10), p(x1 - 4, 200, -10), p(x1 - 4, 178, -10), p(x0 + 4, 178, -10)),
            center: p(x0 + 13.5, 186, -10),
          }
        : null;
    return {
      side: polyPts(afrT, abrT, abrB, afrB),
      front: polyPts(aflT, afrT, afrB, aflB),
      top: polyPts(ablT, abrT, afrT, aflT),
      ribs,
      badge,
    };
  });
  const logoAngle = Number(((Math.atan2(frT[1] - flT[1], frT[0] - flT[0]) * 180) / Math.PI).toFixed(1));
  return {
    antennas,
    topShoulder: polyPts(blT, brT, frT, flT),
    rightSide: polyPts(frT, brT, brB, frB),
    frontFace: polyPts(flT, frT, frB, flB),
    footRight: polyPts(frB, brB, footR),
    footFront: polyPts(flB, frB, footR, footL),
    topRimL: [flT[0] + 0.8, flT[1] + 0.4] as Pt2,
    topRimR: [frT[0] - 0.8, frT[1] + 0.4] as Pt2,
    logoP: p(105, 58, -33),
    logoAngle,
    ledL: p(94, 34, -38.5),
    ledR: p(116, 34, -38.5),
  };
})();

/**
 * Unified UniFi-grade miniature vector hardware product library.
 * Covers routers, APs, infra services, Apple devices, major Android phone brands, and smart-home appliances.
 */
export function HardwareGlyph({
  kind,
  ports,
  size = "md",
}: {
  kind: GlyphKind;
  ports?: EthernetPort[];
  size?: "xs" | "sm" | "md" | "lg";
}) {
  const isWideGateway = kind === "gateway";
  const wrapClass = isWideGateway
    ? size === "xs"
      ? "flex h-7 w-7 items-center justify-center"
      : size === "sm"
        ? "flex h-9 w-9 items-center justify-center"
        : size === "lg"
          ? "flex h-[74px] w-[136px] items-center justify-center"
          : "flex h-12 w-[88px] items-center justify-center"
    : size === "xs"
      ? "flex h-7 w-7 items-center justify-center"
      : size === "sm"
        ? "flex h-9 w-9 items-center justify-center"
        : size === "lg"
          ? "flex h-20 w-24 items-center justify-center"
          : "flex h-12 w-14 items-center justify-center";

  const inner = (() => {
    switch (kind) {
      /* ==================== NETWORK HARDWARE ==================== */
      case "isp":
        return (
          <svg viewBox="0 0 256 256" fill="none" className="h-11 w-11 drop-shadow-[0_2px_4px_rgba(0,111,255,0.2)]" aria-label={tr("中国电信")}>
            <defs>
              <linearGradient id="hgCtMain" x1="36" y1="24" x2="216" y2="224" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#0095FF" />
                <stop offset="52%" stopColor="#0066D6" />
                <stop offset="100%" stopColor="#0047A8" />
              </linearGradient>
              <linearGradient id="hgCtRibbon" x1="20" y1="108" x2="236" y2="28" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#004CB0" />
                <stop offset="48%" stopColor="#0084F4" />
                <stop offset="100%" stopColor="#19A8FF" />
              </linearGradient>
            </defs>
            <path fill="url(#hgCtRibbon)" d="M90 31C56 40 20 68 20 96C20 120 52 134 98 128C152 121 236 90 236 47C236 25 210 14 172 15C192 24 202 36 196 50C188 70 140 94 96 97C68 99 54 90 56 76C58 61 73 46 92 38L90 31Z" />
            <path fill="url(#hgCtMain)" d="M164 47C158 26 144 16 128 17C108 18 92 42 86 82C80 124 84 174 96 204C106 226 128 232 148 218C164 206 174 182 178 148L158 146C153 172 145 188 135 191C124 194 118 180 116 154C114 125 117 85 124 62C129 45 137 39 144 43C149 46 152 51 155 55L164 47Z" />
          </svg>
        );

      case "gateway":
        if (ports?.some((port) => !/^eth\d+$/i.test(port.id))) {
          return <IconNetwork size={{xs:24, sm:32, md:40, lg:64}[size]} />;
        }
        return <N150Chassis size={{xs:27, sm:35, md:86, lg:132}[size]} ports={ports} />;

      case "ap":
      case "router-ap":
        // Xiaomi Router BE6500 Pro (RD08): exact 3D-projected 70 x 300 x 250 mm rectangular monolith
        return (
          <svg viewBox="0 0 64 64" className="h-11 w-11 drop-shadow-[0_4px_8px_rgba(15,23,42,0.34)]">
            <defs>
              <linearGradient id="hgBe6500Side" x1="0" y1="0" x2="1" y2="0.15">
                <stop offset="0%" stopColor="#323845" />
                <stop offset="30%" stopColor="#1f242d" />
                <stop offset="100%" stopColor="#0f1218" />
              </linearGradient>
              <linearGradient id="hgBe6500Top" x1="0" y1="0" x2="1" y2="0.5">
                <stop offset="0%" stopColor="#525b6c" />
                <stop offset="100%" stopColor="#232833" />
              </linearGradient>
              <linearGradient id="hgBe6500Front" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#252b35" />
                <stop offset="48%" stopColor="#444d5c" />
                <stop offset="100%" stopColor="#1b2029" />
              </linearGradient>
              <linearGradient id="hgBe6500FluteSheen" x1="0.15" y1="0" x2="0.85" y2="0.9">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.20" />
                <stop offset="42%" stopColor="#e2e8f0" stopOpacity="0.30" />
                <stop offset="68%" stopColor="#ffffff" stopOpacity="0.05" />
                <stop offset="100%" stopColor="#000000" stopOpacity="0.24" />
              </linearGradient>
              <linearGradient id="hgBe6500Glow" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
                <stop offset="30%" stopColor="#f8fafc" stopOpacity="0.85" />
                <stop offset="70%" stopColor="#e2e8f0" stopOpacity="0.50" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>
            </defs>
            {/* Slim recessed floating pedestal base */}
            <polygon points={BE6500_GEOM.baseFront} fill="#2a303c" stroke="#475569" strokeWidth="0.4" />
            <polygon points={BE6500_GEOM.baseSide} fill="#141820" stroke="#394252" strokeWidth="0.4" />
            <polygon points={BE6500_GEOM.neckFront} fill="#07090d" />
            <polygon points={BE6500_GEOM.neckSide} fill="#06080b" />
            {/* Flat rectangular 70 x 250 mm top cap */}
            <polygon points={BE6500_GEOM.topFace} fill="url(#hgBe6500Top)" stroke="#586375" strokeWidth="0.45" />
            {/* Wide 250 x 300 mm vertically-brushed matte-black side slab */}
            <polygon points={BE6500_GEOM.sideFace} fill="url(#hgBe6500Side)" stroke="#444e5e" strokeWidth="0.5" />
            {BE6500_GEOM.grains.map((g, i) => (
              <line
                key={i}
                x1={g.t[0]}
                y1={g.t[1]}
                x2={g.b[0]}
                y2={g.b[1]}
                stroke="#ffffff"
                strokeOpacity="0.05"
                strokeWidth="0.45"
              />
            ))}
            <line
              x1={BE6500_GEOM.sideBevelT[0]}
              y1={BE6500_GEOM.sideBevelT[1]}
              x2={BE6500_GEOM.sideBevelB[0]}
              y2={BE6500_GEOM.sideBevelB[1]}
              stroke="#94a3b8"
              strokeOpacity="0.35"
              strokeWidth="0.7"
            />
            {/* Deep recessed vertical reveal groove */}
            <polygon points={BE6500_GEOM.revealGroove} fill="#05070a" />
            {/* Narrow 70 x 300 mm vertically-fluted front spine */}
            <polygon points={BE6500_GEOM.frontFace} fill="url(#hgBe6500Front)" stroke="#586375" strokeWidth="0.5" />
            {BE6500_GEOM.flutes.map((f, i) => (
              <line key={`f-${i}`} x1={f.t[0]} y1={f.t[1]} x2={f.b[0]} y2={f.b[1]} stroke="#090b10" strokeWidth="0.55" />
            ))}
            {BE6500_GEOM.highlights.map((h, i) => (
              <line
                key={`h-${i}`}
                x1={h.t[0]}
                y1={h.t[1]}
                x2={h.b[0]}
                y2={h.b[1]}
                stroke="#94a3b8"
                strokeOpacity="0.38"
                strokeWidth="0.35"
              />
            ))}
            <polygon points={BE6500_GEOM.frontFace} fill="url(#hgBe6500FluteSheen)" />
            <line
              x1={BE6500_GEOM.glowT[0]}
              y1={BE6500_GEOM.glowT[1]}
              x2={BE6500_GEOM.glowB[0]}
              y2={BE6500_GEOM.glowB[1]}
              stroke="url(#hgBe6500Glow)"
              strokeWidth="0.85"
              strokeLinecap="round"
            />
            <text
              x={BE6500_GEOM.logoP[0]}
              y={BE6500_GEOM.logoP[1]}
              textAnchor="middle"
              fill="#cbd5e1"
              fillOpacity="0.85"
              fontSize="1.95"
              fontWeight="600"
              letterSpacing="0.18"
              fontFamily="system-ui, sans-serif"
              transform={`rotate(${BE6500_GEOM.logoAngle} ${BE6500_GEOM.logoP[0]} ${BE6500_GEOM.logoP[1]})`}
            >
              XIAOMI
            </text>
          </svg>
        );

      case "mesh":
      case "mesh-ap":
        // Xiaomi Router BE3600 (RD15): vertical back wall flush with 4 vertical ribbed antennas, slanted front faceplate
        return (
          <svg viewBox="0 0 64 60" className="h-11 w-11 drop-shadow-[0_4px_7px_rgba(15,23,42,0.22)]">
            <defs>
              <linearGradient id="hgBe3600Front" x1="0.08" y1="0" x2="0.92" y2="1">
                <stop offset="0%" stopColor="#f8fafc" />
                <stop offset="52%" stopColor="#e4e9f1" />
                <stop offset="100%" stopColor="#c9d2df" />
              </linearGradient>
              <linearGradient id="hgBe3600Side" x1="0" y1="0" x2="1" y2="0.8">
                <stop offset="0%" stopColor="#b4bfce" />
                <stop offset="100%" stopColor="#8893a5" />
              </linearGradient>
              <linearGradient id="hgBe3600Paddle" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#f6f8fb" />
                <stop offset="65%" stopColor="#e6ebf2" />
                <stop offset="100%" stopColor="#d2dae5" />
              </linearGradient>
              <linearGradient id="hgBe3600Top" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#a8b3c3" />
                <stop offset="100%" stopColor="#eef2f7" />
              </linearGradient>
            </defs>
            {/* Subtle dark bottom shadow foot */}
            <polygon points={RD15_GEOM.footRight} fill="#1e242e" opacity="0.55" />
            <polygon points={RD15_GEOM.footFront} fill="#1e242e" opacity="0.50" />
            {/* 4 wide vertically-fluted flat paddle antennas flush with vertical back wall */}
            {RD15_GEOM.antennas.map((ant, idx) => (
              <g key={idx}>
                <polygon points={ant.side} fill="#9ea8b8" stroke="#8b96a8" strokeWidth="0.35" />
                <polygon points={ant.front} fill="url(#hgBe3600Paddle)" stroke="#cbd5e1" strokeWidth="0.4" />
                <polygon points={ant.top} fill="#ffffff" stroke="#d4dce7" strokeWidth="0.3" />
                {ant.ribs.map((r, ri) => (
                  <line key={ri} x1={r.t[0]} y1={r.t[1]} x2={r.b[0]} y2={r.b[1]} stroke="#b6c0ce" strokeWidth="0.45" />
                ))}
                {ant.badge && (
                  <>
                    <polygon points={ant.badge.poly} fill="#dde3ec" stroke="#9aa5b5" strokeWidth="0.45" />
                    <text
                      x={ant.badge.center[0]}
                      y={ant.badge.center[1] + 1.3}
                      textAnchor="middle"
                      fill="#64748b"
                      fontSize="3.4"
                      fontWeight="700"
                      fontFamily="system-ui, sans-serif"
                    >
                      7
                    </text>
                  </>
                )}
              </g>
            ))}
            {/* Horizontal top shoulder connecting flush back antennas to front slanted edge */}
            <polygon points={RD15_GEOM.topShoulder} fill="url(#hgBe3600Top)" stroke="#cbd5e1" strokeWidth="0.35" />
            {/* Right side right-trapezoid profile: straight vertical back edge + forward-slanted front edge */}
            <polygon points={RD15_GEOM.rightSide} fill="url(#hgBe3600Side)" stroke="#8b96a8" strokeWidth="0.45" />
            {/* Slanted satin silver-white front faceplate */}
            <polygon
              points={RD15_GEOM.frontFace}
              fill="url(#hgBe3600Front)"
              stroke="#cbd5e1"
              strokeWidth="0.65"
              strokeLinejoin="round"
            />
            <line
              x1={RD15_GEOM.topRimL[0]}
              y1={RD15_GEOM.topRimL[1]}
              x2={RD15_GEOM.topRimR[0]}
              y2={RD15_GEOM.topRimR[1]}
              stroke="#ffffff"
              strokeWidth="0.8"
              strokeOpacity="0.9"
            />
            <text
              x={RD15_GEOM.logoP[0]}
              y={RD15_GEOM.logoP[1]}
              textAnchor="middle"
              fill="#828d9c"
              fontSize="3.8"
              fontWeight="600"
              letterSpacing="0.45"
              fontFamily="system-ui, sans-serif"
              transform={`rotate(${RD15_GEOM.logoAngle} ${RD15_GEOM.logoP[0]} ${RD15_GEOM.logoP[1]})`}
            >
              xiaomi
            </text>
            <line
              x1={RD15_GEOM.ledL[0]}
              y1={RD15_GEOM.ledL[1]}
              x2={RD15_GEOM.ledR[0]}
              y2={RD15_GEOM.ledR[1]}
              stroke="#38bdf8"
              strokeWidth="1.35"
              strokeLinecap="round"
            />
          </svg>
        );

      case "proxy-node":
        // Mihomo / Reality Encrypted Edge Server Node (dual 1U dark edge rack + glowing sapphire tunnel globe)
        return (
          <svg viewBox="0 0 48 48" className="h-10 w-10 drop-shadow-[0_3px_6px_rgba(0,111,255,0.22)]">
            <defs>
              <linearGradient id="hgProxyBlade" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#283548" />
                <stop offset="100%" stopColor="#0f172a" />
              </linearGradient>
              <linearGradient id="hgProxyGlobe" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#006FFF" />
                <stop offset="100%" stopColor="#38bdf8" />
              </linearGradient>
            </defs>
            {/* Upper 1U edge server blade */}
            <rect
              x="5"
              y="9.5"
              width="34"
              height="11.5"
              rx="2.6"
              fill="url(#hgProxyBlade)"
              stroke="#475569"
              strokeWidth="0.8"
            />
            <line x1="9" y1="13.5" x2="21" y2="13.5" stroke="#475569" strokeWidth="1.2" strokeLinecap="round" />
            <line x1="9" y1="16.8" x2="18" y2="16.8" stroke="#334155" strokeWidth="1.1" strokeLinecap="round" />
            <circle cx="30" cy="15.2" r="1.35" fill="#22c55e" />
            <circle cx="34.2" cy="15.2" r="1.35" fill="#38bdf8" />
            {/* Lower 1U edge server blade */}
            <rect
              x="5"
              y="23.5"
              width="34"
              height="11.5"
              rx="2.6"
              fill="url(#hgProxyBlade)"
              stroke="#475569"
              strokeWidth="0.8"
            />
            <line x1="9" y1="27.5" x2="21" y2="27.5" stroke="#475569" strokeWidth="1.2" strokeLinecap="round" />
            <line x1="9" y1="30.8" x2="18" y2="30.8" stroke="#334155" strokeWidth="1.1" strokeLinecap="round" />
            {/* Sapphire encrypted Reality globe badge */}
            <circle cx="34.5" cy="33.5" r="9.2" fill="#ffffff" />
            <circle cx="34.5" cy="33.5" r="8" fill="url(#hgProxyGlobe)" />
            <ellipse cx="34.5" cy="33.5" rx="3.8" ry="7.6" fill="none" stroke="#ffffff" strokeOpacity="0.85" strokeWidth="1.1" />
            <line x1="26.8" y1="33.5" x2="42.2" y2="33.5" stroke="#ffffff" strokeOpacity="0.85" strokeWidth="1.1" />
            <path d="M28.2 29.8 Q34.5 31.8 40.8 29.8" fill="none" stroke="#ffffff" strokeOpacity="0.7" strokeWidth="0.9" />
            <path d="M28.2 37.2 Q34.5 35.2 40.8 37.2" fill="none" stroke="#ffffff" strokeOpacity="0.7" strokeWidth="0.9" />
          </svg>
        );

      case "docker":
        // Docker Engine: sculpted ocean-blue whale hull carrying crisp multi-layer container stack
        return (
          <svg viewBox="0 0 48 48" className="h-10 w-10 drop-shadow-[0_3px_5px_rgba(14,165,233,0.22)]">
            <defs>
              <linearGradient id="hgDockerHull" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#38bdf8" />
                <stop offset="55%" stopColor="#0284c7" />
                <stop offset="100%" stopColor="#0369a1" />
              </linearGradient>
              <linearGradient id="hgDockerBox" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#7dd3fc" />
                <stop offset="100%" stopColor="#0ea5e9" />
              </linearGradient>
            </defs>
            {/* Top row container boxes */}
            <rect x="19" y="10.5" width="5.2" height="4.8" rx="0.9" fill="url(#hgDockerBox)" stroke="#0284c7" strokeWidth="0.5" />
            <rect x="25.2" y="10.5" width="5.2" height="4.8" rx="0.9" fill="url(#hgDockerBox)" stroke="#0284c7" strokeWidth="0.5" />
            {/* Middle row container boxes */}
            <rect x="12.8" y="16.5" width="5.2" height="4.8" rx="0.9" fill="url(#hgDockerBox)" stroke="#0284c7" strokeWidth="0.5" />
            <rect x="19" y="16.5" width="5.2" height="4.8" rx="0.9" fill="url(#hgDockerBox)" stroke="#0284c7" strokeWidth="0.5" />
            <rect x="25.2" y="16.5" width="5.2" height="4.8" rx="0.9" fill="url(#hgDockerBox)" stroke="#0284c7" strokeWidth="0.5" />
            {/* Whale hull */}
            <path
              d="M6.5 23.8 H34.8 C36.2 21.8 38.4 20.6 41.2 21.4 C41.6 23.6 40.6 25.6 38.8 26.8 C36.4 33.4 29.8 37.8 20.5 37.8 C11.4 37.8 6.4 32.5 6.5 23.8 Z"
              fill="url(#hgDockerHull)"
            />
            {/* Subtle belly highlight + eye */}
            <path d="M9.5 31.2 Q19.5 35.8 31.8 32.2" fill="none" stroke="#bae6fd" strokeOpacity="0.55" strokeWidth="1.2" strokeLinecap="round" />
            <circle cx="14.5" cy="28.5" r="1.25" fill="#ffffff" />
          </svg>
        );

      case "drive":
        // Dual Storage: dark NVMe M.2 blade with gold PCIe pins + brushed silver 2.5" SATA drive enclosure
        return (
          <svg viewBox="0 0 48 48" className="h-10 w-10 drop-shadow-[0_3px_5px_rgba(15,23,42,0.16)]">
            <defs>
              <linearGradient id="hgDriveMetal" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="55%" stopColor="#e2e8f0" />
                <stop offset="100%" stopColor="#cbd5e1" />
              </linearGradient>
              <linearGradient id="hgDriveNvme" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#263144" />
                <stop offset="100%" stopColor="#0f172a" />
              </linearGradient>
            </defs>
            {/* Upper NVMe M.2 SSD blade tucked behind */}
            <rect x="9" y="8" width="30" height="11" rx="2" fill="url(#hgDriveNvme)" stroke="#475569" strokeWidth="0.75" />
            {/* Gold PCIe edge contacts on left of NVMe */}
            {[9.5, 11.5, 13.5, 15.5].map((y) => (
              <line key={y} x1="9.6" y1={y} x2="12.2" y2={y} stroke="#f59e0b" strokeWidth="1.1" />
            ))}
            {/* Controller & NAND chips on NVMe */}
            <rect x="15.5" y="10.2" width="5.5" height="6.6" rx="0.8" fill="#334155" />
            <rect x="23" y="10.2" width="12.5" height="6.6" rx="0.8" fill="#1e293b" stroke="#475569" strokeWidth="0.5" />
            {/* Main brushed silver SATA enclosure */}
            <rect x="6" y="17.5" width="36" height="22.5" rx="3.4" fill="url(#hgDriveMetal)" stroke="#94a3b8" strokeWidth="0.9" />
            {/* Precision corner screws */}
            <circle cx="9.2" cy="20.5" r="0.85" fill="#94a3b8" />
            <circle cx="38.8" cy="20.5" r="0.85" fill="#94a3b8" />
            {/* Subtle brushed drive platter arc */}
            <circle cx="24" cy="25.5" r="4.5" fill="none" stroke="#94a3b8" strokeOpacity="0.45" strokeWidth="1" />
            <circle cx="24" cy="25.5" r="1.4" fill="#94a3b8" opacity="0.6" />
            {/* Dark front bay bezel strip with active LEDs */}
            <rect x="8.5" y="32.2" width="31" height="5.2" rx="1.6" fill="#1e293b" />
            <rect x="11.5" y="34.1" width="11" height="1.5" rx="0.75" fill="#475569" />
            <circle cx="32.5" cy="34.8" r="1.2" fill="#22c55e" />
            <circle cx="36.2" cy="34.8" r="1.2" fill="#38bdf8" />
          </svg>
        );

      /* ==================== APPLE ECOSYSTEM ==================== */
      case "macbook":
        return (
          <svg viewBox="0 0 56 44" className="h-10 w-12 drop-shadow-[0_3px_5px_rgba(15,23,42,0.15)]">
            <defs>
              <linearGradient id="hgMbScreen" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#1d4ed8" />
                <stop offset="50%" stopColor="#6366f1" />
                <stop offset="100%" stopColor="#38bdf8" />
              </linearGradient>
            </defs>
            <rect x="10" y="6" width="36" height="24" rx="2.5" fill="#1e293b" stroke="#475569" strokeWidth="0.7" />
            <rect x="12" y="8" width="32" height="20" rx="1.2" fill="url(#hgMbScreen)" />
            <rect x="24.5" y="8" width="7" height="2" rx="0.8" fill="#0f172a" />
            <path d="M5 31.5 H51 L48.5 35 H7.5 Z" fill="#cbd5e1" stroke="#94a3b8" strokeWidth="0.6" />
            <rect x="23" y="31.5" width="10" height="1.2" rx="0.6" fill="#64748b" />
          </svg>
        );

      case "mac-mini":
        return (
          <svg viewBox="0 0 52 44" className="h-10 w-12 drop-shadow-[0_3px_5px_rgba(15,23,42,0.14)]">
            <defs>
              <linearGradient id="hgMiniTop" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#f8fafc" />
                <stop offset="100%" stopColor="#cbd5e1" />
              </linearGradient>
            </defs>
            <rect x="7" y="13" width="38" height="18" rx="5" fill="url(#hgMiniTop)" stroke="#94a3b8" strokeWidth="0.9" />
            <rect x="10" y="25" width="32" height="4" rx="2" fill="#1e293b" opacity="0.85" />
            <circle cx="37" cy="21" r="1.3" fill="#22c55e" />
            <rect x="15" y="20.5" width="5" height="1.4" rx="0.7" fill="#64748b" />
          </svg>
        );

      case "ipad":
        return (
          <svg viewBox="0 0 52 44" className="h-10 w-12 drop-shadow-[0_3px_5px_rgba(15,23,42,0.16)]">
            <defs>
              <linearGradient id="hgIpadScr" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#0ea5e9" />
                <stop offset="55%" stopColor="#6366f1" />
                <stop offset="100%" stopColor="#a855f7" />
              </linearGradient>
            </defs>
            <rect x="7" y="7" width="38" height="30" rx="4" fill="#1e293b" stroke="#64748b" strokeWidth="0.9" />
            <rect x="9.5" y="9.5" width="33" height="25" rx="2.2" fill="url(#hgIpadScr)" />
            <circle cx="26" cy="8.3" r="0.7" fill="#94a3b8" />
          </svg>
        );

      case "watch":
        return (
          <svg viewBox="0 0 44 48" className="h-10 w-9 drop-shadow-[0_2px_4px_rgba(15,23,42,0.16)]">
            <rect x="16" y="4" width="12" height="9" rx="2" fill="#475569" />
            <rect x="16" y="35" width="12" height="9" rx="2" fill="#475569" />
            <rect x="11" y="11" width="22" height="26" rx="6" fill="#0f172a" stroke="#64748b" strokeWidth="1" />
            <rect x="13.5" y="13.5" width="17" height="21" rx="4" fill="#1e293b" />
            <circle cx="22" cy="24" r="5.5" fill="none" stroke="#22c55e" strokeWidth="1.6" strokeDasharray="24 12" />
            <circle cx="22" cy="24" r="3" fill="none" stroke="#38bdf8" strokeWidth="1.4" />
          </svg>
        );

      case "iphone":
        // iPhone Pro: titanium frame + Dynamic Island + deep blue-violet OLED
        return (
          <svg viewBox="0 0 36 48" className="h-10 w-8 drop-shadow-[0_3px_5px_rgba(15,23,42,0.18)]">
            <defs>
              <linearGradient id="hgIphoneScr" x1="0" y1="0" x2="0.6" y2="1">
                <stop offset="0%" stopColor="#0f172a" />
                <stop offset="48%" stopColor="#1e3a8a" />
                <stop offset="100%" stopColor="#38bdf8" />
              </linearGradient>
            </defs>
            <rect x="6.5" y="4.5" width="23" height="39" rx="5" fill="#1e293b" stroke="#94a3b8" strokeWidth="1" />
            <rect x="8.5" y="6.8" width="19" height="34.4" rx="3.4" fill="url(#hgIphoneScr)" />
            <rect x="14" y="8.4" width="8" height="2.2" rx="1.1" fill="#020617" />
            <rect x="14.5" y="38.5" width="7" height="1" rx="0.5" fill="#ffffff" opacity="0.55" />
          </svg>
        );

      case "apple-tv":
        // Apple TV 4K black squircle box + slim silver Siri Remote
        return (
          <svg viewBox="0 0 54 44" className="h-10 w-12 drop-shadow-[0_3px_5px_rgba(15,23,42,0.18)]">
            <rect x="6" y="12" width="28" height="22" rx="5.5" fill="#111827" stroke="#334155" strokeWidth="1" />
            <rect x="8.5" y="14.5" width="23" height="17" rx="3.5" fill="#1e293b" opacity="0.65" />
            <circle cx="20" cy="23" r="3" fill="#38bdf8" opacity="0.3" />
            <circle cx="29" cy="30" r="1" fill="#f8fafc" opacity="0.8" />
            {/* Siri Remote */}
            <rect x="38" y="8" width="9" height="28" rx="3.5" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="0.9" />
            <circle cx="42.5" cy="14.5" r="2.6" fill="#334155" />
            <circle cx="40.8" cy="21" r="1" fill="#64748b" />
            <circle cx="44.2" cy="21" r="1" fill="#64748b" />
            <rect x="43.4" y="24" width="1.6" height="5" rx="0.8" fill="#64748b" />
          </svg>
        );

      case "homepod":
        return (
          <svg viewBox="0 0 44 48" className="h-10 w-9 drop-shadow-[0_3px_5px_rgba(15,23,42,0.16)]">
            <rect x="10" y="9" width="24" height="31" rx="10" fill="#1e293b" stroke="#475569" strokeWidth="1" />
            <ellipse cx="22" cy="12" rx="8" ry="2.5" fill="#0f172a" />
            <ellipse cx="22" cy="12" rx="4.5" ry="1.3" fill="none" stroke="#ec4899" strokeWidth="1.2" opacity="0.85" />
            <line x1="12" y1="19" x2="32" y2="19" stroke="#334155" strokeWidth="0.8" />
            <line x1="12" y1="25" x2="32" y2="25" stroke="#334155" strokeWidth="0.8" />
            <line x1="12" y1="31" x2="32" y2="31" stroke="#334155" strokeWidth="0.8" />
          </svg>
        );

      /* ==================== MAJOR ANDROID PHONE BRANDS ==================== */
      case "phone-xiaomi":
        // Xiaomi 15 / Redmi: warm amber-orange Leica aesthetic + punch-hole screen
        return (
          <svg viewBox="0 0 36 48" className="h-10 w-8 drop-shadow-[0_3px_5px_rgba(249,115,22,0.2)]">
            <defs>
              <linearGradient id="hgMiPhone" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#1e293b" />
                <stop offset="55%" stopColor="#c2410c" />
                <stop offset="100%" stopColor="#fb923c" />
              </linearGradient>
            </defs>
            <rect x="6.5" y="4.5" width="23" height="39" rx="4.5" fill="#18181b" stroke="#f97316" strokeWidth="0.9" />
            <rect x="8.5" y="6.8" width="19" height="34.4" rx="3" fill="url(#hgMiPhone)" />
            <circle cx="18" cy="9.2" r="1.2" fill="#09090b" />
            <rect x="11.5" y="13" width="7" height="7" rx="1.6" fill="#09090b" opacity="0.38" />
            <circle cx="13.8" cy="15.2" r="1.1" fill="#fed7aa" opacity="0.85" />
            <circle cx="16.4" cy="17.8" r="1.1" fill="#fed7aa" opacity="0.85" />
          </svg>
        );

      case "phone-huawei":
        // Huawei Mate / Pura: iconic circular Star-Ring camera motif + deep crimson-gold
        return (
          <svg viewBox="0 0 36 48" className="h-10 w-8 drop-shadow-[0_3px_5px_rgba(225,29,72,0.2)]">
            <defs>
              <linearGradient id="hgHwPhone" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#1c1917" />
                <stop offset="60%" stopColor="#9f1239" />
                <stop offset="100%" stopColor="#fb7185" />
              </linearGradient>
            </defs>
            <rect x="6.5" y="4.5" width="23" height="39" rx="4.5" fill="#1c1917" stroke="#e11d48" strokeWidth="0.9" />
            <rect x="8.5" y="6.8" width="19" height="34.4" rx="3" fill="url(#hgHwPhone)" />
            <circle cx="18" cy="17" r="4.5" fill="#09090b" opacity="0.45" stroke="#fda4af" strokeWidth="0.9" />
            <circle cx="18" cy="17" r="1.6" fill="#ffe4e6" opacity="0.85" />
          </svg>
        );

      case "phone-samsung":
        // Samsung Galaxy Ultra: sharp squared corners + vertical floating triple lenses
        return (
          <svg viewBox="0 0 36 48" className="h-10 w-8 drop-shadow-[0_3px_5px_rgba(37,99,235,0.2)]">
            <defs>
              <linearGradient id="hgSamPhone" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#0f172a" />
                <stop offset="55%" stopColor="#1d4ed8" />
                <stop offset="100%" stopColor="#60a5fa" />
              </linearGradient>
            </defs>
            <rect x="6.5" y="4.5" width="23" height="39" rx="2.4" fill="#0f172a" stroke="#64748b" strokeWidth="1" />
            <rect x="8.3" y="6.4" width="19.4" height="35.2" rx="1.4" fill="url(#hgSamPhone)" />
            <circle cx="18" cy="8.8" r="1" fill="#020617" />
            <circle cx="13" cy="13.5" r="1.4" fill="#e0f2fe" opacity="0.7" />
            <circle cx="13" cy="17.8" r="1.4" fill="#e0f2fe" opacity="0.7" />
            <circle cx="13" cy="22.1" r="1.4" fill="#e0f2fe" opacity="0.7" />
          </svg>
        );

      case "phone-oppo":
        // OPPO / OnePlus: sleek emerald Hasselblad ring
        return (
          <svg viewBox="0 0 36 48" className="h-10 w-8 drop-shadow-[0_3px_5px_rgba(16,185,129,0.2)]">
            <defs>
              <linearGradient id="hgOppoPhone" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#064e3b" />
                <stop offset="60%" stopColor="#059669" />
                <stop offset="100%" stopColor="#34d399" />
              </linearGradient>
            </defs>
            <rect x="6.5" y="4.5" width="23" height="39" rx="4.5" fill="#064e3b" stroke="#10b981" strokeWidth="0.9" />
            <rect x="8.5" y="6.8" width="19" height="34.4" rx="3" fill="url(#hgOppoPhone)" />
            <circle cx="18" cy="16.5" r="4.2" fill="#022c22" opacity="0.45" stroke="#a7f3d0" strokeWidth="0.9" />
          </svg>
        );

      case "phone-vivo":
        // vivo / iQOO: sapphire blue Zeiss circle
        return (
          <svg viewBox="0 0 36 48" className="h-10 w-8 drop-shadow-[0_3px_5px_rgba(14,165,233,0.2)]">
            <defs>
              <linearGradient id="hgVivoPhone" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#0c4a6e" />
                <stop offset="60%" stopColor="#0284c7" />
                <stop offset="100%" stopColor="#38bdf8" />
              </linearGradient>
            </defs>
            <rect x="6.5" y="4.5" width="23" height="39" rx="4.5" fill="#0c4a6e" stroke="#38bdf8" strokeWidth="0.9" />
            <rect x="8.5" y="6.8" width="19" height="34.4" rx="3" fill="url(#hgVivoPhone)" />
            <circle cx="18" cy="16.5" r="4.2" fill="#082f49" opacity="0.45" stroke="#bae6fd" strokeWidth="0.9" />
          </svg>
        );

      case "phone-pixel":
        // Google Pixel: signature horizontal camera visor
        return (
          <svg viewBox="0 0 36 48" className="h-10 w-8 drop-shadow-[0_3px_5px_rgba(15,23,42,0.16)]">
            <rect x="6.5" y="4.5" width="23" height="39" rx="4.5" fill="#334155" stroke="#94a3b8" strokeWidth="0.9" />
            <rect x="8.5" y="6.8" width="19" height="34.4" rx="3" fill="#e2e8f0" />
            <rect x="8.5" y="13" width="19" height="5" rx="1.8" fill="#0f172a" />
            <circle cx="13.5" cy="15.5" r="1.4" fill="#38bdf8" />
            <circle cx="18.5" cy="15.5" r="1.4" fill="#64748b" />
          </svg>
        );

      case "phone":
        return (
          <svg viewBox="0 0 36 48" className="h-10 w-8 drop-shadow-[0_3px_5px_rgba(15,23,42,0.16)]">
            <rect x="6.5" y="4.5" width="23" height="39" rx="4.5" fill="#1e293b" stroke="#64748b" strokeWidth="0.9" />
            <rect x="8.5" y="6.8" width="19" height="34.4" rx="3" fill="#334155" />
            <circle cx="18" cy="9.2" r="1.1" fill="#0f172a" />
          </svg>
        );

      /* ==================== COMPUTERS & CONSOLES ==================== */
      case "tv":
        return (
          <svg viewBox="0 0 56 44" className="h-10 w-12 drop-shadow-sm" aria-label={tr("电视")}>
            <path d="m12 33-5 6m37-6 5 6" stroke="#475569" strokeWidth="2.4" strokeLinecap="round" />
            <rect x="3" y="5" width="50" height="30" rx="2" fill="#16212f" stroke="#475569" />
            <path d="M5 7h46v25H5z" fill="#4c86cb" />
            <path d="M5 25 18 15 32 26 45 12 51 17V32H5Z" fill="#aacff2" />
            <path d="M5 30 25 21 36 27 51 22V32H5Z" fill="#225085" />
            <circle cx="32" cy="14" r="3.5" fill="#fff0be" />
          </svg>
        );

      case "laptop":
        return (
          <svg viewBox="0 0 56 44" className="h-10 w-12 drop-shadow-sm" aria-label={tr("笔记本电脑")}>
            <rect x="8" y="5" width="40" height="27" rx="2" fill="#293544" stroke="#64748b" />
            <path d="M11 8h34v21H11z" fill="#1778c3" />
            <path d="M11 27 45 9v20H11Z" fill="#1459af" />
            <path d="M22 12h5v5h-5zm7 0h5v5h-5zm-7 7h5v5h-5zm7 0h5v5h-5z" fill="#e0f2fe" />
            <path d="M8 32h40l5 4-2 2H5l-2-2Z" fill="#91a2b7" stroke="#475569" />
            <path d="M22 35h12" stroke="#dce6ef" strokeWidth="2" />
          </svg>
        );

      case "ethernet-adapter":
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("有线网卡")}>
            <path d="M29 19v-5a9 9 0 0 0-18 0v8" stroke="#728299" fill="none" strokeWidth="3" />
            <rect x="7" y="18" width="8" height="11" rx="2" fill="#475569" />
            <rect x="8" y="29" width="6" height="6" rx="1" fill="#cbd5e1" stroke="#94a3b8" />
            <rect x="18" y="16" width="22" height="26" rx="4" fill="#cbd5e1" stroke="#718195" />
            <rect x="19" y="26" width="20" height="15" rx="3" fill="#475569" />
            <path d="M22 29h14v7h-4v3h-6v-3h-4z" fill="#101928" />
            <path d="M24 30h10" stroke="#f5c17b" strokeDasharray="1 1" strokeWidth="3" />
            <circle cx="36" cy="22" r="1.6" fill="#10b981" />
          </svg>
        );

      case "printer":
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("打印机")}>
            <rect x="12" y="4" width="24" height="16" rx="1" fill="#f8fafc" stroke="#94a3b8" />
            <rect x="4" y="14" width="40" height="21" rx="5" fill="#64748b" />
            <rect x="4" y="14" width="40" height="11" rx="4" fill="#cbd5e1" />
            <circle cx="38" cy="20" r="1.6" fill="#10b981" />
            <path d="M10 28h28v5H10z" fill="#1e293b" />
            <path d="M13 30h22l2 13H11Z" fill="#f8fafc" stroke="#94a3b8" />
            <path d="M16 34h16m-16 4h11" stroke="#64748b" strokeWidth="1.5" />
          </svg>
        );

      case "pc-tower":
        return (
          <svg viewBox="0 0 48 48" className="h-10 w-11 drop-shadow-[0_3px_5px_rgba(15,23,42,0.16)]">
            <rect x="12" y="6" width="24" height="35" rx="3" fill="#1e293b" stroke="#475569" strokeWidth="1" />
            <rect x="15" y="10" width="18" height="18" rx="1.5" fill="#0f172a" />
            <circle cx="24" cy="19" r="5" fill="none" stroke="#38bdf8" strokeWidth="1.4" opacity="0.85" />
            <rect x="16" y="32" width="16" height="2" rx="1" fill="#3b82f6" />
            <circle cx="31" cy="37" r="1.3" fill="#22c55e" />
          </svg>
        );

      case "console":
        return (
          <svg viewBox="0 0 52 44" className="h-10 w-12 drop-shadow-[0_3px_5px_rgba(15,23,42,0.16)]">
            <rect x="9" y="11" width="34" height="22" rx="7" fill="#1e293b" stroke="#475569" strokeWidth="1" />
            <path d="M16 22 H22 M19 19 V25" stroke="#e2e8f0" strokeWidth="2" strokeLinecap="round" />
            <circle cx="32" cy="19.5" r="1.5" fill="#38bdf8" />
            <circle cx="35.5" cy="22" r="1.5" fill="#f43f5e" />
            <circle cx="32" cy="24.5" r="1.5" fill="#22c55e" />
            <circle cx="28.5" cy="22" r="1.5" fill="#f59e0b" />
          </svg>
        );

      /* ==================== SMART HOME & IOT APPLIANCES ==================== */
      case "camera":
        // Smart PTZ Dome Security Camera (创米小白 / 华来摄像机)
        return (
          <svg viewBox="0 0 44 48" className="h-10 w-10 drop-shadow-[0_3px_5px_rgba(15,23,42,0.14)]">
            <defs>
              <linearGradient id="hgCamBody" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="100%" stopColor="#e2e8f0" />
              </linearGradient>
            </defs>
            <rect x="11" y="6" width="22" height="31" rx="11" fill="url(#hgCamBody)" stroke="#cbd5e1" strokeWidth="1.1" />
            <rect x="13" y="36" width="18" height="5" rx="2.5" fill="#cbd5e1" />
            <circle cx="22" cy="19" r="6.5" fill="#0f172a" />
            <circle cx="22" cy="19" r="3" fill="#1d4ed8" />
            <circle cx="23.5" cy="17.5" r="1" fill="#7dd3fc" />
            <circle cx="22" cy="30" r="1.3" fill="#22c55e" />
          </svg>
        );

      case "projector":
        // XGIMI Smart Home Projector (极米投影仪): compact gunmetal/silver box + recessed optical glass lens + front speaker mesh
        return (
          <svg viewBox="0 0 54 44" className="h-10 w-12 drop-shadow-[0_3px_6px_rgba(15,23,42,0.20)]">
            <defs>
              <linearGradient id="hgProjBody" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#475569" />
                <stop offset="45%" stopColor="#334155" />
                <stop offset="100%" stopColor="#1e293b" />
              </linearGradient>
              <radialGradient id="hgProjLens" cx="38%" cy="35%" r="65%">
                <stop offset="0%" stopColor="#38bdf8" />
                <stop offset="35%" stopColor="#1d4ed8" />
                <stop offset="75%" stopColor="#0f172a" />
                <stop offset="100%" stopColor="#020617" />
              </radialGradient>
            </defs>
            {/* Top anodized bevel */}
            <path d="M9 12 L13 8.5 H41 L45 12 Z" fill="#64748b" stroke="#475569" strokeWidth="0.6" />
            {/* Main projector chassis */}
            <rect x="7" y="12" width="40" height="24" rx="4.2" fill="url(#hgProjBody)" stroke="#64748b" strokeWidth="0.85" />
            {/* Left recessed dark optical lens assembly */}
            <circle cx="20.5" cy="24" r="8.2" fill="#090d16" stroke="#94a3b8" strokeWidth="0.9" />
            <circle cx="20.5" cy="24" r="5.6" fill="url(#hgProjLens)" />
            <circle cx="18.6" cy="21.8" r="1.5" fill="#bae6fd" opacity="0.85" />
            <circle cx="22.4" cy="26" r="0.8" fill="#a855f7" opacity="0.7" />
            {/* Right front acoustic grille + ToF focus sensor */}
            <rect x="32.5" y="16.5" width="10.5" height="14.5" rx="2" fill="#1e293b" stroke="#475569" strokeWidth="0.6" />
            {[19.5, 22.5, 25.5, 28.5].map((y) => (
              <line key={y} x1="34.2" y1={y} x2="41.2" y2={y} stroke="#64748b" strokeWidth="1" strokeDasharray="1.4 1.6" strokeLinecap="round" />
            ))}
            {/* Tiny rubber feet + power indicator */}
            <rect x="11" y="36" width="5" height="1.8" rx="0.9" fill="#0f172a" />
            <rect x="38" y="36" width="5" height="1.8" rx="0.9" fill="#0f172a" />
            <circle cx="38" cy="14.2" r="0.9" fill="#38bdf8" />
          </svg>
        );

      case "speaker-screen":
        // XiaoAI Smart Touchscreen Speaker / Smart Display (小爱智能屏 86v1 / 触屏音箱 LX04)
        return (
          <svg viewBox="0 0 52 44" className="h-10 w-12 drop-shadow-[0_3px_5px_rgba(15,23,42,0.14)]">
            <rect x="8" y="8" width="36" height="25" rx="4.5" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.1" />
            <rect x="11" y="11" width="30" height="19" rx="2.2" fill="#0f172a" />
            <text x="26" y="23.5" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#38bdf8" fontFamily="monospace">
              12:30
            </text>
            <path d="M16 33 H36 L34 37 H18 Z" fill="#cbd5e1" />
          </svg>
        );

      case "speaker":
        // XiaoAI Sound Pro (小爱音箱 Pro OH2P): matte-black tall acoustic cylinder + top cyan halo LED ring
        return (
          <svg viewBox="0 0 44 48" className="h-10 w-9 drop-shadow-[0_3px_6px_rgba(15,23,42,0.22)]">
            <defs>
              <linearGradient id="hgSpkBody" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#27303f" />
                <stop offset="45%" stopColor="#161b24" />
                <stop offset="100%" stopColor="#0b0e14" />
              </linearGradient>
            </defs>
            <rect x="11.5" y="6.5" width="21" height="35" rx="4.8" fill="url(#hgSpkBody)" stroke="#475569" strokeWidth="0.9" />
            {/* Iconic top cyan/blue glowing LED strip */}
            <rect x="14.5" y="9" width="15" height="2.2" rx="1.1" fill="#38bdf8" />
            {/* Fine acoustic perforation pattern */}
            {[16, 20.5, 25, 29.5, 34, 38].map((y) => (
              <line key={y} x1="15" y1={y} x2="29" y2={y} stroke="#475569" strokeOpacity="0.7" strokeWidth="1.15" strokeDasharray="1.4 2.2" strokeLinecap="round" />
            ))}
          </svg>
        );

      case "ceiling-light":
        // Yeelight Flush Ceiling Lamp (易来吸顶灯)
        return (
          <svg viewBox="0 0 48 48" className="h-10 w-10 drop-shadow-[0_3px_6px_rgba(245,158,11,0.18)]">
            <defs>
              <radialGradient id="hgLampGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#fef3c7" />
                <stop offset="65%" stopColor="#ffffff" />
                <stop offset="100%" stopColor="#e2e8f0" />
              </radialGradient>
            </defs>
            <circle cx="24" cy="24" r="17" fill="url(#hgLampGlow)" stroke="#cbd5e1" strokeWidth="1.2" />
            <circle cx="24" cy="24" r="11" fill="none" stroke="#f59e0b" strokeWidth="1.2" opacity="0.45" />
            <circle cx="24" cy="24" r="4.5" fill="#fbbf24" opacity="0.35" />
          </svg>
        );

      case "ceiling-fan":
        // Mijia Smart Ceiling Fan Light (米家智能吊扇灯)
        return (
          <svg viewBox="0 0 48 48" className="h-10 w-10 drop-shadow-[0_2px_4px_rgba(15,23,42,0.12)]">
            <g fill="#cbd5e1" stroke="#94a3b8" strokeWidth="0.7">
              <ellipse cx="24" cy="11" rx="3.2" ry="8" />
              <ellipse cx="24" cy="37" rx="3.2" ry="8" />
              <ellipse cx="11" cy="24" rx="8" ry="3.2" />
              <ellipse cx="37" cy="24" rx="8" ry="3.2" />
            </g>
            <circle cx="24" cy="24" r="6.5" fill="#fef3c7" stroke="#f59e0b" strokeWidth="1.1" />
            <circle cx="24" cy="24" r="2.5" fill="#ffffff" />
          </svg>
        );

      case "vacuum":
        // Roborock Robot Vacuum with LiDAR Turret (石头扫地机器人)
        return (
          <svg viewBox="0 0 48 48" className="h-10 w-10 drop-shadow-[0_3px_5px_rgba(15,23,42,0.14)]">
            <circle cx="24" cy="24" r="17" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.3" />
            <path d="M10 15 A16 16 0 0 1 38 15" fill="none" stroke="#94a3b8" strokeWidth="1.4" />
            <circle cx="24" cy="21" r="5.5" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="1" />
            <circle cx="24" cy="21" r="2.5" fill="#0f172a" />
            <rect x="21" y="31" width="6" height="2" rx="1" fill="#006FFF" />
          </svg>
        );

      case "ac":
        // Midea Split Air Conditioner (美的智能空调)
        return (
          <svg viewBox="0 0 54 44" className="h-10 w-12 drop-shadow-[0_3px_5px_rgba(14,165,233,0.14)]">
            <rect x="5" y="10" width="44" height="16" rx="4" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.1" />
            <rect x="9" y="21" width="36" height="2.6" rx="1.2" fill="#94a3b8" />
            <circle cx="42" cy="15.5" r="1.4" fill="#0ea5e9" />
            <path d="M15 29 Q13 33 15 36 M27 29 Q25 33 27 36 M39 29 Q37 33 39 36" fill="none" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        );

      case "curtain":
        // Aqara / Mijia Smart Motorized Curtain (智能窗帘)
        return (
          <svg viewBox="0 0 48 48" className="h-10 w-10 drop-shadow-[0_2px_4px_rgba(15,23,42,0.12)]">
            <rect x="6" y="8" width="36" height="3" rx="1.5" fill="#64748b" />
            <path d="M9 11 H21 V39 Q15 36 9 39 Z" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="0.9" />
            <path d="M27 11 H39 V39 Q33 36 27 39 Z" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="0.9" />
            <line x1="15" y1="12" x2="15" y2="37" stroke="#cbd5e1" strokeWidth="1.2" />
            <line x1="33" y1="12" x2="33" y2="37" stroke="#cbd5e1" strokeWidth="1.2" />
            <rect x="21" y="11" width="6" height="26" fill="#bae6fd" opacity="0.35" />
          </svg>
        );

      case "kettle":
        // Mijia / Viomi Smart Electric Kettle (恒温电水壶)
        return (
          <svg viewBox="0 0 48 48" className="h-10 w-10 drop-shadow-[0_2px_4px_rgba(15,23,42,0.12)]">
            <path d="M14 11 H30 L32 35 H12 Z" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
            <path d="M31 15 H36 C38 15 38 29 36 29 H31.5" fill="none" stroke="#94a3b8" strokeWidth="2.4" strokeLinecap="round" />
            <rect x="10" y="35" width="24" height="4" rx="1.5" fill="#94a3b8" />
            <rect x="18" y="21" width="8" height="4" rx="1.5" fill="#0f172a" />
            <circle cx="22" cy="23" r="1" fill="#f97316" />
          </svg>
        );

      case "water-purifier":
        // Viomi Under-Sink RO Water Purifier (云米智能净水器)
        return (
          <svg viewBox="0 0 48 48" className="h-10 w-10 drop-shadow-[0_2px_4px_rgba(14,165,233,0.15)]">
            <rect x="9" y="10" width="20" height="29" rx="3.5" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.1" />
            <line x1="14" y1="16" x2="24" y2="16" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="19" cy="24" r="3.5" fill="#0ea5e9" opacity="0.2" />
            <path d="M19 21 C19 21 21.8 24.2 21.8 25.8 A2.8 2.8 0 0 1 16.2 25.8 C16.2 24.2 19 21 19 21 Z" fill="#0ea5e9" />
            {/* Faucet */}
            <path d="M34 38 V18 C34 14 39 14 39 18 V21" fill="none" stroke="#64748b" strokeWidth="2.2" strokeLinecap="round" />
            <circle cx="39" cy="25" r="1.4" fill="#38bdf8" />
          </svg>
        );

      case "range-hood":
        // Mijia Kitchen Range Hood (米家智能油烟机)
        return (
          <svg viewBox="0 0 52 44" className="h-10 w-12 drop-shadow-[0_3px_5px_rgba(15,23,42,0.16)]">
            <rect x="20" y="6" width="12" height="10" rx="1" fill="#94a3b8" />
            <path d="M12 16 H40 L45 34 H7 Z" fill="#1e293b" stroke="#475569" strokeWidth="1" />
            <rect x="14" y="29" width="24" height="2.2" rx="1" fill="#38bdf8" opacity="0.7" />
            <circle cx="26" cy="23" r="1.5" fill="#f8fafc" />
          </svg>
        );

      case "clothes-airer":
        // Mijia Smart Ceiling Clothes Airer (米家智能晾衣机)
        return (
          <svg viewBox="0 0 54 44" className="h-10 w-12 drop-shadow-[0_2px_4px_rgba(15,23,42,0.12)]">
            <rect x="7" y="9" width="40" height="7" rx="3" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.1" />
            <rect x="15" y="14" width="24" height="2" rx="1" fill="#fde68a" />
            <line x1="15" y1="16" x2="15" y2="27" stroke="#94a3b8" strokeWidth="1.2" />
            <line x1="39" y1="16" x2="39" y2="27" stroke="#94a3b8" strokeWidth="1.2" />
            <line x1="9" y1="27" x2="45" y2="27" stroke="#64748b" strokeWidth="2" strokeLinecap="round" />
            <path d="M21 27 L17 34 H25 Z M33 27 L29 34 H37 Z" fill="none" stroke="#94a3b8" strokeWidth="1.3" strokeLinejoin="round" />
          </svg>
        );

      case "towel-warmer":
        // Heated Bathroom Towel Rail (智能电热毛巾架)
        return (
          <svg viewBox="0 0 46 48" className="h-10 w-10 drop-shadow-[0_2px_4px_rgba(245,158,11,0.15)]">
            <rect x="12" y="7" width="2.4" height="34" rx="1.2" fill="#64748b" />
            <rect x="31.6" y="7" width="2.4" height="34" rx="1.2" fill="#64748b" />
            {[13, 19, 25, 31, 37].map((y) => (
              <rect key={y} x="13" y={y} width="20" height="2.4" rx="1.2" fill="#f59e0b" opacity={y < 30 ? 0.78 : 0.45} />
            ))}
            <rect x="29" y="34" width="6" height="6" rx="1.5" fill="#1e293b" />
            <circle cx="32" cy="37" r="1" fill="#fb923c" />
          </svg>
        );

      case "smart-plug":
        // Mijia Smart Metering Wall Plug (米家智能计量插座)
        return (
          <svg viewBox="0 0 46 46" className="h-10 w-10 drop-shadow-[0_2px_4px_rgba(15,23,42,0.12)]">
            <rect x="9" y="9" width="28" height="28" rx="7" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
            <rect x="17" y="16" width="2.4" height="6" rx="1" fill="#334155" />
            <rect x="26.6" y="16" width="2.4" height="6" rx="1" fill="#334155" />
            <path d="M18 27 L20.5 30 M28 27 L25.5 30" stroke="#334155" strokeWidth="2.2" strokeLinecap="round" />
            <circle cx="23" cy="13" r="1.4" fill="#006FFF" />
          </svg>
        );

      case "washer":
      case "dryer": {
        const dryer = kind === "dryer";
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={dryer ? tr("干衣机") : tr("洗衣机")}>
            <path fill="#94a3b8" d="M10 41h6v3h-6zm22 0h6v3h-6z" />
            <rect x="7.5" y="4" width="33" height="38" rx="3.2" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.2" />
            <path d="M9 13.5h30v26.5H9z" fill="#f8fafc" />
            <rect x="9" y="5.5" width="30" height="7" rx="1.4" fill="#f1f5f9" stroke="#e2e8f0" strokeWidth="0.7" />
            <rect x="11" y="7.5" width="7.5" height="2.4" rx="1" fill="#ffffff" stroke="#cbd5e1" strokeWidth="0.7" />
            <circle cx="24" cy="9" r="2.7" fill="#ffffff" stroke="#94a3b8" strokeWidth="1" />
            <rect x="29.5" y="7" width="7.5" height="4" rx="1" fill="#1e293b" />
            <path d="M31 9h4" stroke={dryer ? "#fbbf24" : "#38bdf8"} strokeWidth="1.4" strokeLinecap="round" />
            <circle cx="24" cy="25.5" r="11" fill="#f1f5f9" stroke="#cbd5e1" strokeWidth="1.2" />
            <circle cx="24" cy="25.5" r="8.6" fill={dryer ? "#fef3c7" : "#e0f2fe"} stroke="#94a3b8" strokeWidth="1.2" />
            <path d="M17.5 24a6.8 6.8 0 0 1 5.8-5.8" stroke="#ffffff" strokeOpacity=".85" strokeWidth="1.6" fill="none" strokeLinecap="round" />
            {dryer ? (
              <>
                <path d="M20 29.5c-2.6-2.8 2.6-4.8 0-7.6m4 7.6c-2.6-2.8 2.6-4.8 0-7.6m4 7.6c-2.6-2.8 2.6-4.8 0-7.6"
                  fill="none" stroke="#f59e0b" strokeWidth="1.7" strokeLinecap="round" />
                <path d="M11 38h12m-12 2h12" stroke="#cbd5e1" strokeWidth="1.2" />
              </>
            ) : (
              <>
                <path d="M16 25.5q4-2.8 8 0t8 0a8 8 0 0 1-16 0" fill="#38bdf8" fillOpacity="0.85" />
                <path d="M17 28.5q3-2 7 0t7 0a7.6 7.6 0 0 1-14 0" fill="#0284c7" fillOpacity="0.72" />
                <circle cx="34.5" cy="38.5" r="1.8" fill="#ffffff" stroke="#cbd5e1" />
              </>
            )}
          </svg>
        );
      }

      case "refrigerator":
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("冰箱")}>
            <rect x="12" y="5" width="24" height="40" rx="2" fill="#475569" />
            <rect x="10" y="3" width="28" height="40" rx="3" fill="#c5d0db" stroke="#64748b" />
            <path d="M12 5h11v20H12zM25 5h11v20H25zM12 28h24v6H12zM12 36h24v5H12z" fill="#e7edf3" />
            <path d="M24 3v23M10 26h28m-28 9h28" stroke="#64748b" strokeWidth="1.5" />
            <path d="M21 15v8m6-8v8" stroke="#718195" strokeWidth="1.7" strokeLinecap="round" />
            <rect x="28" y="8" width="6" height="4" rx="1" fill="#334155" />
            <path d="M29 10h4" stroke="#67e8f9" />
          </svg>
        );

      case "pedestal-fan":
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("落地扇")}>
            <ellipse cx="24" cy="43" rx="11" ry="2.6" fill="#cbd5e1" stroke="#94a3b8" />
            <rect x="22.5" y="28" width="3" height="15" rx="1.4" fill="#f8fafc" stroke="#94a3b8" />
            <circle cx="24" cy="17" r="14.5" fill="#f8fafc" stroke="#94a3b8" strokeWidth="1.5" />
            {[0, 72, 144, 216, 288].map(a => <path key={a} transform={"rotate(" + a + " 24 17)"}
              d="M23 17C13 11 23 4 28 6C31 8 25 11 25 17Z" fill="#91aabf" />)}
            <circle cx="24" cy="17" r="9" fill="none" stroke="#fff" strokeOpacity=".7" />
            <circle cx="24" cy="17" r="3.6" fill="white" stroke="#8fa3b6" />
          </svg>
        );

      case "air-purifier":
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("空气净化器")}>
            <rect x="11" y="5" width="26" height="38" rx="4" fill="#eef2f7" stroke="#94a3b8" />
            <ellipse cx="24" cy="6" rx="12" ry="3" fill="#cbd5e1" stroke="#94a3b8" />
            <ellipse cx="24" cy="6" rx="9.5" ry="1.9" fill="#475569" />
            <circle cx="24" cy="16" r="4.2" fill="#182434" stroke="#cbd5e1" />
            <path d="M22 17h4" stroke="#34d399" strokeWidth="1.6" />
            {[24, 27, 30, 33, 36, 39].map(y =>
              <path key={y} d={"M14 " + y + "h20"} stroke="#99aabb" strokeDasharray="1.5 1.5" strokeWidth="1.6" />)}
          </svg>
        );

      case "blender":
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("破壁机")}>
            <path d="M32 10h6v14h-8" fill="none" stroke="#8495a6" strokeWidth="3.5" strokeLinejoin="round" />
            <path d="M10 8h23l-4 21H16z" fill="#d6ecf5" stroke="#8296a8" strokeWidth="1.5" />
            <path d="M16 18h5m-4 4h4m-6-8h6" stroke="#7592aa" strokeWidth="1.5" />
            <path d="M24 10l-1 16" stroke="#fff" strokeWidth="3" />
            <rect x="10" y="5" width="24" height="4" rx="2" fill="#475569" />
            <path d="M15 29h15l3 13H12z" fill="#dde4ed" stroke="#94a3b8" strokeWidth="1.4" />
            <circle cx="22.5" cy="35" r="3.6" fill="#283448" stroke="#94a3b8" />
            <path d="M21 35h3" stroke="#7dd3fc" />
          </svg>
        );

      case "wall-switch":
        // Xiaomi 86-Type Smart Wall Switch Pro (86型墙面智能开关)
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("智能墙面开关")}>
            <rect x="6" y="6" width="36" height="36" rx="5.5" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
            <rect x="9" y="9" width="30" height="30" rx="3" fill="#ffffff" stroke="#e2e8f0" strokeWidth="0.9" />
            <line x1="24" y1="9" x2="24" y2="39" stroke="#e2e8f0" strokeWidth="1" />
            <rect x="13.5" y="33.5" width="6" height="1.8" rx="0.9" fill="#38bdf8" />
            <rect x="28.5" y="33.5" width="6" height="1.8" rx="0.9" fill="#94a3b8" />
          </svg>
        );

      case "wireless-switch":
        // Wireless Smart Remote Button (无线智能贴墙开关)
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("无线智能开关")}>
            <rect x="8" y="8" width="32" height="32" rx="9" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
            <rect x="12" y="12" width="24" height="24" rx="6" fill="#ffffff" stroke="#e2e8f0" strokeWidth="1" />
            <circle cx="24" cy="24" r="5.5" fill="#f1f5f9" stroke="#cbd5e1" strokeWidth="1" />
            <path d="M29.5 14.5 A6 6 0 0 1 33.5 18.5" fill="none" stroke="#38bdf8" strokeWidth="1.3" strokeLinecap="round" />
            <path d="M31 12.2 A9 9 0 0 1 35.8 17" fill="none" stroke="#38bdf8" strokeWidth="1.2" strokeOpacity="0.55" strokeLinecap="round" />
          </svg>
        );

      case "light-strip":
        // Smart Ambient LED Light Strip (智能氛围灯带)
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("智能氛围灯带")}>
            <path
              d="M9 32 C9 20, 17 14, 24 14 C31 14, 39 20, 39 30"
              fill="none"
              stroke="#fef08a"
              strokeWidth="9"
              strokeLinecap="round"
              opacity="0.55"
            />
            <path
              d="M9 32 C9 20, 17 14, 24 14 C31 14, 39 20, 39 30"
              fill="none"
              stroke="#f59e0b"
              strokeWidth="4.2"
              strokeLinecap="round"
            />
            <circle cx="11.5" cy="25.5" r="1.4" fill="#fffbeb" />
            <circle cx="17" cy="17.2" r="1.4" fill="#fffbeb" />
            <circle cx="24" cy="14" r="1.5" fill="#ffffff" />
            <circle cx="31" cy="17.2" r="1.4" fill="#fffbeb" />
            <circle cx="36.5" cy="24.5" r="1.4" fill="#fffbeb" />
            <rect x="6" y="31" width="9" height="5" rx="2" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1" />
            <circle cx="10.5" cy="33.5" r="1" fill="#22c55e" />
          </svg>
        );

      case "downlight":
        // Recessed Smart Ceiling Downlight (嵌入式智能筒灯)
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("智能筒灯")}>
            <path d="M13 21 L7 41 H41 L35 21 Z" fill="#fde68a" opacity="0.28" />
            <ellipse cx="24" cy="18" rx="15" ry="6.5" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
            <ellipse cx="24" cy="18.2" rx="10.2" ry="4.2" fill="#fef3c7" stroke="#f59e0b" strokeWidth="0.9" />
            <ellipse cx="24" cy="18.4" rx="5.5" ry="2.2" fill="#ffffff" />
          </svg>
        );

      case "door-lock":
        // Xiaomi Smart Door Lock S20 Pro (小米智能门锁)
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("小米智能门锁")}>
            <rect x="14" y="4" width="20" height="40" rx="5" fill="#1e293b" stroke="#475569" strokeWidth="1.2" />
            <rect x="16.5" y="7" width="15" height="14" rx="2.5" fill="#0f172a" />
            {[10.5, 14, 17.5].flatMap((y) =>
              [19.5, 24, 28.5].map((x) => (
                <circle key={`${x}-${y}`} cx={x} cy={y} r="0.95" fill="#cbd5e1" opacity="0.85" />
              )),
            )}
            <rect x="18" y="24" width="12" height="15" rx="3" fill="#334155" stroke="#64748b" strokeWidth="0.8" />
            <circle cx="24" cy="29.5" r="3.2" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.3" />
            <circle cx="24" cy="29.5" r="1.1" fill="#38bdf8" />
          </svg>
        );

      case "smart-toilet":
        // Modern One-Piece Smart Toilet (智能马桶)
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("智能马桶")}>
            <path
              d="M12 10 C12 7.5, 14 6, 17 6 H25 C28 6, 29.5 8, 29.5 11 V18 H35.5 C38 18, 39.5 19.8, 39.5 22 C39.5 29.5, 34.5 34.5, 28 36 V40 H15 V35.5 C12.8 33.5, 12 30.5, 12 26 Z"
              fill="#f8fafc"
              stroke="#cbd5e1"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <path d="M17 18 H38" stroke="#cbd5e1" strokeWidth="1.2" />
            <path d="M16 14.5 H29" stroke="#e2e8f0" strokeWidth="1.2" strokeLinecap="round" />
            <circle cx="33" cy="22.5" r="2.1" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="0.9" />
            <circle cx="33" cy="22.5" r="0.8" fill="#38bdf8" />
          </svg>
        );

      case "smart-scale":
        // Mi Body Composition Scale S400 (米家体脂秤)
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("米家体脂秤")}>
            <rect x="7" y="7" width="34" height="34" rx="7.5" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
            <rect x="18" y="11" width="12" height="3.2" rx="1.6" fill="#334155" />
            <circle cx="15.5" cy="18.5" r="3.4" fill="#e2e8f0" stroke="#cbd5e1" strokeWidth="0.9" />
            <circle cx="32.5" cy="18.5" r="3.4" fill="#e2e8f0" stroke="#cbd5e1" strokeWidth="0.9" />
            <circle cx="15.5" cy="31.5" r="3.4" fill="#e2e8f0" stroke="#cbd5e1" strokeWidth="0.9" />
            <circle cx="32.5" cy="31.5" r="3.4" fill="#e2e8f0" stroke="#cbd5e1" strokeWidth="0.9" />
            <circle cx="24" cy="25" r="2" fill="#94a3b8" opacity="0.45" />
          </svg>
        );

      case "window-sensor":
        // Magnetic Door & Window Sensor (门窗磁感应器)
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("门窗感应器")}>
            <rect x="11" y="9" width="14" height="30" rx="6" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
            <circle cx="18" cy="15.5" r="1.4" fill="#38bdf8" />
            <line x1="15" y1="24" x2="21" y2="24" stroke="#cbd5e1" strokeWidth="1.3" strokeLinecap="round" />
            <rect x="29.5" y="14" width="8.5" height="20" rx="4.2" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.2" />
            <line x1="25.5" y1="24" x2="29" y2="24" stroke="#38bdf8" strokeWidth="1.4" strokeDasharray="1.5 1.5" />
          </svg>
        );

      case "water-leak":
        // Aqara Water Leak Guard (水浸卫士)
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("水浸卫士")}>
            <circle cx="24" cy="24" r="16.5" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
            <circle cx="24" cy="24" r="12.5" fill="#ffffff" stroke="#e2e8f0" strokeWidth="1" />
            <path
              d="M24 14.5 C24 14.5, 18 22, 18 26.2 A6 6 0 0 0 30 26.2 C30 22, 24 14.5, 24 14.5 Z"
              fill="#38bdf8"
              opacity="0.22"
              stroke="#0284c7"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path d="M21.8 26.2 A2.3 2.3 0 0 0 24 28.5" fill="none" stroke="#0284c7" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
        );

      case "temp-sensor":
        // Mi E-Ink Temperature & Humidity Monitor (电子墨水屏温湿度计)
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("智能温湿度计")}>
            <rect x="7" y="7" width="34" height="34" rx="7.5" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
            <rect x="11.5" y="11.5" width="25" height="25" rx="3.5" fill="#eef2f6" stroke="#cbd5e1" strokeWidth="0.9" />
            <text
              x="24"
              y="24.5"
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              fill="#1e293b"
              fontFamily="ui-monospace, monospace"
            >
              24°
            </text>
            <path d="M17.5 30.5 H23.5" stroke="#64748b" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="29" cy="30.5" r="2.2" fill="none" stroke="#0ea5e9" strokeWidth="1.2" />
          </svg>
        );

      case "presence-sensor":
        // Xiaomi mmWave Human Presence Sensor (小米人在传感器)
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("人在传感器")}>
            <path d="M16.5 11.5 A11 11 0 0 1 31.5 11.5" fill="none" stroke="#38bdf8" strokeWidth="1.4" strokeLinecap="round" opacity="0.65" />
            <path d="M19.5 15 A6.8 6.8 0 0 1 28.5 15" fill="none" stroke="#0284c7" strokeWidth="1.5" strokeLinecap="round" />
            <rect x="13" y="18" width="22" height="17" rx="8.5" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
            <circle cx="24" cy="26.5" r="4.8" fill="#1e293b" />
            <circle cx="24" cy="26.5" r="2.2" fill="#38bdf8" opacity="0.7" />
            <path d="M18 35.5 H30 L32 40 H16 Z" fill="#e2e8f0" stroke="#cbd5e1" strokeWidth="1" strokeLinejoin="round" />
          </svg>
        );

      case "appliance":
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("家电")}>
            <rect x="9" y="6" width="30" height="36" rx="5" fill="#e2e8f0" stroke="#94a3b8" />
            <path d="M18 19a8 8 0 1 0 12 0m-6-5v10" stroke="#64748b" strokeWidth="3" strokeLinecap="round" fill="none" />
          </svg>
        );

      case "smart-hub":
        // Tuya / Smart Home Gateway Hub (涂鸦智能家居网关)
        return (
          <svg viewBox="0 0 48 48" className="h-10 w-10 drop-shadow-[0_2px_4px_rgba(15,23,42,0.12)]">
            <rect x="8" y="14" width="32" height="22" rx="7" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
            <path d="M18 24 A8.5 8.5 0 0 1 30 24" fill="none" stroke="#f97316" strokeWidth="1.5" strokeLinecap="round" />
            <path d="M20.5 26.5 A5 5 0 0 1 27.5 26.5" fill="none" stroke="#fb923c" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="24" cy="29" r="1.6" fill="#f97316" />
          </svg>
        );

      default:
        return (
          <svg viewBox="0 0 48 48" className={productClass} aria-label={tr("智能家居设备")}>
            <rect x="8" y="10" width="32" height="28" rx="8" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.2" />
            <path d="M17.5 23.5 A9 9 0 0 1 30.5 23.5" fill="none" stroke="#006FFF" strokeWidth="1.6" strokeLinecap="round" opacity="0.55" />
            <path d="M20.5 26.5 A5 5 0 0 1 27.5 26.5" fill="none" stroke="#006FFF" strokeWidth="1.6" strokeLinecap="round" />
            <circle cx="24" cy="29.5" r="2" fill="#006FFF" />
          </svg>
        );
    }
  })();

  return (
    <div data-device-kind={kind} className={`shrink-0 ${wrapClass}`}>
      {isWideGateway ? inner : <div className={SCALE_MAP[size]}>{inner}</div>}
    </div>
  );
}
