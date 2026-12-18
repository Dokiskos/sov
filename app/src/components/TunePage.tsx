import { useEffect, useState } from "react";
import { pingTest, tuneGet, tuneSetFreezeList, tuneSetProfile, type Game, type PingResult, type TuneProfile, type TuneView } from "../api";
import type { Notify } from "./Toast";
import { t } from "../i18n";
import { Lead, type IconName } from "./SettingsPage";
import { FramePanel } from "./FramePanel";

const OFF: TuneProfile = {
  power_plan: false,
  priority: "normal",
  fso_off: false,
  ram_saver: false,
  gpu_high: false,
  windowed_opt: false,
  max_refresh: false,
  game_dvr_off: false,
  mouse_accel_off: false,
  wifi_power_off: false,
  last_exe: null,
};

type Flag = Exclude<keyof TuneProfile, "priority" | "last_exe">;

/** One switch per goal; each turns several system settings on or off together. */
export const GROUPS: { id: string; label: string; sub: string; icon: IconName; flags: Flag[]; highPriority?: boolean }[] = [
  { id: "fps", label: "More FPS", sub: "Best power plan, the fast GPU, high priority", icon: "bolt", flags: ["power_plan", "gpu_high", "fso_off"], highPriority: true },
  { id: "smooth", label: "Smoother gameplay", sub: "Top refresh rate, no Game DVR, raw mouse", icon: "smooth", flags: ["max_refresh", "windowed_opt", "game_dvr_off", "mouse_accel_off"] },
  { id: "ping", label: "Lower ping", sub: "Wi-Fi stops saving power while you play", icon: "signal", flags: ["wifi_power_off"] },
  { id: "ram", label: "RAM saver", sub: "Freezes the apps below while you play", icon: "chip", flags: ["ram_saver"] },
];

/** A group is on when all of its settings are. */
export function groupOn(p: TuneProfile, g: (typeof GROUPS)[number]) {
  return g.flags.every((f) => p[f]) && (!g.highPriority || p.priority === "high");
}

export function setGroup(p: TuneProfile, g: (typeof GROUPS)[number], on: boolean): TuneProfile {
  const next = { ...p };
  for (const f of g.flags) next[f] = on;
  if (g.highPriority) next.priority = on ? "high" : "normal";
  return next;
}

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
  const [host, setHost] = useState("");
  const [ping, setPing] = useState<PingResult | "running" | null>(null);

  useEffect(() => {
    tuneGet().then(setView).catch((e) => notify(String(e)));
  }, [notify]);

  // "*": the setting for every game that has none of its own
  const gameId = id || "*";
  const p = { ...OFF, ...view?.profiles[gameId] };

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

  async function runPing() {
    setPing("running");
    try {
      setPing(await pingTest(host));
    } catch (e) {
      setPing(null);
      notify(String(e));
    }
  }

  const stats = ping && ping !== "running" && ping.samples.length > 0 ? pingStats(ping.samples) : null;

  return (
    <section className="settings">
      <h1>{t("FPS Profiles")}</h1>

      <section className="set-card">
        <label className="toggle">
          <Lead icon="gauge" title={t("Game")} sub={gameId === "*" ? t("For every game; a game's own setting wins") : t("Only this game; it wins over All games")} />
          <select className="input" aria-label={t("Game")} value={gameId} onChange={(e) => setId(e.target.value)}>
            <option value="*">{t("All games")}</option>
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        {GROUPS.map((g) => (
          <label key={g.id} className="toggle">
            <Lead icon={g.icon} title={t(g.label)} on={groupOn(p, g)} sub={t(g.sub)} />
            <input
              type="checkbox"
              role="switch"
              className="switch"
              disabled={!view || !gameId}
              checked={groupOn(p, g)}
              onChange={(e) => save(setGroup(p, g, e.target.checked))}
            />
          </label>
        ))}
        {(p.gpu_high || p.fso_off) && !p.last_exe && <p className="field-help">{t("Takes effect from the second launch.")}</p>}
      </section>

      <FramePanel gameId={gameId} games={games} notify={notify} />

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
          <input className="input" aria-label={t("App to freeze")} placeholder="Spotify.exe" value={app} onChange={(e) => setApp(e.target.value)} />
          <button className="btn" type="submit" disabled={!app.trim()}>
            {t("Add")}
          </button>
        </form>
        <ul className="hidden-games">
          {view?.freeze_list.map((n) => (
            <li key={n}>
              <span>{n}</span>
              <button className="btn" aria-label={t("Remove {name}", { name: n })} onClick={() => saveList(view.freeze_list.filter((x) => x !== n))}>
                {t("Remove")}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="set-card">
        <h2 className="field-label">{t("Ping test")}</h2>
        <form
          className="field-row"
          onSubmit={(e) => {
            e.preventDefault();
            runPing();
          }}
        >
          <input className="input" aria-label={t("Server")} placeholder="1.1.1.1" value={host} onChange={(e) => setHost(e.target.value)} />
          <button className="btn" type="submit" disabled={ping === "running"}>
            {ping === "running" ? t("Testing…") : t("Test")}
          </button>
        </form>
        {ping && ping !== "running" && (
          <p className="ping-result" role="status">
            {stats
              ? t("{avg} ms · lowest {min} ms · jitter {jitter} ms · {lost} of 8 lost", { ...stats, lost: ping.lost })
              : t("No answer")}
          </p>
        )}
      </section>
    </section>
  );
}

/** Average, lowest and jitter (mean change between consecutive tries), rounded. */
export function pingStats(s: number[]) {
  const avg = Math.round(s.reduce((a, b) => a + b, 0) / s.length);
  const jitter = s.length > 1 ? Math.round(s.slice(1).reduce((a, v, i) => a + Math.abs(v - s[i]), 0) / (s.length - 1)) : 0;
  return { avg, min: Math.min(...s), jitter };
}
