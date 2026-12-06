import { useEffect, useState } from "react";
import { tuneGet, tuneSetFreezeList, tuneSetProfile, type Game, type Priority, type TuneProfile, type TuneView } from "../api";
import type { Notify } from "./Toast";

const OFF: TuneProfile = { power_plan: false, priority: "normal", fso_off: false, ram_saver: false, last_exe: null };

type Flag = "power_plan" | "fso_off" | "ram_saver";

interface Props {
  /** library games (Minecraft has its own page) */
  games: Game[];
  notify: Notify;
}

/** Per-game FPS profile, applied around each launch and undone when the game closes. */
export function TunePage({ games, notify }: Props) {
  const [view, setView] = useState<TuneView>();
  const [id, setId] = useState("");
  const [app, setApp] = useState("");

  useEffect(() => {
    tuneGet().then(setView).catch((e) => notify(String(e)));
  }, [notify]);

  const gameId = id || games[0]?.id || "";
  const p = view?.profiles[gameId] ?? OFF;

  async function save(next: TuneProfile) {
    try {
      setView(await tuneSetProfile(gameId, next));
    } catch (e) {
      notify(String(e));
    }
  }

  async function saveList(list: string[]) {
    try {
      setView(await tuneSetFreezeList(list));
      return true;
    } catch (e) {
      notify(String(e));
      return false;
    }
  }

  const flag = (field: Flag, label: string) => (
    <label className="toggle">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        disabled={!view || !gameId}
        checked={p[field]}
        onChange={(e) => save({ ...p, [field]: e.target.checked })}
      />
    </label>
  );

  return (
    <section className="settings">
      <h1>FPS Profiles</h1>

      <section className="set-card">
        <label className="toggle">
          <span>Game</span>
          <select className="input" aria-label="Game" value={gameId} onChange={(e) => setId(e.target.value)}>
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        {flag("power_plan", "High performance power plan")}
        <label className="toggle">
          <span>CPU priority</span>
          <select
            className="input"
            aria-label="CPU priority"
            disabled={!view || !gameId}
            value={p.priority}
            onChange={(e) => save({ ...p, priority: e.target.value as Priority })}
          >
            <option value="normal">Normal</option>
            <option value="above_normal">Above normal</option>
            <option value="high">High</option>
          </select>
        </label>
        {flag("fso_off", "Disable fullscreen optimizations")}
        {p.fso_off && !p.last_exe && <p className="field-help">Takes effect from the second launch.</p>}
        {flag("ram_saver", "RAM saver: freeze the apps below while playing")}
      </section>

      <section className="set-card">
        <h2 className="field-label">Apps to freeze</h2>
        <form
          className="field-row"
          onSubmit={async (e) => {
            e.preventDefault();
            const name = app.trim();
            if (name && view && (await saveList([...view.freeze_list, name]))) setApp("");
          }}
        >
          <input className="input" aria-label="App to freeze" placeholder="Discord.exe" value={app} onChange={(e) => setApp(e.target.value)} />
          <button className="btn" type="submit" disabled={!app.trim()}>
            Add
          </button>
        </form>
        <ul className="hidden-games">
          {view?.freeze_list.map((n) => (
            <li key={n}>
              <span>{n}</span>
              <button className="btn" onClick={() => saveList(view.freeze_list.filter((x) => x !== n))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}
