import { useEffect, useState, type KeyboardEvent } from "react";
import {
  clipsFolder,
  clipsInstall,
  clipsReady,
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
  type ClipSettings,
  type HiddenGame,
  type Settings,
} from "../api";
import { statusText, useUpdateStatus } from "../update";
import { applyTheme, THEMES, toTheme, type Theme } from "../themes";
import type { Notify } from "./Toast";
import { LANG, setLang, t, type Lang } from "../i18n";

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

const LENGTHS = [15, 30, 60, 120, 300];

type Toggle = "hide_on_launch" | "restore_on_exit" | "auto_update" | "discord_rpc" | "start_with_windows" | "close_to_tray";

export function SettingsPage({ onAddGame, onRescan, scanning, notify }: Props) {
  const [saved, setSaved] = useState<Settings>();
  const [hidden, setHidden] = useState<HiddenGame[]>([]);
  const [clipsDir, setClipsDir] = useState("");
  /** ffmpeg download progress 0..1 while it runs */
  const [fetching, setFetching] = useState<number | null>(null);
  const [binding, setBinding] = useState(false);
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

  function bindKey(e: KeyboardEvent) {
    e.preventDefault();
    if (e.key === "Escape") return setBinding(false);
    const k = accelerator(e);
    if (!k) return;
    setBinding(false);
    setClips({ hotkey: k });
  }

  async function pickClipApp() {
    const app = await pickExe();
    if (typeof app === "string") setClips({ source: "app", app });
  }

  async function pickClipsDir() {
    const dir = await pickFolder();
    if (typeof dir === "string") setClips({ dir });
  }

  function toggle(field: Toggle, label: string) {
    return (
      <label className="toggle">
        <span>{label}</span>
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

  return (
    <section className="settings">
      <h1>{t("Settings")}</h1>

      <section className="set-card">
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
      </section>

      <section className="set-card">
        <label className="toggle">
          <span>{t("Language")}</span>
          <select className="input" aria-label="Language" value={LANG} onChange={(e) => setLang(e.target.value as Lang)}>
            <option value="en">English</option>
            <option value="tr">Türkçe</option>
          </select>
        </label>
      </section>

      <section className="set-card">
        <h2 className="field-label">{t("While playing")}</h2>
        {toggle("hide_on_launch", t("Hide Sovereign Client when a game starts"))}
        {toggle("restore_on_exit", t("Reopen Sovereign Client when the game closes"))}
        {toggle("discord_rpc", t("Show the game on Discord"))}
      </section>

      <section className="set-card">
        <h2 className="field-label">{t("Clips")}</h2>
        <label className="toggle">
          <span>{fetching !== null ? t("Downloading ffmpeg… {pct}%", { pct: Math.round(fetching * 100) }) : t("Record clips while playing")}</span>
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
          <span>{t("Record")}</span>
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
        <label className="toggle">
          <span>{t("Clip length")}</span>
          <select className="input" disabled={!saved} value={saved?.clips.seconds ?? 30} onChange={(e) => setClips({ seconds: Number(e.target.value) })}>
            {LENGTHS.map((s) => (
              <option key={s} value={s}>{s < 60 ? t("{n} seconds", { n: s }) : t("{n} min", { n: s / 60 })}</option>
            ))}
          </select>
        </label>
        <div className="toggle">
          <span>{t("Save clip hotkey")}</span>
          <button
            className="btn hotkey"
            disabled={!saved}
            aria-label={`${t("Save clip hotkey")}: ${saved?.clips.hotkey ?? ""}`}
            onClick={() => setBinding(true)}
            onKeyDown={binding ? bindKey : undefined}
            onBlur={() => setBinding(false)}
          >
            {binding ? t("Press a key…") : saved?.clips.hotkey}
          </button>
        </div>
        <label className="toggle">
          <span>{t("Quality")}</span>
          <select className="input" disabled={!saved} value={saved?.clips.quality ?? "medium"} onChange={(e) => setClips({ quality: e.target.value as ClipSettings["quality"] })}>
            <option value="low">{t("Low")}</option>
            <option value="medium">{t("Medium")}</option>
            <option value="high">{t("High")}</option>
          </select>
        </label>
        <div className="toggle">
          <span>{t("Clips folder")}</span>
          <span className="clips-dir" title={clipsDir}>{clipsDir}</span>
          <button className="btn" disabled={!saved} onClick={pickClipsDir}>{t("Change")}</button>
        </div>
      </section>

      <section className="set-card">
        <h2 className="field-label">{t("Startup")}</h2>
        {toggle("start_with_windows", t("Start with Windows"))}
        {toggle("close_to_tray", t("Keep running in the tray when closed"))}
      </section>

      <section className="set-card">
        <h2 className="field-label">{t("Updates")}</h2>
        {update && <p className="field-help">{t("Version {v}", { v: update.current })}</p>}
        {toggle("auto_update", t("Check automatically"))}
        <div className="field-row">
          <button className="btn" onClick={() => updateCheck().catch((e) => notify(String(e)))} disabled={checking}>
            {t("Check now")}
          </button>
          <span className="update-result" role="status">{statusText(update)}</span>
        </div>
      </section>

      <section className="set-card">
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
      <section className="set-card">
        <h2 className="field-label">{t("About")}</h2>
        <div className="field-row">
          <button className="btn" onClick={() => openDoc("terms").catch((e) => notify(String(e)))}>{t("Terms")}</button>
          <button className="btn" onClick={() => openDoc("privacy").catch((e) => notify(String(e)))}>{t("Privacy")}</button>
          <button className="btn" onClick={() => openLogs().catch((e) => notify(String(e)))}>{t("Open log folder")}</button>
        </div>
      </section>
    </section>
  );
}
