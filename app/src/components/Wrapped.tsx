import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { artSrc, clipsList, libraryMeta, mcProfiles, savePng, type ClipFile, type Game, type McProfileView, type PlayStats } from "../api";
import { playTime } from "../filter";
import { t } from "../i18n";
import type { Notify } from "./Toast";
import { startMusic, type Music } from "../wrappedMusic";

export interface WrapData {
  year: number;
  total: number;
  games: number;
  top: { name: string; seconds: number; art: string | null }[];
  mc: { seconds: number; sessions: number; top: string | null };
  clips: number;
}

/** The year's numbers. shortcut: play time isn't kept per year, so it counts everything SOV has
 *  recorded (SOV is newer than a year); keep a yearly total in the store before the next Wrapped. */
export function wrapData(games: Game[], play: Record<string, PlayStats>, profiles: McProfileView[], clips: ClipFile[], year: number): WrapData {
  const played = games.map((g) => ({ name: g.name, seconds: play[g.id]?.seconds ?? 0, art: g.art.hero ?? g.art.card })).filter((g) => g.seconds > 0);
  played.sort((a, b) => b.seconds - a.seconds);
  const mcTop = [...profiles].sort((a, b) => b.play_seconds - a.play_seconds)[0];
  const inYear = (s: number) => new Date(s * 1000).getFullYear() === year;
  return {
    year,
    total: played.reduce((a, g) => a + g.seconds, 0) + profiles.reduce((a, p) => a + p.play_seconds, 0),
    games: played.length,
    top: played.slice(0, 5),
    mc: { seconds: profiles.reduce((a, p) => a + p.play_seconds, 0), sessions: profiles.reduce((a, p) => a + p.sessions, 0), top: mcTop?.play_seconds ? mcTop.name : null },
    clips: clips.filter((c) => inYear(c.modified)).length,
  };
}

const hours = (s: number) => Math.round(s / 360) / 10;

/** The share card as a PNG (1080×1350), drawn by hand so nothing needs a screenshot. */
export async function drawCard(d: WrapData): Promise<Uint8Array> {
  const c = document.createElement("canvas");
  c.width = 1080;
  c.height = 1350;
  const x = c.getContext("2d")!;
  const css = getComputedStyle(document.documentElement);
  const brand = css.getPropertyValue("--brand").trim() || "#e8c25a";
  const g = x.createLinearGradient(0, 0, 1080, 1350);
  g.addColorStop(0, "#14121c");
  g.addColorStop(1, "#05040a");
  x.fillStyle = g;
  x.fillRect(0, 0, 1080, 1350);
  const glow = x.createRadialGradient(860, 160, 20, 860, 160, 620);
  glow.addColorStop(0, brand + "66");
  glow.addColorStop(1, "transparent");
  x.fillStyle = glow;
  x.fillRect(0, 0, 1080, 1350);
  const font = (w: number, px: number) => `${w} ${px}px "Segoe UI", system-ui, sans-serif`;
  x.fillStyle = brand;
  x.font = font(800, 40);
  x.fillText(`SOV WRAPPED ${d.year}`, 80, 130);
  x.fillStyle = "#fff";
  x.font = font(900, 190);
  x.fillText(`${hours(d.total)}`, 80, 360);
  x.fillStyle = "rgba(255,255,255,.7)";
  x.font = font(600, 46);
  x.fillText(t("hours of play"), 80, 430);
  x.fillStyle = "rgba(255,255,255,.5)";
  x.font = font(800, 30);
  x.fillText(t("TOP GAMES").toUpperCase(), 80, 560);
  d.top.forEach((gm, i) => {
    const y = 640 + i * 92;
    x.fillStyle = i === 0 ? brand : "rgba(255,255,255,.35)";
    x.font = font(900, 54);
    x.fillText(`${i + 1}`, 80, y);
    x.fillStyle = "#fff";
    x.font = font(700, 46);
    const name = gm.name.length > 26 ? gm.name.slice(0, 25) + "…" : gm.name;
    x.fillText(name, 150, y);
    x.fillStyle = "rgba(255,255,255,.55)";
    x.font = font(600, 36);
    const tm = playTime(gm.seconds);
    x.fillText(tm, 1000 - x.measureText(tm).width, y);
  });
  const stats: [string, string][] = [
    [String(d.games), t("games")],
    [String(d.clips), t("clips")],
    [`${hours(d.mc.seconds)} h`, "Minecraft"],
  ];
  stats.forEach(([v, k], i) => {
    const sx = 80 + i * 320;
    x.fillStyle = "rgba(255,255,255,.06)";
    x.beginPath();
    x.roundRect(sx, 1130, 280, 140, 24);
    x.fill();
    x.fillStyle = "#fff";
    x.font = font(800, 54);
    x.fillText(v, sx + 28, 1200);
    x.fillStyle = "rgba(255,255,255,.55)";
    x.font = font(600, 28);
    x.fillText(k, sx + 28, 1245);
  });
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
  return new Uint8Array(await blob!.arrayBuffer());
}

/** SOV Wrapped: the year in a few full-screen story slides, then a card to save. */
export function Wrapped({ games, notify, onClose }: { games: Game[]; notify: Notify; onClose: () => void }) {
  const [d, setD] = useState<WrapData | null>(null);
  const [i, setI] = useState(0);
  const music = useRef<Music | null>(null);
  const [muted, setMuted] = useState(() => localStorage.getItem("sov-wrapped-muted") === "1");
  // the music starts with Wrapped (it opens on a click, so the browser lets it play)
  useEffect(() => {
    music.current = startMusic();
    return () => music.current?.stop();
  }, []);
  useEffect(() => {
    music.current?.setMuted(muted);
    try {
      localStorage.setItem("sov-wrapped-muted", muted ? "1" : "0");
    } catch {
      // storage blocked
    }
  }, [muted]);
  useEffect(() => {
    if (i > 0 && !muted) music.current?.chime();
  }, [i]); // eslint-disable-line react-hooks/exhaustive-deps
  const year = new Date().getMonth() === 0 ? new Date().getFullYear() - 1 : new Date().getFullYear();

  useEffect(() => {
    Promise.all([libraryMeta(), mcProfiles().catch(() => []), clipsList().catch(() => [])])
      .then(([meta, profiles, clips]) => setD(wrapData(games, meta.play, profiles, clips, year)))
      .catch((e) => notify(t(String(e))));
  }, [games, notify, year]);

  const slides = useMemo(() => {
    if (!d) return [];
    const s: { key: string; bg?: string | null; body: React.ReactNode }[] = [
      {
        key: "intro",
        body: (
          <>
            <small className="wr-kicker">SOV WRAPPED</small>
            <h1 className="wr-huge">{d.year}</h1>
            <p className="wr-lead">{t("Your year in games. Ready?")}</p>
          </>
        ),
      },
      {
        key: "total",
        body: (
          <>
            <small className="wr-kicker">{t("You played for")}</small>
            <h1 className="wr-huge">{hours(d.total)}</h1>
            <p className="wr-lead">{t("hours, across {n} games", { n: d.games })}</p>
            <p className="wr-note">{t("That's {days} full days.", { days: Math.round((d.total / 86400) * 10) / 10 })}</p>
          </>
        ),
      },
    ];
    if (d.top[0])
      s.push({
        key: "top",
        bg: artSrc(d.top[0].art),
        body: (
          <>
            <small className="wr-kicker">{t("Your #1 game")}</small>
            <h1 className="wr-big">{d.top[0].name}</h1>
            <p className="wr-lead">{playTime(d.top[0].seconds)}</p>
          </>
        ),
      });
    if (d.top.length > 1)
      s.push({
        key: "five",
        body: (
          <>
            <small className="wr-kicker">{t("Your top games")}</small>
            <ol className="wr-list">
              {d.top.map((g, n) => (
                <li key={g.name} style={{ animationDelay: `${n * 120}ms` }}>
                  <b>{n + 1}</b>
                  {g.art ? <img src={artSrc(g.art) ?? undefined} alt="" /> : <span />}
                  <span>{g.name}</span>
                  <small>{playTime(g.seconds)}</small>
                </li>
              ))}
            </ol>
          </>
        ),
      });
    if (d.mc.seconds > 0)
      s.push({
        key: "mc",
        body: (
          <>
            <small className="wr-kicker">Minecraft</small>
            <h1 className="wr-huge">{hours(d.mc.seconds)}</h1>
            <p className="wr-lead">{t("hours in {n} sessions", { n: d.mc.sessions })}</p>
            {d.mc.top && <p className="wr-note">{t("Mostly in {name}", { name: d.mc.top })}</p>}
          </>
        ),
      });
    if (d.clips > 0)
      s.push({
        key: "clips",
        body: (
          <>
            <small className="wr-kicker">{t("Moments you kept")}</small>
            <h1 className="wr-huge">{d.clips}</h1>
            <p className="wr-lead">{t("clips saved this year")}</p>
          </>
        ),
      });
    s.push({
      key: "card",
      body: (
        <>
          <small className="wr-kicker">SOV WRAPPED {d.year}</small>
          <div className="wr-card">
            <h1>{hours(d.total)} <small>{t("hours")}</small></h1>
            <ol>
              {d.top.map((g, n) => (
                <li key={g.name}>
                  <b>{n + 1}</b> {g.name} <small>{playTime(g.seconds)}</small>
                </li>
              ))}
            </ol>
            <div className="wr-stats">
              <span><b>{d.games}</b>{t("games")}</span>
              <span><b>{d.clips}</b>{t("clips")}</span>
              <span><b>{hours(d.mc.seconds)} h</b>Minecraft</span>
            </div>
          </div>
          <div className="wr-actions" onClick={(e) => e.stopPropagation()}>
            <button
              className="btn-primary"
              onClick={async () => {
                try {
                  await savePng(`SOV Wrapped ${d.year}`, await drawCard(d));
                  notify(t("Saved to Pictures\\SOV"), "info");
                } catch (e) {
                  notify(t(String(e)));
                }
              }}
            >
              {t("Save as image")}
            </button>
            <button className="btn" onClick={onClose}>{t("Close")}</button>
          </div>
        </>
      ),
    });
    return s;
  }, [d, notify, onClose]);

  const last = slides.length - 1;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" || e.key === " ") setI((n) => Math.min(last, n + 1));
      if (e.key === "ArrowLeft") setI((n) => Math.max(0, n - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [last, onClose]);
  // each slide moves on by itself, except the card
  useEffect(() => {
    if (!slides.length || i >= last) return;
    const id = setTimeout(() => setI(i + 1), 6000);
    return () => clearTimeout(id);
  }, [i, last, slides.length]);

  const slide = slides[i];
  return createPortal(
    <div className="wr" role="dialog" aria-modal="true" aria-label="SOV Wrapped">
      {slide?.bg && <div className="wr-bg" style={{ backgroundImage: `url("${slide.bg}")` }} />}
      <div className="wr-bars">
        {slides.map((s, n) => (
          <i key={s.key} className={n < i ? "done" : n === i ? "now" : ""} />
        ))}
      </div>
      <button className="wr-x" aria-label={t("Close")} onClick={onClose}>✕</button>
      <button className="wr-x wr-mute" aria-label={muted ? t("Unmute") : t("Mute")} title={muted ? t("Unmute") : t("Mute")} onClick={() => setMuted(!muted)}>
        {muted ? "🔇" : "🔊"}
      </button>
      <div className="wr-tap prev" onClick={() => setI(Math.max(0, i - 1))} />
      <div className="wr-tap next" onClick={() => setI(Math.min(last, i + 1))} />
      {!d && <div className="wr-slide"><span className="spinner" /></div>}
      {slide && (
        <div key={slide.key} className="wr-slide">
          {slide.body}
        </div>
      )}
    </div>,
    document.body,
  );
}
