import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clipSrc, type ClipFile } from "../api";
import { t } from "../i18n";

const fmt = (s: number) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");
const SPEEDS = [0.5, 1, 1.5, 2];
const icon = (d: string) => (
  <svg viewBox="0 0 24 24" aria-hidden>
    <path d={d} />
  </svg>
);
const PLAY = "M8 5.5v13l10.5-6.5z";
const PAUSE = "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z";

interface Props {
  clip: ClipFile;
  /** "x / n" and the arrows; absent with one clip */
  index: number;
  count: number;
  meta: string;
  onNav: (step: -1 | 1) => void;
  onClose: () => void;
  /** absent: the button isn't shown */
  onFolder?: () => void;
  onDelete?: () => void;
  onShare?: () => void;
  /** saves start..end (seconds) as a new clip, or as a GIF */
  onCut?: (start: number, end: number, gif: boolean) => Promise<void>;
}

/** A clip, full size: our own controls (scrub, speed, volume, fullscreen) and the keyboard. */
export function ClipViewer({ clip, index, count, meta, onNav, onClose, onFolder, onDelete, onShare, onCut }: Props) {
  const [cut, setCut] = useState<{ a: number; b: number } | null>(null);
  const [cutting, setCutting] = useState<"" | "clip" | "gif">("");
  const v = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(true);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  const [vol, setVol] = useState(() => Number(localStorage.getItem("sovereign-clip-volume") ?? 1));
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [idle, setIdle] = useState(false);
  const timer = useRef<number>(undefined);

  const toggle = () => {
    const el = v.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
  };
  const seek = (s: number) => {
    const el = v.current;
    if (el) el.currentTime = Math.max(0, Math.min(el.duration || 0, s));
  };
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen())?.catch(() => {});
  const wake = () => {
    setIdle(false);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setIdle(true), 2200);
  };

  useEffect(() => {
    if (v.current) {
      v.current.volume = vol;
      v.current.muted = muted;
    }
    try {
      localStorage.setItem("sovereign-clip-volume", String(vol));
    } catch {
      // storage blocked: the volume lasts this session
    }
  }, [vol, muted]);
  useEffect(() => {
    if (v.current) v.current.playbackRate = speed;
  }, [speed, clip.path]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && e.target.type !== "range") return;
      const k = e.key;
      if (k === "Escape" && !document.fullscreenElement) onClose();
      else if (k === " " || k === "k") toggle();
      else if (k === "ArrowRight") seek((v.current?.currentTime ?? 0) + 5);
      else if (k === "ArrowLeft") seek((v.current?.currentTime ?? 0) - 5);
      else if (k === "f") full();
      else if (k === "m") setMuted((m) => !m);
      else if (k === "PageDown" || k === "]") onNav(1);
      else if (k === "PageUp" || k === "[") onNav(-1);
      else return;
      e.preventDefault();
      wake();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }); // reads the latest handlers each render
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const pct = dur ? (time / dur) * 100 : 0;
  // On <body>: the page's entrance animation would otherwise make it the box `position: fixed` fills.
  return createPortal(
    <div className="clipv" role="dialog" aria-modal="true" aria-label={clip.name} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <header className="clipv-head">
        <div className="clipv-title">
          <b title={clip.name}>{clip.name}</b>
          <small>{meta}</small>
        </div>
        {onCut && !cut && (
          <button className="clipv-btn" aria-label={t("Cut")} title={t("Cut")} onClick={() => setCut({ a: 0, b: Math.min(dur, 30) || dur })}>
            {icon("M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12")}
          </button>
        )}
        {onShare && (
          <button className="clipv-share" onClick={onShare}>
            {icon("M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M12 3v13M7 8l5-5 5 5")}
            {t("Share")}
          </button>
        )}
        {onFolder && (
          <button className="clipv-btn" aria-label={t("Show in folder")} title={t("Show in folder")} onClick={onFolder}>
            {icon("M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z")}
          </button>
        )}
        {onDelete && (
          <button className="clipv-btn danger" aria-label={t("Delete")} title={t("Delete")} onClick={onDelete}>
            {icon("M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13")}
          </button>
        )}
        <button className="clipv-btn" aria-label={t("Close")} title={t("Close")} onClick={onClose}>
          {icon("M6 6l12 12M18 6 6 18")}
        </button>
      </header>

      <div className={`clipv-stage${idle && playing ? " idle" : ""}`} ref={box} onPointerMove={wake}>
        <video
          key={clip.path}
          ref={v}
          src={clipSrc(clip.path)}
          autoPlay
          onClick={toggle}
          onDoubleClick={full}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(e) => {
            const now = e.currentTarget.currentTime;
            // while cutting, the chosen part plays in a loop
            if (cut && (now >= cut.b || now < cut.a - 0.25)) e.currentTarget.currentTime = cut.a;
            setTime(now);
          }}
          onLoadedMetadata={(e) => {
            setDur(e.currentTarget.duration);
            e.currentTarget.volume = vol;
            e.currentTarget.playbackRate = speed;
          }}
        />
        {!playing && (
          <button className="clipv-big" aria-label={t("Play")} onClick={toggle}>
            {icon(PLAY)}
          </button>
        )}
        {count > 1 && (
          <>
            <button className="clipv-nav prev" aria-label={t("Previous clip")} disabled={index === 0} onClick={() => onNav(-1)}>
              {icon("M15 5l-7 7 7 7")}
            </button>
            <button className="clipv-nav next" aria-label={t("Next clip")} disabled={index === count - 1} onClick={() => onNav(1)}>
              {icon("M9 5l7 7-7 7")}
            </button>
          </>
        )}
        <div className="clipv-bar">
          <input
            className="clipv-scrub"
            type="range"
            min={0}
            max={dur || 0}
            step={0.01}
            value={time}
            aria-label={t("Position")}
            style={{ "--p": `${pct}%` } as React.CSSProperties}
            onChange={(e) => seek(Number(e.target.value))}
          />
          <div className="clipv-row">
            <button className="clipv-btn" aria-label={playing ? t("Pause") : t("Play")} onClick={toggle}>
              {icon(playing ? PAUSE : PLAY)}
            </button>
            <button className="clipv-btn" aria-label={t("Back 5 seconds")} onClick={() => seek(time - 5)}>
              {icon("M11 7 6 12l5 5M18 7l-5 5 5 5")}
            </button>
            <button className="clipv-btn" aria-label={t("Forward 5 seconds")} onClick={() => seek(time + 5)}>
              {icon("M13 7l5 5-5 5M6 7l5 5-5 5")}
            </button>
            <span className="clipv-time">
              {fmt(time)} / {fmt(dur)}
            </span>
            <span className="clipv-spacer" />
            <button className="clipv-btn" aria-label={muted ? t("Unmute") : t("Mute")} onClick={() => setMuted(!muted)}>
              {icon(muted || vol === 0 ? "M4 9h4l5-4v14l-5-4H4zM17 9l4 6M21 9l-4 6" : "M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12")}
            </button>
            <input
              className="clipv-vol"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : vol}
              aria-label={t("Volume")}
              style={{ "--p": `${(muted ? 0 : vol) * 100}%` } as React.CSSProperties}
              onChange={(e) => {
                setVol(Number(e.target.value));
                setMuted(false);
              }}
            />
            <button className="clipv-speed" aria-label={t("Speed")} onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}>
              {speed}×
            </button>
            <button className="clipv-btn" aria-label={t("Full screen")} onClick={full}>
              {icon("M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5")}
            </button>
          </div>
        </div>
      </div>
      {cut && onCut && (
        <div className="clipv-cut" role="group" aria-label={t("Cut")}>
          <div className="clipv-cut-track" style={{ "--a": `${(cut.a / (dur || 1)) * 100}%`, "--b": `${(cut.b / (dur || 1)) * 100}%` } as React.CSSProperties}>
            <input
              type="range"
              min={0}
              max={dur || 0}
              step={0.1}
              value={cut.a}
              aria-label={t("Start")}
              onChange={(e) => {
                const a = Math.min(Number(e.target.value), cut.b - 0.5);
                setCut({ ...cut, a });
                seek(a);
              }}
            />
            <input
              type="range"
              min={0}
              max={dur || 0}
              step={0.1}
              value={cut.b}
              aria-label={t("End")}
              onChange={(e) => {
                const b = Math.max(Number(e.target.value), cut.a + 0.5);
                setCut({ ...cut, b });
                seek(Math.max(cut.a, b - 1.5));
              }}
            />
          </div>
          <div className="clipv-row">
            <span className="clipv-time">
              {fmt(cut.a)} – {fmt(cut.b)} · {(cut.b - cut.a).toFixed(1)} s
            </span>
            <span className="clipv-spacer" />
            <button className="btn" disabled={!!cutting} onClick={() => setCut(null)}>{t("Cancel")}</button>
            <button
              className="btn"
              disabled={!!cutting || cut.b - cut.a > 15}
              title={cut.b - cut.a > 15 ? t("A GIF can be up to 15 seconds") : undefined}
              onClick={() => (setCutting("gif"), onCut(cut.a, cut.b, true).finally(() => setCutting("")))}
            >
              {cutting === "gif" ? t("Making the GIF…") : t("Save as GIF")}
            </button>
            <button className="btn-primary" disabled={!!cutting} onClick={() => (setCutting("clip"), onCut(cut.a, cut.b, false).then(() => setCut(null)).finally(() => setCutting("")))}>
              {cutting === "clip" ? t("Saving…") : t("Save clip")}
            </button>
          </div>
        </div>
      )}
      {count > 1 && <p className="clipv-count">{index + 1} / {count}</p>}
    </div>,
    document.body,
  );
}
