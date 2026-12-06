import { useEffect, useState } from "react";
import { getSettings, setSettings, updateCheck, type Settings } from "../api";
import { statusText, useUpdateStatus } from "../update";
import { applyTheme, THEMES, toTheme, type Theme } from "../themes";
import type { Notify } from "./Toast";

interface Props {
  onAddGame: () => void;
  onRescan: () => void;
  /** A scan (including its art fill) is running. */
  scanning: boolean;
  notify: Notify;
}

type Toggle = "hide_on_launch" | "restore_on_exit" | "auto_update" | "discord_rpc";

export function SettingsPage({ onAddGame, onRescan, scanning, notify }: Props) {
  const [saved, setSaved] = useState<Settings>();
  const update = useUpdateStatus();
  const checking = update?.state === "checking" || update?.state === "downloading";

  useEffect(() => {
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
      <h1>Settings</h1>

      <section className="set-card">
        <h2 className="field-label" id="appearance">Appearance</h2>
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
        <h2 className="field-label">While playing</h2>
        {toggle("hide_on_launch", "Hide Sovereign Client when a game starts")}
        {toggle("restore_on_exit", "Reopen Sovereign Client when the game closes")}
        {toggle("discord_rpc", "Show the game on Discord")}
      </section>

      <section className="set-card">
        <h2 className="field-label">Updates</h2>
        {update && <p className="field-help">Version {update.current}</p>}
        {toggle("auto_update", "Check automatically")}
        <div className="field-row">
          <button className="btn" onClick={() => updateCheck().catch((e) => notify(String(e)))} disabled={checking}>
            Check now
          </button>
          <span className="update-result" role="status">{statusText(update)}</span>
        </div>
      </section>

      <section className="set-card">
        <h2 className="field-label">Library</h2>
        <div className="field-row">
          <button className="btn" onClick={onAddGame}>Add game (.exe)</button>
          <button className="btn" onClick={onRescan} disabled={scanning}>
            {scanning ? "Scanning…" : "Rescan"}
          </button>
        </div>
      </section>
    </section>
  );
}
