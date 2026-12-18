import { useCallback, useEffect, useState } from "react";
import { confirmDialog, mcOpenFolder, mcWorldBackup, mcWorldRestore, mcWorlds, type McProfileView, type World, type WorldBackup } from "../../api";
import { lastPlayed } from "./ProfileStage";
import type { Notify } from "../Toast";
import { McIcon } from "./Catalog";
import { t } from "../../i18n";

interface Props {
  profile: McProfileView;
  running: boolean;
  notify: Notify;
}

export function size(bytes: number) {
  const mb = bytes / 1024 / 1024;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.max(0.1, mb).toFixed(1)} MB`;
}

const when = (unix: number) => new Date(unix * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Per-profile opt-in for the backup made before each launch (off unless the user turned it on). */
const autoKey = (id: string) => `mc-auto-backup:${id}`;
export const autoBackupOn = (id: string) => localStorage.getItem(autoKey(id)) === "1";

/** The profile's worlds with one-click backups and restores (the replaced world is never deleted). */
export function WorldsPanel({ profile: p, running, notify }: Props) {
  const [worlds, setWorlds] = useState<World[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [auto, setAuto] = useState(() => autoBackupOn(p.id));
  function toggleAuto(on: boolean) {
    if (on) localStorage.setItem(autoKey(p.id), "1");
    else localStorage.removeItem(autoKey(p.id));
    setAuto(on);
  }

  const load = useCallback(() => mcWorlds(p.id).then(setWorlds).catch((e) => notify(String(e))), [p.id, notify]);
  useEffect(() => {
    load();
  }, [load]);

  async function run(key: string, f: () => Promise<void>, done: string) {
    setBusy(key);
    try {
      await f();
      notify(t(done), "info");
      await load();
    } catch (e) {
      notify(String(e));
    } finally {
      setBusy(null);
    }
  }

  async function restore(w: World, b: WorldBackup) {
    if (!(await confirmDialog(t("Restore {world} to {when}? The current world is backed up first.", { world: w.folder, when: when(b.time) })))) return;
    run(b.file, () => mcWorldRestore(p.id, w.folder, b.file, b.auto), "World restored");
  }

  if (!worlds) return <div className="mc-panel-body" />;
  const folder = <button className="btn mc-world-folder" onClick={() => mcOpenFolder(p.id, "world").catch((e) => notify(String(e)))}><McIcon name="folder" />{t("Open folder")}</button>;
  if (!worlds.length) {
    return (
      <div className="mc-panel-body mc-world-empty">
        <McIcon name="world" />
        <h3>{t("No worlds yet")}</h3>
        <p>{t("Create a single-player world in this profile to manage its backups here.")}</p>
        {folder}
      </div>
    );
  }

  return (
    <div className="mc-panel-body mc-worlds">
      {folder}
      <label className="mc-world-auto">
        <input type="checkbox" checked={auto} onChange={(e) => toggleAuto(e.target.checked)} aria-describedby="mc-auto-hint" />
        <span>
          <b>{t("Back up changed worlds before launching")}</b>
          <small id="mc-auto-hint">{t("Before each launch, worlds changed since their last backup are saved automatically (the 3 newest per world are kept). Your own backups are never deleted. If a backup fails, the game does not start.")}</small>
        </span>
      </label>
      <div className="mc-world-gallery">
      {worlds.map((w) => (
        <section key={w.folder} className="mc-world">
          <header>
            {w.icon ? <img className="mc-world-icon" src={w.icon} alt="" /> : <span className="mc-world-icon mc-world-icon-fallback" aria-hidden="true"><McIcon name="world" /></span>}
            <b title={w.folder}>{w.folder}</b>
            <small>
              {w.last_played ? lastPlayed(w.last_played) + " · " : ""}{size(w.size)}
            </small>
            <button className="btn" disabled={!!busy || running} onClick={() => run(w.folder, () => mcWorldBackup(p.id, w.folder), "Backup made")}>
              {busy === w.folder ? t("Backing up…") : t("Back up")}
            </button>
          </header>
          {w.backups.length > 0 && (
            <ul>
              {w.backups.map((b) => (
                <li key={`${b.auto}-${b.file}`}>
                  <span>{when(b.time)}{b.auto && <em className="mc-world-autotag">{t("Auto")}</em>}</span>
                  <small>{size(b.size)}</small>
                  <button className="btn" disabled={!!busy || running} onClick={() => restore(w, b)}>
                    {busy === b.file ? t("Restoring…") : t("Restore")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
      </div>
    </div>
  );
}
