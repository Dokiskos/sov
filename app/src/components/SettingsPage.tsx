import { useEffect, useState } from "react";
import { getSettings, hiddenGames, openDoc, openLogs, setSettings, unhideGame, updateCheck, type HiddenGame, type Settings } from "../api";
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

type Toggle = "hide_on_launch" | "restore_on_exit" | "auto_update" | "discord_rpc" | "start_with_windows" | "close_to_tray";

export function SettingsPage({ onAddGame, onRescan, scanning, notify }: Props) {
  const [saved, setSaved] = useState<Settings>();
  const [hidden, setHidden] = useState<HiddenGame[]>([]);
  const update = useUpdateStatus();
  const checking = update?.state === "checking" || update?.state === "downloading";

  useEffect(() => {
    hiddenGames().then(setHidden).catch(() => {}); // the list just stays empty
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
