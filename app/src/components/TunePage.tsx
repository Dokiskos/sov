import { useEffect, useState } from "react";
import { tuneGet, tuneSetFreezeList, tuneSetProfile, type Game, type Priority, type TuneProfile, type TuneView } from "../api";
import type { Notify } from "./Toast";
import { t } from "../i18n";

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
      <h1>{t("FPS Profiles")}</h1>

      <section className="set-card">
        <label className="toggle">
          <span>{t("Game")}</span>
          <select className="input" aria-label={t("Game")} value={gameId} onChange={(e) => setId(e.target.value)}>
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        {flag("power_plan", t("High performance power plan"))}
        <label className="toggle">
          <span>{t("CPU priority")}</span>
          <select
            className="input"
            aria-label={t("CPU priority")}
            disabled={!view || !gameId}
            value={p.priority}
            onChange={(e) => save({ ...p, priority: e.target.value as Priority })}
          >
            <option value="normal">{t("Normal")}</option>
            <option value="above_normal">{t("Above normal")}</option>
            <option value="high">{t("High")}</option>
          </select>
        </label>
        {flag("fso_off", t("Disable fullscreen optimizations"))}
        {p.fso_off && !p.last_exe && <p className="field-help">{t("Takes effect from the second launch.")}</p>}
        {flag("ram_saver", t("RAM saver: freeze the apps below while playing"))}
      </section>

      <section className="set-card">
        <h2 className="field-label">{t("Apps to freeze")}</h2>
        <form
          className="field-row"
          onSubmit={async (e) => {
            e.preventDefault();
            const name = app.trim();
            if (name && view && (await saveList([...view.freeze_list, name]))) setApp("");
          }}
        >
          <input className="input" aria-label={t("App to freeze")} placeholder="Discord.exe" value={app} onChange={(e) => setApp(e.target.value)} />
          <button className="btn" type="submit" disabled={!app.trim()}>
            {t("Add")}
          </button>
        </form>
        <ul className="hidden-games">
          {view?.freeze_list.map((n) => (
            <li key={n}>
              <span>{n}</span>
              <button className="btn" onClick={() => saveList(view.freeze_list.filter((x) => x !== n))}>
                {t("Remove")}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}
