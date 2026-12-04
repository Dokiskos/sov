import type { Game } from "../api";
import { filterGames, type SourceFilter } from "../filter";
import { GameCard } from "./GameCard";

interface Props {
  games: Game[];
  /** games after the tab filter and search, computed by the owner so selection can follow it */
  shown: Game[];
  filter: SourceFilter;
  onFilter: (f: SourceFilter) => void;
  scanning: boolean;
  selectedId: string | undefined;
  onSelect: (game: Game) => void;
  onAddGame: () => void;
}

const TABS: { value: SourceFilter; label: string }[] = [
  { value: "all", label: "Tümü" },
  { value: "steam", label: "Steam" },
  { value: "epic", label: "Epic" },
  { value: "other", label: "Diğer" },
];

export function LibraryGrid({ games, shown, filter, onFilter, scanning, selectedId, onSelect, onAddGame }: Props) {
  return (
    <section className="shelf">
      <div className="shelf-head">
        <h2>Kütüphane</h2>
        <div className="tabs" role="radiogroup" aria-label="Kaynak">
          {TABS.map((t) => (
            <button
              key={t.value}
              role="radio"
              aria-checked={filter === t.value}
              className={`tab${filter === t.value ? " on" : ""}`}
              onClick={() => onFilter(t.value)}
            >
              {t.label}
              <i>{filterGames(games, t.value, "").length}</i>
            </button>
          ))}
        </div>
      </div>

      {filterGames(games, "all", "").length === 0 ? (
        <div className="empty">
          {scanning ? (
            <>
              <div className="spinner" />
              <p className="empty-sub">Oyunlar taranıyor…</p>
            </>
          ) : (
            <>
              <p className="empty-title">Hiç oyun bulunamadı</p>
              <p className="empty-sub">Steam, Epic, GOG, Riot, Roblox ve diğer kurulumlar otomatik bulunur.</p>
              <button className="btn-primary" onClick={onAddGame}>Oyun ekle</button>
            </>
          )}
        </div>
      ) : shown.length === 0 ? (
        <div className="empty">
          <p className="empty-sub">Eşleşen oyun yok.</p>
        </div>
      ) : (
        <div className="grid">
          {shown.map((g) => (
            <GameCard key={g.id} game={g} selected={g.id === selectedId} onSelect={onSelect} />
          ))}
        </div>
      )}
    </section>
  );
}
