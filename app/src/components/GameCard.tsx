import type { CSSProperties } from "react";
import type { Game } from "../api";
import { ACCENT_FALLBACK } from "../color";
import { Hero, Logo } from "./Art";
import { t } from "../i18n";

interface Props {
  game: Game;
  selected: boolean;
  onSelect: (game: Game) => void;
  favorite?: boolean;
  /** place in the grid, for the staggered entrance */
  index?: number;
}

export function GameCard({ game, selected, onSelect, favorite = false, index = 0 }: Props) {
  return (
    <button
      className={`card${selected ? " sel" : ""}`}
      style={{ "--accent": game.art.accent ?? ACCENT_FALLBACK, "--i": Math.min(index, 24) } as CSSProperties}
      onClick={() => onSelect(game)}
      aria-label={game.name}
      aria-pressed={selected}
      title={game.name}
    >
      <Hero game={game} thumb />
      {/* without a logo the name sits bottom-left below, so no second centered copy */}
      {game.art.logo && <Logo game={game} className="card-logo" />}
      <span className="card-name" aria-hidden>{game.name}</span>
      {favorite && <span className="card-fav" aria-label={t("Favorite")}>★</span>}
      {selected && <span className="card-eq" aria-hidden><i /><i /><i /></span>}
    </button>
  );
}
