import { useEffect, useRef, useState } from "react";
import { HardwareGlyph } from "../../components/HardwareGlyph";
import { IconCamera } from "../../components/v5/KubaiIcons";
import { whileVisible } from "../../engine/visiblePolling";
import { tr } from "../../i18n/index.ts";
import type { ClientDevice } from "../../types/network";

function CameraView({ client, showName }: { client: ClientDevice; showName: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<"loading" | "playing" | "failed" | "interrupted">("loading");
  const [attempt, retry] = useState(0);
  useEffect(() => whileVisible(() => {
    const player = video.current!;
    const url = `/api/v1/cameras/stream?mac=${encodeURIComponent(client.mac)}`;
    let started = false;
    let sub = false;
    let timer: number;
    function stop() {
      window.clearTimeout(timer);
      player.onplaying = player.ontimeupdate = player.onended = player.onerror = null;
      player.removeAttribute("src");
      player.load();
    }
    function fail() {
      stop();
      setStatus(started ? "interrupted" : "failed");
    }
    function watch() {
      window.clearTimeout(timer);
      timer = window.setTimeout(fail, 15_000);
    }
    function play(src: string) {
      player.src = src;
      void player.play().catch((err) => {
        if (err.name === "NotAllowedError") fail();
      });
      watch();
    }
    setStatus("loading");
    player.onplaying = () => {
      started = true;
      setStatus("playing");
    };
    player.ontimeupdate = watch;
    player.onended = fail;
    player.onerror = () => {
      // TP-LINK's secondary stream can offer H.264 when the main HEVC track is unsupported.
      if (!started && !sub && (player.error?.code === 3 || player.error?.code === 4)) {
        sub = true;
        play(url + "&sub=1");
      } else fail();
    };
    play(url);
    return stop;
  }), [client.mac, attempt]);

  return (
    <figure className="u5-m-card min-w-0 overflow-hidden">
      {showName && <figcaption className="flex items-center gap-2 px-3 py-2 text-sm font-medium">
        <HardwareGlyph kind={client.kind} size="sm" />
        <span className="truncate">{client.alias || client.name}</span>
        <span className="u5-mono ml-auto text-xs text-[var(--u5-ink-3)]">{client.ip}</span>
      </figcaption>}
      <div className="relative aspect-video bg-black">
        <video ref={video} className="size-full object-contain" autoPlay muted playsInline aria-label={client.alias || client.name} />
        {status !== "playing" && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-white">
            <span role="status">{status === "loading" ? tr("连接中…") : status === "interrupted" ? tr("画面已中断") : tr("摄像头不可用")}</span>
            {status !== "loading" && <button type="button" className="u5-btn u5-btn-primary" onClick={() => retry(attempt + 1)}>{tr("重试")}</button>}
          </div>
        )}
      </div>
    </figure>
  );
}

export function CameraPanel({ clients }: { clients: ClientDevice[] }) {
  const [open, setOpen] = useState(false);
  const cameras = clients.filter(c => c.cameraStream).sort((a, b) => a.ip.localeCompare(b.ip, undefined, { numeric: true }));
  if (!cameras.length) return null;
  return (
    <section className="flex flex-col items-start gap-3">
      <button type="button" className={`u5-btn ${open ? "u5-btn-primary" : "u5-btn-secondary"}`}
        aria-expanded={open} onClick={() => setOpen(!open)}>
        <IconCamera size={16} />{tr("实时画面")}
      </button>
      {open && (
        <div className={`grid w-full items-start gap-3 ${cameras.length > 1 ? "md:grid-cols-2" : "max-w-4xl"}`}>
          {cameras.map(c => <CameraView key={c.mac} client={c} showName={clients.length > 1} />)}
        </div>
      )}
    </section>
  );
}
