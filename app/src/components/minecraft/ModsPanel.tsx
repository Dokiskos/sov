import { useEffect, useState } from "react";
import { MC_PAGE, mcAddMod, mcListMods, mcRemoveMod, mcSearchMods, mcToggleMod, type McProfileView, type ModEntry, type ModHit } from "../../api";
import type { Notify } from "../Toast";

/** "sodium-fabric-0.6.jar" -> "sodium-fabric-0.6" (the index keeps no titles). */
/** `value` once it has stopped changing for `ms` (search boxes). */
export function useDebounced<T>(value: T, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

export const modName = (m: ModEntry) => m.file_name.replace(/\.jar(\.disabled)?$/i, "");

interface Props {
  profile: McProfileView;
  /** This profile's game is open: its mod files are in use, so changes are locked. */
  running: boolean;
  notify: Notify;
  /** the mod list changed (mod count on the profile) */
  onChange: () => void;
}

export function ModsPanel({ profile, running, notify, onChange }: Props) {
  const id = profile.id;
  const [mods, setMods] = useState<ModEntry[]>([]);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ModHit[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null); // project id being changed

  useEffect(() => {
    mcListMods(id).then(setMods).catch((e) => notify(String(e)));
  }, [id, notify]);

  const q = useDebounced(query.trim());
  useEffect(() => {
    if (!q) {
      setHits([]);
      return;
    }
    let stale = false;
    mcSearchMods(id, q, 0)
      .then((r) => {
        if (stale) return;
        setHits(r);
        setMore(r.length === MC_PAGE);
      })
      .catch((e) => !stale && notify(String(e)));
    return () => {
      stale = true;
    };
  }, [id, q, notify]);

  async function loadMore() {
    try {
      const r = await mcSearchMods(id, q, hits.length);
      setHits((h) => [...h, ...r]);
      setMore(r.length === MC_PAGE);
    } catch (e) {
      notify(String(e));
    }
  }

  async function change(projectId: string, run: () => Promise<ModEntry[]>) {
    setBusy(projectId);
    try {
      setMods(await run());
      onChange();
    } catch (e) {
      notify(String(e));
    } finally {
      setBusy(null);
    }
  }

  const installed = new Set(mods.map((m) => m.project_id));
  const locked = running || busy !== null;

  return (
    <div className="mc-panel-body">
      {running && <p className="field-help">Close the game to change mods.</p>}
      <h3 className="mc-panel-sub">Installed mods · {mods.length}</h3>
      {mods.length === 0 && <p className="field-help">No mods.</p>}
      <ul className="mc-mods">
        {mods.map((m) => {
          const name = modName(m);
          return (
            <li key={m.project_id} className={m.enabled ? "" : "off"}>
              <span className="mc-mod-name" title={m.file_name}>{name}</span>
              {m.bundled ? (
                <span className="mc-badge">Sovereign Client</span>
              ) : (
                <button
                  className="mc-x"
                  aria-label={`Remove ${name}`}
                  title="Remove"
                  disabled={locked}
                  onClick={() => change(m.project_id, () => mcRemoveMod(id, m.project_id))}
                >
                  ×
                </button>
              )}
              <input
                type="checkbox"
                role="switch"
                className="switch"
                aria-label={name}
                checked={m.enabled}
                disabled={locked}
                onChange={(e) => change(m.project_id, () => mcToggleMod(id, m.project_id, e.target.checked))}
              />
            </li>
          );
        })}
      </ul>

      <h3 className="mc-panel-sub">Add mods</h3>
      <input
        type="search"
        className="search mc-search"
        aria-label="Add mods"
        placeholder="Search Modrinth"
        spellCheck={false}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className="mc-hits">
        {hits.map((h) => (
          <li key={h.project_id}>
            <span className="mc-hit-text">
              <b>{h.title}</b>
              <small>{h.description}</small>
            </span>
            <button
              className="btn"
              disabled={installed.has(h.project_id) || locked}
              onClick={() => change(h.project_id, () => mcAddMod(id, h.project_id))}
            >
              {installed.has(h.project_id) ? "Installed" : busy === h.project_id ? "Adding…" : "Add"}
            </button>
          </li>
        ))}
      </ul>
      {more && <button className="btn mc-more-btn" onClick={loadMore}>Load more</button>}
    </div>
  );
}
