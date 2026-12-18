import { useEffect, useState, type KeyboardEvent, type UIEvent } from "react";
import {
  clipsFolder,
  clipsInstall,
  clipsReady,
  clipsTestSound,
  getSettings,
  hiddenGames,
  onClipsProgress,
  openDoc,
  pickExe,
  openLogs,
  pickFolder,
  setSettings,
  unhideGame,
  updateCheck,
  voiceInstall,
  voiceReady,
  onVoiceProgress,
  type ClipSettings,
  type HiddenGame,
  type HotKeys,
  type Settings,
} from "../api";
import { DEFAULT_HOTKEYS, fKeyPreset, isGlobalKey } from "../hotkeys";
import { statusText, useUpdateStatus } from "../update";
import { applyBackdrop, BACKDROPS, storedBackdrop, type Backdrop } from "../backdrop";
import { applyTheme, THEMES, toTheme, type Theme } from "../themes";
import type { Notify } from "./Toast";
import { LANG, setLang, t, type Lang } from "../i18n";

const ICONS = {
  globe: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9M12 3c-2.5 2.7-3.8 5.7-3.8 9s1.3 6.3 3.8 9",
  hide: "M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a15 15 0 0 1-2.6 3.2M6.6 6.6C4.3 8.1 3 12 3 12s4 6 9 6a8.6 8.6 0 0 0 4.2-1.1M9.9 9.9a3 3 0 0 0 4.2 4.2",
  reopen: "M4 4h16v16H4zM9 15l6-6M10 9h5v5",
  video: "M3 6h12v12H3zM15 10l6-3v10l-6-3z",
  monitor: "M3 4h18v12H3zM8 20h8M12 16v4",
  keyboard: "M2 6h20v12H2zM6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10",
  wave: "M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4",
  chat: "M4 4h16v12H8l-4 4z",
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3",
  bell: "M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4",
  volume: "M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12",
  sparkle: "M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z",
  folder: "M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z",
  power: "M12 3v9M6.3 6.3a8 8 0 1 0 11.4 0",
  tray: "M3 13h5l1 3h6l1-3h5M5 5h14l2 8v6H3v-6z",
  refresh: "M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4",
  bolt: "M13 2 4 14h7l-1 8 9-12h-7z",
  smooth: "M3 17c3 0 4-10 9-10s6 10 9 10",
  signal: "M5 20v-3M10 20v-7M15 20v-11M20 20V4",
  chip: "M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4",
  freeze: "M12 2v20M4.9 6.5l14.2 11M19.1 6.5 4.9 17.5M9 4l3 2 3-2M9 20l3-2 3 2",
  gauge: "M4.5 17.5a8.5 8.5 0 1 1 15 0M12 14.5 15.5 9.5",
};
/** Discord's mark (Simple Icons, CC0), filled rather than stroked. */
const DISCORD =
  "M20.32 4.37a19.8 19.8 0 0 0-4.89-1.52.07.07 0 0 0-.08.04c-.21.38-.44.87-.61 1.25a18.27 18.27 0 0 0-5.49 0 12.64 12.64 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.74 19.74 0 0 0-4.88 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 5.99 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.23-1.99a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.87-.89.08.08 0 0 1-.01-.13l.37-.29a.07.07 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.06 0a.07.07 0 0 1 .08.01l.37.29a.08.08 0 0 1-.01.13c-.6.35-1.22.65-1.87.89a.08.08 0 0 0-.04.11c.36.7.77 1.36 1.23 1.99a.08.08 0 0 0 .08.03 19.84 19.84 0 0 0 6-3.03.08.08 0 0 0 .03-.06c.5-5.18-.84-9.67-3.55-13.66a.06.06 0 0 0-.03-.03zM8.02 15.33c-1.18 0-2.16-1.09-2.16-2.42s.96-2.42 2.16-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.33-.96 2.42-2.16 2.42zm7.97 0c-1.18 0-2.15-1.09-2.15-2.42s.95-2.42 2.15-2.42c1.21 0 2.18 1.1 2.16 2.42 0 1.33-.95 2.42-2.16 2.42z";
export type IconName = keyof typeof ICONS | "discord";

/** A setting row's start: its icon, its name in bold and, for a switch, "On"/"Off" under it
 *  (then `sub`, what it does). */
export function Lead({ icon, title, on, sub }: { icon: IconName; title: string; on?: boolean; sub?: string }) {
  return (
    <>
      <span className="set-icon" aria-hidden>
        {icon === "discord" ? (
          <svg viewBox="0 0 24 24" fill="currentColor"><path d={DISCORD} /></svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[icon]} /></svg>
        )}
      </span>
      <span className="set-text">
        <b>{title}</b>
        {(on !== undefined || sub) && (
          <small aria-hidden>
            {on !== undefined && <i className={on ? "set-on" : undefined}>{on ? t("On") : t("Off")}</i>}
            {on !== undefined && sub && " · "}
            {sub}
          </small>
        )}
      </span>
    </>
  );
}

interface Props {
  onAddGame: () => void;
  onRescan: () => void;
  /** A scan (including its art fill) is running. */
  scanning: boolean;
  notify: Notify;
}

/** A hotkey in the form the backend reads ("Ctrl+Shift+C", "F8"); null for a lone modifier. */
export function accelerator(e: { key: string; code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): string | null {
  if (["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(e.key)) return null;
  const key = e.code.replace(/^(Key|Digit)/, "");
  return [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", key].filter(Boolean).join("+");
}

const LENGTHS = [15, 30, 60, 120, 300, 600, 1200];
/** Video bit rate per quality, as clips.rs sets it (Mbit/s). */
const MBPS = { low: 8, medium: 15, high: 30 };

/** Most disk the buffer takes for `seconds` (2 s pieces, 4 spare, plus 160 kbit/s sound), in GB. */
export function bufferGb(seconds: number, quality: keyof typeof MBPS): number {
  return ((seconds + 8) * (MBPS[quality] + 0.16)) / 8 / 1024;
}

function lengthLabel(s: number, quality: keyof typeof MBPS) {
  if (s < 60) return t("{n} seconds", { n: s });
  const min = t("{n} min", { n: +(s / 60).toFixed(1) });
  // Long buffers cost gigabytes of disk: say so where the length is picked.
  return s >= 300 ? `${min} · ${t("up to {gb} GB", { gb: bufferGb(s, quality).toFixed(1) })}` : min;
}
/** Offered in turn for a new clip key. */
const SPARE_KEYS = ["F8", "F9", "F7", "F6", "F5", "F10", "F11", "F12"];

type Toggle = "hide_on_launch" | "restore_on_exit" | "auto_update" | "discord_rpc" | "start_with_windows" | "close_to_tray";

export function SettingsPage({ onAddGame, onRescan, scanning, notify }: Props) {
  const [saved, setSaved] = useState<Settings>();
  const [active, setActive] = useState("general");
  const [hidden, setHidden] = useState<HiddenGame[]>([]);
  const [clipsDir, setClipsDir] = useState("");
  /** ffmpeg download progress 0..1 while it runs */
  const [fetching, setFetching] = useState<number | null>(null);
  /** index of the clip key waiting for a new hotkey */
  const [binding, setBinding] = useState<number | null>(null);
  /** the shortcut waiting for a new hotkey */
  const [hkBinding, setHkBinding] = useState<keyof HotKeys | null>(null);
  /** the volume slider while it is dragged; saved and played when let go */
  const [volume, setVolume] = useState<number | null>(null);
  /** voice recognition download progress 0..1 while it runs */
  const [voiceFetch, setVoiceFetch] = useState<number | null>(null);
  const [home, setHome] = useState(() => localStorage.getItem("sov-home") || "classic");
  const [backdrop, setBackdrop] = useState<Backdrop>(storedBackdrop);
  const update = useUpdateStatus();
  const checking = update?.state === "checking" || update?.state === "downloading";

  useEffect(() => {
    hiddenGames().then(setHidden).catch(() => {}); // the list just stays empty
    clipsFolder().then(setClipsDir).catch(() => {});
    getSettings()
      .then((s) => {
        setSaved(s);
      })
      .catch((e) => notify(String(e)));
  }, [notify]);

  async function store(next: Settings) {
    try {
      await setSettings(next);
      setSaved(next);
      return true;
    } catch (e) {
      notify(String(e));
      return false;
    }
  }

  async function pickTheme(theme: Theme) {
    if (!saved) return;
    applyTheme(theme); // live, before the save round-trip
    if (!(await store({ ...saved, theme }))) applyTheme(saved.theme);
  }

  async function setClips(patch: Partial<ClipSettings>) {
    if (!saved) return;
    if (await store({ ...saved, clips: { ...saved.clips, ...patch } })) clipsFolder().then(setClipsDir).catch(() => {});
  }

  /** Turning clips on fetches ffmpeg first, once. */
  async function enableClips(on: boolean) {
    if (on && !(await clipsReady().catch(() => false))) {
      setFetching(0);
      const off = await onClipsProgress((p) => setFetching(p.total ? p.done / p.total : 0));
      try {
        await clipsInstall();
      } catch (e) {
        notify(String(e));
        return;
      } finally {
        off();
        setFetching(null);
      }
    }
    await setClips({ enabled: on });
  }

  const clipKeys = saved?.clips.keys ?? [];
  const setKeys = (keys: ClipSettings["keys"]) => setClips({ keys });

  function bindKey(i: number, e: KeyboardEvent) {
    e.preventDefault();
    if (e.key === "Escape") return setBinding(null);
    const k = accelerator(e);
    if (!k) return;
    setBinding(null);
    if (clipKeys.some((o, j) => j !== i && o.hotkey.toLowerCase() === k.toLowerCase())) return notify(t("{key} is already a clip key", { key: k }));
    setKeys(clipKeys.map((o, j) => (j === i ? { ...o, hotkey: k } : o)));
  }

  const hotkeys = { ...DEFAULT_HOTKEYS, ...saved?.hotkeys };
  const fPreset = fKeyPreset(clipKeys.map((o) => o.hotkey));
  /** The backend refuses a taken or repeated key and keeps the old ones. */
  const setHotkeys = (next: HotKeys) => saved && store({ ...saved, hotkeys: next });

  function bindHotkey(name: keyof HotKeys, e: KeyboardEvent) {
    e.preventDefault();
    if (e.key === "Escape") return setHkBinding(null);
    // the two keys that may stay unbound
    if ((name === "panel" || name === "frame") && e.key === "Delete") {
      setHkBinding(null);
      return setHotkeys({ ...hotkeys, [name]: "" });
    }
    const k = accelerator(e);
    if (!k) return;
    if (!isGlobalKey(k)) return notify(t("Use Ctrl, Alt or Shift with a key, or an F key"));
    setHkBinding(null);
    setHotkeys({ ...hotkeys, [name]: k });
  }

  /** Turning voice on fetches Vosk and its model first, once. */
  async function enableVoice(on: boolean) {
    if (on && !(await voiceReady().catch(() => false))) {
      setVoiceFetch(0);
      const off = await onVoiceProgress((p) => setVoiceFetch(p.total ? p.done / p.total : 0));
      try {
        await voiceInstall();
      } catch (e) {
        notify(String(e));
        return;
      } finally {
        off();
        setVoiceFetch(null);
      }
    }
    await setClips({ voice: on });
  }

  const phrases = saved?.clips.phrases ?? [];
  const setPhrases = (p: ClipSettings["phrases"]) => setClips({ phrases: p });

  /** Saves the dragged volume and plays the chime at it. */
  function commitVolume() {
    if (volume === null) return;
    clipsTestSound(volume).catch(() => {});
    setClips({ volume });
    setVolume(null);
  }

  function addKey() {
    const free = SPARE_KEYS.find((k) => !clipKeys.some((o) => o.hotkey.toLowerCase() === k.toLowerCase()));
    if (free) setKeys([...clipKeys, { hotkey: free, seconds: 300 }]);
  }

  async function pickClipApp() {
    const app = await pickExe();
    if (typeof app === "string") setClips({ source: "app", app });
  }

  async function pickClipsDir() {
    const dir = await pickFolder(clipsDir || undefined);
    if (typeof dir === "string") setClips({ dir });
  }

  function toggle(field: Toggle, label: string, icon: IconName) {
    return (
      <label className="toggle">
        <Lead icon={icon} title={label} on={saved?.[field] ?? true} />
        <input
          type="checkbox"
          role="switch"
          className="switch"
          disabled={!saved}
          checked={saved?.[field] ?? true}
          onChange={(e) => saved && store({ ...saved, [field]: e.target.checked })}
        />
      </label>
    );
  }

  const sections: [string, string][] = [
    ["general", t("General")],
    ["appearance", t("Appearance")],
    ["playing", t("While playing")],
    ["clips", t("Clips")],
    ["shortcuts", t("Shortcuts")],
    ["startup", t("Startup")],
    ["updates", t("Updates")],
    ["library", t("Library")],
    ["about", t("About")],
  ];

  /** The last group whose top has reached the top of the scroller (the last one at the bottom). */
  function spy(e: UIEvent<HTMLDivElement>) {
    const box = e.currentTarget;
    let cur = sections[0][0];
    for (const [id] of sections) {
      const el = document.getElementById(`prefs-${id}`);
      if (el && el.offsetTop <= box.scrollTop + 48) cur = id;
    }
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) {
      const target = document.getElementById(`prefs-${active}`);
      if (target && target.offsetTop >= box.scrollTop) return;
      cur = sections[sections.length - 1][0];
    }
    setActive(cur);
  }

  function go(id: string) {
    setActive(id);
    document.getElementById(`prefs-${id}`)?.scrollIntoView?.({ block: "start" });
  }

  /** Arrow keys move between the category buttons. */
  function navKeys(e: KeyboardEvent<HTMLElement>) {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const all = Array.from(e.currentTarget.querySelectorAll("button"));
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length]?.focus();
  }

  return (
    <section className="settings preferences prefs">
      <h1>{t("Settings")}</h1>
      <div className="prefs-body">
      <nav className="prefs-nav" aria-label={t("Settings")} onKeyDown={navKeys}>
        {sections.map(([id, label]) => (
          <button key={id} type="button" aria-current={active === id ? "true" : undefined} onClick={() => go(id)}>
            {label}
          </button>
        ))}
      </nav>
      <div className="prefs-content" onScroll={spy}>

      <section className="set-card" id="prefs-general">
        <h2 className="field-label">{t("General")}</h2>
        <label className="toggle">
          <Lead icon="globe" title={t("Language")} />
          <select className="input" aria-label={t("Language")} value={LANG} onChange={(e) => setLang(e.target.value as Lang)}>
            <option value="en">English</option>
            <option value="tr">Türkçe</option>
          </select>
        </label>
      </section>

      <section className="set-card" id="prefs-appearance">
        <h2 className="field-label" id="appearance">{t("Appearance")}</h2>
        <div className="themes" role="radiogroup" aria-labelledby="appearance">
          {THEMES.map((t) => (
            <label key={t.id} className="theme-opt">
              <input
                type="radio"
                name="theme"
                value={t.id}
                disabled={!saved}
                checked={toTheme(saved?.theme) === t.id}
                onChange={() => pickTheme(t.id)}
              />
              <span className="theme-swatch" data-theme={t.id} aria-hidden>
                <i />
                <b />
              </span>
              <span className="theme-name">{t.name}</span>
            </label>
          ))}
        </div>
        <label className="toggle">
          <Lead icon="monitor" title={t("Library home")} />
          <select className="input" value={home} aria-label={t("Library home")} onChange={e => {
            localStorage.setItem("sov-home", e.target.value);
            setHome(e.target.value);
          }}>
            <option value="classic">{t("Full banner")}</option>
            <option value="compact">{t("Compact banner")}</option>
            <option value="recent">{t("Last played first")}</option>
          </select>
        </label>
        <div className="backdrops" role="group" aria-label={t("Animated background")}>
          {(["off", ...BACKDROPS.map((b) => b.id)] as Backdrop[]).map((id) => (
            <button key={id} type="button" className="btn" aria-pressed={backdrop === id} onClick={() => setBackdrop(applyBackdrop(id))}>
              {id === "off" ? t("Off") : t(BACKDROPS.find((b) => b.id === id)!.name)}
            </button>
          ))}
        </div>
      </section>

      <section className="set-card" id="prefs-playing">
        <h2 className="field-label">{t("While playing")}</h2>
        {toggle("hide_on_launch", t("Hide SOV when a game starts"), "hide")}
        {toggle("restore_on_exit", t("Reopen SOV when the game closes"), "reopen")}
        <label className="toggle">{t("Show move ratings during bot games")}
          <input type="checkbox" className="switch" defaultChecked={localStorage.getItem("sov-live-marks") !== "off"}
            onChange={e => localStorage.setItem("sov-live-marks", e.target.checked ? "on" : "off")} />
        </label>
        {toggle("discord_rpc", t("Show the game on Discord"), "discord")}
      </section>

      <section className="set-card" id="prefs-clips">
        <h2 className="field-label">{t("Clips")}</h2>
        <label className="toggle">
          <Lead icon="video" title={fetching !== null ? t("Downloading ffmpeg… {pct}%", { pct: Math.round(fetching * 100) }) : t("Record clips while playing")} on={saved?.clips.enabled ?? false} />
          <input
            type="checkbox"
            role="switch"
            className="switch"
            disabled={!saved || fetching !== null}
            checked={saved?.clips.enabled ?? false}
            onChange={(e) => enableClips(e.target.checked)}
          />
        </label>
        <label className="toggle">
          <Lead icon="monitor" title={t("Record")} />
          <select
            className="input"
            disabled={!saved}
            value={saved?.clips.source ?? "games"}
            onChange={(e) => (e.target.value === "app" && !saved?.clips.app ? pickClipApp() : setClips({ source: e.target.value as ClipSettings["source"] }))}
          >
            <option value="games">{t("Games launched here")}</option>
            <option value="screen">{t("Whole screen, always")}</option>
            <option value="app">{saved?.clips.app ? t("Only {app}", { app: saved.clips.app.split(/[\\/]/).pop() ?? "" }) : t("One app…")}</option>
          </select>
          {saved?.clips.source === "app" && <button className="btn" onClick={pickClipApp}>{t("Change")}</button>}
        </label>
        {saved?.clips.source === "games" && (
          <label className="toggle">
            <Lead icon="monitor" title={t("Smart clips")} sub={t("Save the last 30 seconds after a sudden rise in system audio during a game. Up to 6 per hour. Microphone input never triggers a clip.")} />
            <input type="checkbox" className="switch" aria-label={t("Smart clips")} checked={!!saved.clips.smart}
              disabled={!saved.clips.enabled} onChange={(e) => setClips({ smart: e.target.checked })} />
          </label>
        )}
        <div className="toggle clip-keys">
          <Lead icon="keyboard" title={t("Clip keys")} />
          <ul>
            {clipKeys.map((k, i) => (
              <li key={i}>
                <button
                  className="btn hotkey"
                  aria-label={`${t("Clip key")}: ${k.hotkey}`}
                  onClick={() => setBinding(i)}
                  onKeyDown={binding === i ? (e) => bindKey(i, e) : undefined}
                  onBlur={() => setBinding(null)}
                >
                  {binding === i ? t("Press a key…") : k.hotkey}
                </button>
                <select
                  className="input"
                  aria-label={t("Length for {key}", { key: k.hotkey })}
                  value={k.seconds}
                  onChange={(e) => setKeys(clipKeys.map((o, j) => (j === i ? { ...o, seconds: Number(e.target.value) } : o)))}
                >
                  {[...new Set([...LENGTHS, k.seconds])].sort((a, b) => a - b).map((s) => (
                    <option key={s} value={s}>{lengthLabel(s, saved?.clips.quality ?? "medium")}</option>
                  ))}
                </select>
                <button
                  className="btn"
                  aria-label={t("Remove {key}", { key: k.hotkey })}
                  disabled={clipKeys.length < 2}
                  onClick={() => setKeys(clipKeys.filter((_, j) => j !== i))}
                >
                  ✕
                </button>
              </li>
            ))}
            {clipKeys.length < SPARE_KEYS.length && (
              <li>
                <button className="btn" disabled={!saved} onClick={addKey}>{t("Add key")}</button>
              </li>
            )}
          </ul>
        </div>
        <label className="toggle">
          <Lead icon="wave" title={voiceFetch !== null ? t("Downloading voice recognition… {pct}%", { pct: Math.round(voiceFetch * 100) }) : t("Save clips by voice")} on={saved?.clips.voice ?? false} />
          <input
            type="checkbox"
            role="switch"
            className="switch"
            disabled={!saved || voiceFetch !== null}
            checked={saved?.clips.voice ?? false}
            onChange={(e) => enableVoice(e.target.checked)}
          />
        </label>
        {saved?.clips.voice && (
          <div className="toggle clip-keys">
            <Lead icon="chat" title={t("Phrases (English)")} />
            <ul>
              {phrases.map((p, i) => (
                <li key={`${i}-${p.phrase}`}>
                  <input
                    className="input clip-phrase"
                    defaultValue={p.phrase}
                    aria-label={t("Phrase {n}", { n: i + 1 })}
                    placeholder="clip that"
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (!v) return void (e.target.value = p.phrase);
                      if (v !== p.phrase) setPhrases(phrases.map((o, j) => (j === i ? { ...o, phrase: v } : o)));
                    }}
                    onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                  />
                  <select
                    className="input"
                    aria-label={t("Length for phrase {n}", { n: i + 1 })}
                    value={p.seconds}
                    onChange={(e) => setPhrases(phrases.map((o, j) => (j === i ? { ...o, seconds: Number(e.target.value) } : o)))}
                  >
                    {[...new Set([...LENGTHS, p.seconds])].sort((a, b) => a - b).map((s) => (
                      <option key={s} value={s}>{lengthLabel(s, saved?.clips.quality ?? "medium")}</option>
                    ))}
                  </select>
                  <button
                    className="btn"
                    aria-label={t("Remove phrase {n}", { n: i + 1 })}
                    disabled={phrases.length < 2}
                    onClick={() => setPhrases(phrases.filter((_, j) => j !== i))}
                  >
                    ✕
                  </button>
                </li>
              ))}
              <li>
                <button className="btn" onClick={() => setPhrases([...phrases, { phrase: "save the last five", seconds: 300 }])}>{t("Add phrase")}</button>
              </li>
            </ul>
          </div>
        )}
        <label className="toggle">
          <Lead icon="mic" title={t("Record my microphone")} on={saved?.clips.mic ?? false} />
          <input
            type="checkbox"
            role="switch"
            className="switch"
            disabled={!saved}
            checked={saved?.clips.mic ?? false}
            onChange={(e) => setClips({ mic: e.target.checked })}
          />
        </label>
        <label className="toggle">
          <Lead icon="bell" title={t("Sound when a clip is saved")} on={saved?.clips.sound ?? true} />
          <input
            type="checkbox"
            role="switch"
            className="switch"
            disabled={!saved}
            checked={saved?.clips.sound ?? true}
            onChange={(e) => setClips({ sound: e.target.checked })}
          />
        </label>
        {saved?.clips.sound && (
          <label className="toggle">
            <Lead icon="volume" title={t("Sound volume")} />
            <input
              type="range"
              className="clip-volume"
              min={0}
              max={100}
              value={volume ?? saved.clips.volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              onPointerUp={commitVolume}
              onKeyUp={commitVolume}
            />
          </label>
        )}
        <label className="toggle">
          <Lead icon="sparkle" title={t("Quality")} />
          <select className="input" disabled={!saved} value={saved?.clips.quality ?? "medium"} onChange={(e) => setClips({ quality: e.target.value as ClipSettings["quality"] })}>
            <option value="low">{t("Low")}</option>
            <option value="medium">{t("Medium")}</option>
            <option value="high">{t("High")}</option>
          </select>
        </label>
        <div className="toggle">
          <Lead icon="folder" title={t("Clips folder")} />
          <span className="clips-dir" title={clipsDir}>{clipsDir}</span>
          <button className="btn" disabled={!saved} onClick={pickClipsDir}>{t("Change")}</button>
        </div>
      </section>

      <section className="set-card" id="prefs-shortcuts">
        <h2 className="field-label">{t("Shortcuts")}</h2>
        {(
          [
            ["panel", t("In-game panel · last tab")],
            ["social", t("Social overlay")],
            ["show", t("Show music panel")],
            ["toggle", t("Play / pause")],
            ["previous", t("Previous track")],
            ["next", t("Next track")],
            ["frame", t("Smoothness engine on/off")],
          ] as [keyof HotKeys, string][]
        ).map(([name, label]) => (
          <div className="toggle" key={name}>
            <Lead icon="keyboard" title={label} />
            <button
              className="btn hotkey"
              aria-label={`${label}: ${hotkeys[name] || t("Assign key")}`}
              disabled={!saved}
              onClick={() => setHkBinding(name)}
              onKeyDown={hkBinding === name ? (e) => bindHotkey(name, e) : undefined}
              onBlur={() => setHkBinding(null)}
            >
              {hkBinding === name ? t("Press a key…") : hotkeys[name] || t("Assign key")}
            </button>
          </div>
        ))}
        <div className="toggle">
          <Lead icon="keyboard" title={t("Presets")} sub={t("Click a key, then press a combo or an F key. Esc cancels.")} />
          <button
            className="btn"
            disabled={!saved || !fPreset}
            title={saved && !fPreset ? t("Too many F keys are used by clip keys") : undefined}
            onClick={() => fPreset && setHotkeys({ ...fPreset, panel: hotkeys.panel, frame: hotkeys.frame })}
          >
            {t("F keys")}
          </button>
          <button className="btn" disabled={!saved} onClick={() => setHotkeys(DEFAULT_HOTKEYS)}>{t("Reset")}</button>
        </div>
      </section>

      <section className="set-card" id="prefs-startup">
        <h2 className="field-label">{t("Startup")}</h2>
        {toggle("start_with_windows", t("Start with Windows"), "power")}
        {toggle("close_to_tray", t("Keep running in the tray when closed"), "tray")}
      </section>

      <section className="set-card" id="prefs-updates">
        <h2 className="field-label">{t("Updates")}</h2>
        {update && <p className="field-help">{t("Version {v}", { v: update.current })}</p>}
        {toggle("auto_update", t("Check automatically"), "refresh")}
        <div className="field-row">
          <button className="btn" onClick={() => updateCheck().catch((e) => notify(String(e)))} disabled={checking}>
            {t("Check now")}
          </button>
          <span className="update-result" role="status">{statusText(update)}</span>
        </div>
      </section>

      <section className="set-card" id="prefs-library">
        <h2 className="field-label">{t("Library")}</h2>
        <div className="field-row">
          <button className="btn" onClick={onAddGame}>{t("Add game (.exe)")}</button>
          <button className="btn" onClick={onRescan} disabled={scanning}>
            {scanning ? t("Scanning…") : t("Rescan")}
          </button>
        </div>
        {hidden.length > 0 && (
          <>
            <h3 className="field-label">{t("Hidden games")}</h3>
            <ul className="hidden-games">
              {hidden.map((g) => (
                <li key={g.id}>
                  <span>{g.name}</span>
                  <button className="btn" onClick={() => unhideGame(g.id).then(setHidden).catch((e) => notify(String(e)))}>
                    {t("Show")}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <section className="set-card" id="prefs-about">
        <h2 className="field-label">{t("About")}</h2>
        <div className="field-row">
          <button className="btn" onClick={() => openDoc("terms").catch((e) => notify(String(e)))}>{t("Terms")}</button>
          <button className="btn" onClick={() => openDoc("privacy").catch((e) => notify(String(e)))}>{t("Privacy")}</button>
          <button className="btn" onClick={() => openLogs().catch((e) => notify(String(e)))}>{t("Open log folder")}</button>
        </div>
      </section>
      </div>
      </div>
    </section>
  );
}
