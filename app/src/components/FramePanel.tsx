import { useEffect, useRef, useState } from "react";
import { frameGet, frameLive, frameSet, frameToggle, type FrameLive, type FrameSettings, type FrameStopReason, type FrameView, type Game } from "../api";
import type { Notify } from "./Toast";
import { t } from "../i18n";
import { Lead } from "./SettingsPage";
import { useHotkeys } from "../hotkeys";

/** What a game gets until it or "All games" says otherwise; matches the backend's default (off). */
export const FRAME_DEFAULT: FrameSettings = {
  mode: "always_off",
  frame_gen: true,
  upscaler: "off",
  preset: "quality",
  sharpness: 0.25,
  low_latency: false,
};

/** A game's own settings, else the All games ones, else the default. */
export function effectiveFrame(view: FrameView | undefined, gameId: string): { settings: FrameSettings; own: boolean } {
  const own = view?.settings[gameId];
  if (own) return { settings: { ...FRAME_DEFAULT, ...own }, own: true };
  const all = gameId !== "*" ? view?.settings["*"] : undefined;
  return { settings: { ...FRAME_DEFAULT, ...all }, own: false };
}

const REASONS: Record<FrameStopReason, string> = {
  unsupported: "This version of Windows can't capture games. It needs Windows 10 version 1903 or later.",
  capture_failed: "The game window couldn't be captured.",
  black_frames: "The game comes through black, which usually means exclusive fullscreen. Switch the game to borderless or windowed.",
  device_lost: "The graphics driver reset.",
  gpu_over_budget: "The graphics card couldn't keep up.",
  game_fps_dropped: "It was costing the game too much FPS.",
  window_gone: "The game window closed.",
};

/** One line on what the engine is doing right now, in plain words. */
export function frameStatus(live: FrameLive): string {
  const s = live.stats;
  if (!live.started || !s) return t("Looking for the game window…");
  const reason = s.reason ? t(REASONS[s.reason]) : "";
  if (s.state === "failed") return t("Stopped for this game. {reason}", { reason }).trim();
  if (s.guard === "gave_up") return t("Turned off for this game. {reason}", { reason }).trim();
  if (s.guard === "cooling") return t("Paused for a moment. {reason}", { reason }).trim();
  if (s.reason === "black_frames") return t("Not shown. {reason}", { reason });
  if (s.state === "starting" || s.state === "idle") return t("Starting…");
  if (s.state === "paused") return t("Paused while the game is in the background.");
  if (!s.enabled) return t("Turned off with the shortcut.");
  if (s.generating) return t("On: a generated frame between each two real ones.");
  if (s.output) return t("On: upscaling only.");
  return t("Watching: the game already runs at your screen's refresh rate.");
}

const fps = (v: number | null) => (v == null ? "–" : String(Math.round(v)));
const ms = (v: number) => (v < 10 ? v.toFixed(1) : String(Math.round(v)));

interface Props {
  gameId: string;
  games: Game[];
  notify: Notify;
}

/** The smoothness engine's settings for the chosen game, and live numbers while a game runs. */
export function FramePanel({ gameId, games, notify }: Props) {
  const [view, setView] = useState<FrameView>();
  const [live, setLive] = useState<FrameLive | null>(null);
  const [sharp, setSharp] = useState<number | null>(null);
  const keys = useHotkeys();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    frameGet().then(setView).catch((e) => notify(String(e)));
  }, [notify]);

  // once a second, the numbers of the game that is running now
  useEffect(() => {
    let gone = false;
    const poll = () =>
      frameLive()
        .then((l) => !gone && setLive(l ?? null))
        .catch(() => {}); // the panel just stays as it was
    poll();
    const id = setInterval(poll, 1000);
    return () => {
      gone = true;
      clearInterval(id);
    };
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => setSharp(null), [gameId]);

  const { settings: f, own } = effectiveFrame(view, gameId);

  async function save(next: FrameSettings) {
    try {
      setView(await frameSet(gameId, next));
    } catch (e) {
      notify(String(e));
    }
  }

  /** The slider saves once it rests, not on every step. */
  function slide(v: number) {
    setSharp(v);
    clearTimeout(timer.current);
    const next = { ...f, sharpness: v / 100 };
    timer.current = setTimeout(() => save(next).then(() => setSharp(null)), 300);
  }

  async function toggle() {
    try {
      await frameToggle();
      setLive(await frameLive());
    } catch (e) {
      notify(String(e));
    }
  }

  const running = live ? games.find((g) => g.id === live.gameId)?.name ?? live.gameId : null;
  const s = live?.stats;
  const genOn = f.mode !== "always_off" && f.frame_gen;

  return (
    <section className="set-card">
      <h2 className="field-label">{t("Smoothness engine")}</h2>
      {f.mode === "always_off" && f.upscaler === "off" && (
        <p className="field-help">{t("Off. Pick Auto or Always on under When to turn it on; it starts with the next game you open.")}</p>
      )}
      <p className="field-help">
        {t("Captures the game's window and shows a smoother copy over it. Nothing is added to the game, so anti-cheat is not touched. It works with borderless or windowed games; exclusive fullscreen comes through black.")}
      </p>
      {!own && gameId !== "*" && <p className="field-help">{t("This game uses the All games setting until you change something here.")}</p>}

      <label className="toggle">
        <Lead icon="smooth" title={t("When")} sub={f.mode === "auto" ? t("On while the game's FPS stays below your screen's refresh rate, off once it catches up") : f.mode === "always_on" ? t("On for the whole game") : t("Never")} />
        <select className="input" aria-label={t("When")} disabled={!view} value={f.mode} onChange={(e) => save({ ...f, mode: e.target.value as FrameSettings["mode"] })}>
          <option value="auto">{t("Auto (recommended)")}</option>
          <option value="always_on">{t("Always on")}</option>
          <option value="always_off">{t("Always off")}</option>
        </select>
      </label>
      <label className="toggle">
        <Lead icon="sparkle" title={t("Frame generation ×2")} on={genOn} sub={t("Draws a frame between each two the game draws. ×2 is the aim; how close it gets depends on your graphics card.")} />
        <input type="checkbox" role="switch" className="switch" disabled={!view} checked={f.frame_gen} onChange={(e) => save({ ...f, frame_gen: e.target.checked })} />
      </label>
      <label className="toggle">
        <Lead icon="bolt" title={t("Low latency (PvP)")} on={genOn && f.low_latency} sub={t("Guesses the next frame instead of waiting for it: less delay, more smearing on fast moves")} />
        <input type="checkbox" role="switch" className="switch" disabled={!view || !f.frame_gen} checked={f.low_latency} onChange={(e) => save({ ...f, low_latency: e.target.checked })} />
      </label>
      <label className="toggle">
        <Lead icon="monitor" title={t("Upscaling")} sub={t("Enlarges a windowed game to fill your screen, up to 2×")} />
        <select className="input" aria-label={t("Upscaling")} disabled={!view} value={f.upscaler} onChange={(e) => save({ ...f, upscaler: e.target.value as FrameSettings["upscaler"] })}>
          <option value="off">{t("Off")}</option>
          <option value="fsr">AMD FSR 1</option>
          <option value="nis">NVIDIA NIS</option>
        </select>
      </label>
      <label className="toggle">
        <Lead icon="gauge" title={t("Quality")} sub={t("Performance uses less of the graphics card and gives a rougher picture")} />
        <select className="input" aria-label={t("Quality")} disabled={!view} value={f.preset} onChange={(e) => save({ ...f, preset: e.target.value as FrameSettings["preset"] })}>
          <option value="quality">{t("Quality")}</option>
          <option value="balanced">{t("Balanced")}</option>
          <option value="performance">{t("Performance")}</option>
        </select>
      </label>
      <label className="toggle">
        <Lead icon="sparkle" title={t("Sharpness")} sub={f.upscaler === "off" ? t("Used when upscaling is on") : `${sharp ?? Math.round(f.sharpness * 100)}%`} />
        <input
          type="range"
          className="clip-volume"
          aria-label={t("Sharpness")}
          min={0}
          max={100}
          step={5}
          disabled={!view || f.upscaler === "off"}
          value={sharp ?? Math.round(f.sharpness * 100)}
          onChange={(e) => slide(Number(e.target.value))}
        />
      </label>

      {live && (
        <div className="frame-live" role="status" aria-label={t("Smoothness engine now")}>
          <div className="frame-live-head">
            <strong>{running}</strong>
            <span>{frameStatus(live)}</span>
          </div>
          {s && (
            <>
              <div className="frame-live-nums">
                <div>
                  <b>{fps(s.realFps)}</b>
                  <span>{t("Game FPS")}</span>
                  {s.realLow1 != null && <small>{t("1% low {n}", { n: fps(s.realLow1) })}</small>}
                </div>
                <div>
                  <b>{s.output ? fps(s.presentedFps) : "–"}</b>
                  <span>{t("On screen")}</span>
                  {s.refreshHz != null && <small>{t("screen {n} Hz", { n: fps(s.refreshHz) })}</small>}
                </div>
                <div>
                  <b>{s.latency ? ms(s.latency.avgMs) : "–"}</b>
                  <span>{t("Measured delay (ms)")}</span>
                  <small>{s.latency ? t("95% under {n} ms", { n: ms(s.latency.p95Ms) }) : t("Not measured yet")}</small>
                </div>
              </div>
              <p className="field-help">
                {[
                  s.gpuMs != null ? t("Graphics card: {n} ms per frame", { n: ms(s.gpuMs) }) : null,
                  s.modelledDelayMs != null ? t("×2 adds about {n} ms by design (estimate)", { n: ms(s.modelledDelayMs) }) : null,
                  s.srcSize && s.outSize && (s.srcSize[0] !== s.outSize[0] || s.srcSize[1] !== s.outSize[1])
                    ? `${s.srcSize[0]}×${s.srcSize[1]} → ${s.outSize[0]}×${s.outSize[1]}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <p className="field-help">{t("Game FPS counts only the frames the game drew. On screen also counts generated frames. The delay is from the game's frame reaching Windows to ours on screen; mouse-to-screen delay needs a camera or a sensor.")}</p>
            </>
          )}
          {live.started && s && s.state !== "failed" && (
            <div className="field-row">
              <button className="btn" onClick={toggle}>
                {s.enabled ? t("Turn off") : t("Turn on")}
              </button>
              {keys.frame && <span className="field-help">{t("Shortcut: {key}", { key: keys.frame })}</span>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
