import { useState } from "react";
import type { Game } from "../api";
import type { Notify } from "./Toast";
import { t } from "../i18n";
import { Lead } from "./SettingsPage";
import { FramePanel } from "./FramePanel";

interface Props {
  games: Game[];
  notify: Notify;
}

/** The smoothness engine (frame generation and upscaling) on its own page, for all games or one. */
export function SmoothPage({ games, notify }: Props) {
  const [gameId, setId] = useState("*");
  return (
    <section className="settings">
      <h1>{t("Smoothness")}</h1>
      <p className="page-sub">{t("Off until you turn it on, for every game or just one.")}</p>
      <section className="set-card">
        <label className="toggle">
          <Lead icon="smooth" title={t("Game")} sub={gameId === "*" ? t("For every game; a game's own setting wins") : t("Only this game; it wins over All games")} />
          <select className="input" aria-label={t("Game")} value={gameId} onChange={(e) => setId(e.target.value)}>
            <option value="*">{t("All games")}</option>
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
      </section>
      <FramePanel gameId={gameId} games={games} notify={notify} />
    </section>
  );
}
