import type { CSSProperties } from "react";
import type { Game } from "../api";
import { ACCENT_FALLBACK } from "../color";
import { Hero, Logo } from "./Art";

interface Props {
  game: Game;
  selected: boolean;
  onSelect: (game: Game) => void;
  favorite?: boolean;
}

export function GameCard({ game, selected, onSelect, favorite = false }: Props) {
  return (
    <button
      className={`card${selected ? " sel" : ""}`}
      style={{ "--accent": game.art.accent ?? ACCENT_FALLBACK } as CSSProperties}
      onClick={() => onSelect(game)}
      aria-pressed={selected}
      title={game.name}
    >
      <Hero game={game} thumb />
      <Logo game={game} className="card-logo" />
      {favorite && <span className="card-fav" aria-label="Favorite">★</span>}
    </button>
  );
}
