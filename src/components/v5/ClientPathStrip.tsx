import { tr } from "../../i18n/index.ts";
import React from "react";
import { wifiSignalTextClass } from "../../lib/signalTone";
import type { ClientDevice, NetworkSnapshot } from "../../types/network";
import { HardwareGlyph } from "../HardwareGlyph";
import { IspCarrierLogo } from "../IspCarrierLogo";
import { carrierHopMs, fmtHop } from "../../features/clients/LatencyTest";

interface ClientPathStripProps {
  client: ClientDevice;
  snap: NetworkSnapshot;
  compact: boolean;
}

function HopLine({ hop, className = "" }: { hop: { airNext?: boolean }; className?: string }) {
  return <span data-air={hop.airNext || undefined} className={`min-w-2 flex-1 border-t-[1.5px] border-current opacity-60 ${hop.airNext ? "border-dashed" : ""} ${className}`} />;
}

/**
 * UniFi-inspired compact 4-hop end-to-end link chain:
 * Device --(5G -48 dBm)--> Access Point --(2.5G)--> N150 Gateway --(14 ms)--> ISP
 */
export function ClientPathStrip({ client, snap, compact }: ClientPathStripProps) {
  const isWired = client.band === "wired";
  const matchedAp = client.uplinkNodeId
    ? snap.apNodes.find((a) => a.id === client.uplinkNodeId)
    : undefined;
  const apName = isWired || (!client.band && !matchedAp)
    ? ""
    : matchedAp?.name ||
      client.uplinkLabel ||
      (client.uplinkNodeId && client.uplinkNodeId !== "router" ? client.uplinkNodeId : tr("无线 AP"));

  const meshAp = /mesh|无线/i.test(`${matchedAp?.model} ${matchedAp?.backhaul}`);
  const apChannel = client.band === "5g" ? matchedAp?.channel5g : matchedAp?.channel24g;

  const linkSpeed = client.linkSpeedMbps;
  const hop1Link = isWired
    ? typeof linkSpeed === "number" && linkSpeed >= 1000
      ? tr("{0}G 有线", linkSpeed / 1000)
      : typeof linkSpeed === "number" && linkSpeed > 0
        ? tr("{0}M 有线", linkSpeed)
        : client.uplinkNodeId ? tr("有线直连") : tr("有线")
    : `${client.band ? client.band.toUpperCase() : tr("未知")}${typeof client.signalDbm === "number" && client.signalDbm < 0 ? ` ${client.signalDbm} dBm` : ""}`;

  const apBackhaulLabel =
    matchedAp?.backhaul ||
    (typeof matchedAp?.backhaulSpeedMbps === "number" && matchedAp.backhaulSpeedMbps > 0
      ? matchedAp.backhaulSpeedMbps >= 1000
        ? `${matchedAp.backhaulSpeedMbps / 1000}G`
        : `${matchedAp.backhaulSpeedMbps}M`
      : tr("上联"));

  const wanOffline = snap.wanOnline === false;
  const ispName = snap.router?.ispDisplay || snap.router?.ispName || tr("运营商 WAN");
  const wanPingMs = carrierHopMs(snap);
  const wanPing = wanOffline ? tr("离线") : wanPingMs > 0 ? fmtHop(wanPingMs) : "—";
  const wanLinkTone: "ok" | "muted" | "bad" = wanOffline ? "bad" : wanPingMs > 0 ? "ok" : "muted";

  const gwHost =
    typeof window !== "undefined" && /^\d+\.\d+\.\d+\.\d+$/.test(window.location.hostname)
      ? window.location.hostname
      : snap.router.gatewayIp || "—";

  const hasSignal = !isWired && client.online && typeof client.signalDbm === "number" && client.signalDbm < 0;

  const nodes: Array<{
    icon: (size: "sm" | "md") => React.ReactNode;
    title: string;
    sub: string[];
    /** Drawn dashed: this hop goes through the air. */
    airNext?: boolean;
    linkNext?: string;
    tone?: "ok" | "muted" | "bad";
    linkTone?: "ok" | "muted" | "bad";
    linkClass?: string;
  }> = [
    {
      icon: (size) => <HardwareGlyph kind={client.kind} size={size} />,
      title: client.alias || client.name,
      sub: [client.ip || "-", client.mac ?? ""],
      airNext: !!apName,
      linkNext: hop1Link,
      tone: client.online ? "ok" : "muted",
      linkTone: client.online ? "ok" : "muted",
      linkClass: hasSignal ? wifiSignalTextClass(client.signalDbm) : undefined,
    },
    ...(apName
      ? [
          {
            icon: (size: "sm" | "md") => <HardwareGlyph kind={meshAp ? "mesh" : "ap"} size={size} />,
            title: apName,
            sub: [
              client.ssid && !/有线直连|^Wired/.test(client.ssid) ? client.ssid : tr("无线 AP"),
              apChannel ?? "",
            ],
            airNext: meshAp,
            linkNext: apBackhaulLabel,
            tone: (matchedAp?.online ?? true) ? ("ok" as const) : ("muted" as const),
            linkTone: (matchedAp?.online ?? true) ? ("ok" as const) : ("muted" as const),
          },
        ]
      : []),
    {
      icon: (size) => <HardwareGlyph kind="gateway" ports={snap.ports} size={size} />,
      title: tr("主路由"),
      sub: [gwHost],
      linkNext: wanPing,
      tone: "ok",
      linkTone: wanLinkTone,
    },
    {
      icon: (size) => <IspCarrierLogo carrierId={snap.router?.ispCarrierId} size={size === "md" ? 40 : 30} />,
      title: ispName,
      sub: [wanOffline ? tr("离线") : snap.router?.wanIp || tr("外网出口")],
      tone: wanOffline ? "bad" : "ok",
    },
  ];

  const dotClass = (tone?: "ok" | "muted" | "bad") =>
    tone === "bad"
      ? "bg-[var(--u5-bad)]"
      : tone === "muted"
        ? "bg-[var(--u5-offline)]"
        : "bg-[var(--u5-ok)]";

  const linkTextClass = (tone?: "ok" | "muted" | "bad") =>
    tone === "bad"
      ? "text-[var(--u5-bad)]"
      : tone === "muted"
        ? "text-[var(--u5-ink-3)]"
        : "text-[var(--u5-ok)]";

  const linkTone = (node: (typeof nodes)[number]) => node.linkClass ?? linkTextClass(node.linkTone);

  return (
    <div className="u5-m-card p-4 md:border md:border-[var(--u5-hairline)] md:shadow-none">
      {/* One layout at a time: a hidden copy would own the icons' SVG gradient ids and leave the visible ones unpainted. */}
      {compact ? (
        <div className="grid grid-cols-2 gap-x-3 gap-y-4">
          {nodes.map((node, idx) => (
            <div key={node.title + idx} className="flex min-w-0 items-center gap-2.5">
              <div data-hop className={`flex w-10 shrink-0 justify-center ${node.tone === "muted" ? "opacity-50" : ""}`}>{node.icon("sm")}</div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[length:var(--u5-fs-sm)] font-semibold text-[var(--u5-ink)]">
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass(node.tone)}`} />
                  <span className="truncate">{node.title}</span>
                </div>
                <div className="u5-mono mt-0.5 truncate text-[length:var(--u5-fs-xs)] text-[var(--u5-ink-3)]">{node.sub[0]}</div>
                {node.linkNext && (
                  <div className={`u5-mono mt-0.5 truncate text-[length:var(--u5-fs-xs)] font-medium ${node.linkClass ?? linkTextClass(node.linkTone)}`}>
                    {node.linkNext}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid justify-items-stretch" style={{ gridTemplateColumns: nodes.map((n) => (n.linkNext ? "auto minmax(min-content, 1fr)" : "auto")).join(" ") }}>
          {nodes.map((node, idx) => {
            const before = nodes[idx - 1];
            const col = idx * 2 + 1;
            return (
              <React.Fragment key={node.title + idx}>
                <div data-hop className={`flex h-12 items-center justify-center ${node.tone === "muted" ? "opacity-50" : ""}`} style={{ gridColumn: col, gridRow: 1 }}>
                  {node.icon("md")}
                </div>
                {/* The line runs from name to name, so it also fills what a short name leaves of its column. */}
                <div className="mt-2 flex items-center" style={{ gridColumn: col, gridRow: 2 }}>
                  {before ? <HopLine hop={before} className={linkTone(before)} /> : <span className="flex-1" />}
                  <div className="flex max-w-[124px] items-center gap-1.5 px-2 lg:max-w-[220px] text-[length:var(--u5-fs-base)] font-semibold text-[var(--u5-ink)]">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass(node.tone)}`} />
                    <span className="truncate" title={node.title}>{node.title}</span>
                  </div>
                  {node.linkNext ? <HopLine hop={node} className={linkTone(node)} /> : <span className="flex-1" />}
                </div>
                <div className="u5-mono mt-0.5 flex flex-col items-center text-[length:var(--u5-fs-xs)] leading-[1.5] text-[var(--u5-ink-3)]" style={{ gridColumn: col, gridRow: 3 }}>
                  {node.sub.filter(Boolean).map((line) => <span key={line} className="max-w-[124px] truncate lg:max-w-[220px]">{line}</span>)}
                </div>
                {node.linkNext && (
                  <div className={`mt-2 flex items-center ${linkTone(node)}`} style={{ gridColumn: col + 1, gridRow: 2 }}>
                    <HopLine hop={node} />
                    <span className="u5-mono whitespace-nowrap px-1.5 text-[length:var(--u5-fs-xs)] font-medium">{node.linkNext}</span>
                    <HopLine hop={node} />
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}
