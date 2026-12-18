import { useCallback, useEffect, useMemo, useState } from "react";
import {
  confirmDialog,
  pickFile,
  pickFolder,
  savesBackup,
  savesDelete,
  savesExport,
  savesFavorite,
  savesHistory,
  savesImport,
  savesList,
  savesOpen,
  savesRestore,
  savesSettings,
  savesVerify,
  type Game,
  type SaveBackup,
  type SaveGame,
  type SaveReason,
  type SaveSettings,
} from "../api";
import type { Notify } from "./Toast";
import { t } from "../i18n";
import { Lead } from "./SettingsPage";
import { size } from "./minecraft/WorldsPanel";
import "./saves.css";

interface Props {
  /** the library, for games whose save folders SOV doesn't know yet */
  games: Game[];
  runningId: string | null;
  notify: Notify;
}

export const DEFAULTS: SaveSettings = { auto: true, folders: [], max_count: 10, max_mb: 2048 };

const REASONS: Record<SaveReason, string> = {
  manual: "Backed up by you",
  before_launch: "Before playing",
  after_exit: "After playing",
  before_restore: "Before a restore",
  imported: "Imported",
};

/** A backend error in the reader's language; the one with an OS message after it is matched by its start. */
export function saveError(e: unknown) {
  const text = String(e);
  const io = "Couldn't read or write the save files: ";
  return text.startsWith(io) ? t("Couldn't read or write the save files: {error}", { error: text.slice(io.length) }) : t(text);
}

const when = (unix: number) => new Date(unix * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** What the page shows for a library game that has no save folders or backups yet. */
export function blank(g: Game): SaveGame {
  return { id: g.id, name: g.name, in_library: true, known: false, roots: [], settings: DEFAULTS, configured: false, steam_cloud: false, count: 0, bytes: 0, last: null, running: false };
}

/** The confirmation shown before a restore; Steam Cloud can undo a restore, so it says so first. */
export function restoreText(game: SaveGame, b: SaveBackup) {
  const lines = [t("Restore {name}'s saves from {date}?", { name: game.name, date: when(b.created) }), t("SOV backs up the current saves first, so you can go back.")];
  if (game.steam_cloud)
    lines.push(t("Steam Cloud keeps its own copy of these saves. Turn Steam Cloud off for this game in Steam before you restore, or Steam may put its copy back."));
  return lines.join("\n\n");
}

/** Save backups for every game SOV can find saves for: settings, history, restore, import and export. */
export function SavesPage({ games, runningId, notify }: Props) {
  const [list, setList] = useState<SaveGame[] | null>(null);
  const [sel, setSel] = useState("");
  const [history, setHistory] = useState<SaveBackup[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(
    () =>
      savesList()
        .then((l) => {
          setList(l);
          setSel((cur) => cur || l[0]?.id || "");
        })
        .catch((e) => notify(String(e))),
    [notify],
  );
  useEffect(() => {
    load();
  }, [load]);

  const others = useMemo(() => games.filter((g) => !list?.some((s) => s.id === g.id)), [games, list]);
  const game = list?.find((g) => g.id === sel) ?? (others.find((g) => g.id === sel) && blank(others.find((g) => g.id === sel)!));

  const loadHistory = useCallback(
    (id: string) =>
      savesHistory(id)
        .then(setHistory)
        .catch(() => setHistory([])),
    [],
  );
  useEffect(() => {
    if (sel) loadHistory(sel);
    else setHistory([]);
  }, [sel, loadHistory]);

  /** Runs one step with the page's buttons held, then reads the list and history again. */
  async function run(key: string, f: () => Promise<unknown>) {
    setBusy(key);
    try {
      await f();
    } catch (e) {
      notify(saveError(e));
    } finally {
      setBusy(null);
      await load();
      if (sel) await loadHistory(sel);
    }
  }

  async function save(next: SaveSettings) {
    if (!game) return;
    await run("settings", async () => {
      const view = await savesSettings(game.id, next);
      setList((l) => (l ? [...l.filter((g) => g.id !== view.id), view].sort((a, b) => a.name.localeCompare(b.name)) : l));
    });
  }

  async function addFolder() {
    if (!game) return;
    const picked = await pickFolder();
    if (typeof picked !== "string" || game.settings.folders.includes(picked)) return;
    await save({ ...game.settings, folders: [...game.settings.folders, picked] });
  }

  if (!list) return <section className="settings saves" aria-busy />;

  const running = !!game && (game.running || game.id === runningId);
  const custom = !!game && game.settings.folders.length > 0;

  return (
    <section className="settings saves">
      <h1>{t("Save backups")}</h1>
      <p className="page-sub">{t("SOV backs up your saves before you play and after you close the game, and skips saves that didn't change.")}</p>

      <section className="set-card">
        <label className="toggle">
          <Lead icon="folder" title={t("Game")} sub={game?.known ? t("SOV knows where this game keeps its saves") : t("Pick the folder this game saves to")} />
          <select className="input" aria-label={t("Game")} value={sel} onChange={(e) => setSel(e.target.value)}>
            {!game && <option value="">{t("Choose a game")}</option>}
            {list.length > 0 && (
              <optgroup label={t("Saves found")}>
                {list.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </optgroup>
            )}
            {others.length > 0 && (
              <optgroup label={t("Other games in your library")}>
                {others.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        {!list.length && !others.length && <p className="field-help">{t("No games with saves found on this PC yet.")}</p>}

        {game && (
          <>
            <h2 className="field-label saves-head">{custom ? t("Your save folders") : t("Save folders found")}</h2>
            {game.roots.length ? (
              <ul className="hidden-games saves-roots">
                {game.roots.map((r) => (
                  <li key={r.path}>
                    <span className="saves-root">
                      <b>{r.label}</b>
                      <span className="saves-path">{r.path}</span>
                    </span>
                    <span className="saves-actions">
                      <button className="btn" aria-label={t("Open {name}", { name: r.label })} onClick={() => run("open", () => savesOpen(game.id, r.label))}>
                        {t("Open")}
                      </button>
                      {custom && (
                        <button
                          className="btn"
                          aria-label={t("Remove {name}", { name: r.path })}
                          disabled={!!busy}
                          onClick={() => save({ ...game.settings, folders: game.settings.folders.filter((f) => f !== r.path) })}
                        >
                          {t("Remove")}
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="field-help">{custom ? t("The folders you picked aren't there right now.") : t("SOV couldn't find this game's saves. Pick the folder it saves to.")}</p>
            )}
            <div className="field-row">
              <button className="btn" disabled={!!busy || game.settings.folders.length >= 8} onClick={addFolder}>
                {t("Add a save folder")}
              </button>
              {custom && game.known && (
                <button className="btn" disabled={!!busy} onClick={() => save({ ...game.settings, folders: [] })}>
                  {t("Use the folders SOV found")}
                </button>
              )}
            </div>
            {game.steam_cloud && (
              <p className="saves-warn" role="note">
                {t("Steam Cloud also keeps these saves. If you restore a backup, turn Steam Cloud off for this game first, or Steam may replace the restored saves with its own copy.")}
              </p>
            )}
          </>
        )}
      </section>

      {game && (
        <section className="set-card">
          <label className="toggle">
            <Lead icon="refresh" title={t("Back up when I play")} on={game.settings.auto} sub={t("Before the game opens and after it closes")} />
            <input
              type="checkbox"
              role="switch"
              className="switch"
              disabled={!!busy}
              checked={game.settings.auto}
              onChange={(e) => save({ ...game.settings, auto: e.target.checked })}
            />
          </label>
          <Limit
            label={t("Backups to keep")}
            sub={t("Older ones are removed first; starred backups are kept")}
            value={game.settings.max_count}
            min={1}
            max={200}
            onSave={(n) => save({ ...game.settings, max_count: n })}
          />
          <Limit
            label={t("Space for backups (MB)")}
            sub={t("The newest backup is always kept, even when it's bigger")}
            value={game.settings.max_mb}
            min={50}
            max={200000}
            onSave={(n) => save({ ...game.settings, max_mb: n })}
          />
        </section>
      )}

      {game && (
        <section className="set-card">
          <h2 className="field-label">{t("Backups")}</h2>
          <p className="field-help">
            {history.length ? t("{count} backups · {size}", { count: history.length, size: size(history.reduce((a, b) => a + b.bytes, 0)) }) : t("No backups yet.")}
          </p>
          <div className="field-row">
            <button
              className="btn-primary"
              disabled={!!busy || !game.roots.length}
              onClick={() =>
                run("backup", async () => {
                  const r = await savesBackup(game.id);
                  notify(r.made ? t("Saves backed up") : t("Nothing changed since the last backup"), "info");
                })
              }
            >
              {busy === "backup" ? t("Backing up…") : t("Back up now")}
            </button>
            <button
              className="btn"
              disabled={!!busy || !game.roots.length}
              onClick={async () => {
                const path = await pickFile("SOV backup", ["zip"]);
                if (typeof path === "string")
                  await run("import", async () => {
                    await savesImport(game.id, path);
                    notify(t("Backup imported"), "info");
                  });
              }}
            >
              {t("Import a backup")}
            </button>
            {history.length > 0 && (
              <button className="btn" onClick={() => run("open", () => savesOpen(game.id))}>
                {t("Open backups folder")}
              </button>
            )}
          </div>
          {running && <p className="saves-warn">{t("Close the game before restoring its saves")}</p>}
          <ul className="hidden-games saves-list">
            {history.map((b) => (
              <li key={b.file} className={b.readable ? undefined : "saves-bad"}>
                <span className="saves-root">
                  <b>{when(b.created)}</b>
                  <span className="saves-path">
                    {b.readable && b.reason
                      ? `${t(REASONS[b.reason])} · ${size(b.bytes)} · ${t("{count} files", { count: b.files })}`
                      : t("Damaged, can't be restored")}
                  </span>
                </span>
                <span className="saves-actions">
                  <button
                    className={b.favorite ? "btn saves-star on" : "btn saves-star"}
                    aria-pressed={b.favorite}
                    aria-label={b.favorite ? t("Unstar this backup") : t("Star this backup")}
                    title={t("Starred backups are never removed automatically")}
                    disabled={!!busy}
                    onClick={() => run("star", () => savesFavorite(game.id, b.file, !b.favorite))}
                  >
                    ★
                  </button>
                  <button
                    className="btn"
                    disabled={!!busy || running || !b.readable || !game.roots.length}
                    onClick={async () => {
                      if (!(await confirmDialog(restoreText(game, b)))) return;
                      await run("restore", async () => {
                        await savesRestore(game.id, b.file);
                        notify(t("Saves restored"), "info");
                      });
                    }}
                  >
                    {t("Restore")}
                  </button>
                  <button
                    className="btn"
                    disabled={!!busy}
                    onClick={() =>
                      run("verify", async () => {
                        await savesVerify(game.id, b.file);
                        notify(t("This backup is fine"), "info");
                      })
                    }
                  >
                    {t("Check")}
                  </button>
                  <button
                    className="btn"
                    disabled={!!busy || !b.readable}
                    onClick={async () => {
                      const folder = await pickFolder();
                      if (typeof folder === "string")
                        await run("export", async () => {
                          const path = await savesExport(game.id, b.file, folder);
                          notify(t("Saved to {path}", { path }), "info");
                        });
                    }}
                  >
                    {t("Export")}
                  </button>
                  <button
                    className="btn"
                    disabled={!!busy || b.favorite}
                    title={b.favorite ? t("Remove the star before deleting this backup") : undefined}
                    onClick={async () => {
                      if (await confirmDialog(t("Delete this backup? This can't be undone."))) await run("delete", () => savesDelete(game.id, b.file));
                    }}
                  >
                    {t("Delete")}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

/** A number setting saved when it changes and the field is left; out-of-range values are clamped. */
function Limit({ label, sub, value, min, max, onSave }: { label: string; sub: string; value: number; min: number; max: number; onSave: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  function commit() {
    const n = Math.round(Number(text));
    if (!Number.isFinite(n) || text.trim() === "") return setText(String(value));
    const v = Math.min(max, Math.max(min, n));
    setText(String(v));
    if (v !== value) onSave(v);
  }
  return (
    <label className="toggle">
      <Lead icon="tray" title={label} sub={sub} />
      <input
        className="input saves-num"
        type="number"
        inputMode="numeric"
        aria-label={label}
        min={min}
        max={max}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
    </label>
  );
}
