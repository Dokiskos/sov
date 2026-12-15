import { useState } from "react";
import type { Game } from "../api";
import { filterGames, type SortOrder, type SourceFilter } from "../filter";
import { GameCard } from "./GameCard";
import { t } from "../i18n";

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
  sort: SortOrder;
  onSort: (s: SortOrder) => void;
  favorites: string[];
  /** shown in December and January: opens SOV Wrapped */
  onWrapped?: () => void;
}

const TABS: { value: SourceFilter; label: string }[] = [
  { value: "all", label: t("All") },
  { value: "steam", label: "Steam" },
  { value: "epic", label: "Epic" },
  { value: "other", label: t("Other") },
];

type View = "grid" | "list";
const VIEW_KEY = "sov-library-view";

function loadView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

export function LibraryGrid({ games, shown, filter, onFilter, scanning, selectedId, onSelect, onAddGame, sort, onSort, favorites, onWrapped }: Props) {
  const [view, setView] = useState<View>(loadView);
  const pick = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* private mode: the choice just lasts this session */
    }
  };
  const VIEWS: { value: View; label: string; d: string }[] = [
    { value: "grid", label: t("Grid view"), d: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" },
    { value: "list", label: t("List view"), d: "M3 5h18v3H3zM3 10.5h18v3H3zM3 16h18v3H3z" },
  ];

  return (
    <section className={`shelf${view === "list" ? " is-list" : ""}`}>
      <div className="shelf-head">
        <h2>
          {t("My games")}
          <span className="shelf-count" aria-label={t("{n} games", { n: shown.length })}>{shown.length}</span>
        </h2>
        {onWrapped && [11, 0].includes(new Date().getMonth()) && (
          <button className="wrapped-btn" onClick={onWrapped}>
            ✨ {t("Your {year} Wrapped", { year: new Date().getMonth() === 0 ? new Date().getFullYear() - 1 : new Date().getFullYear() })}
          </button>
        )}
        <div className="shelf-tools">
          <div className="tabs" role="radiogroup" aria-label={t("Source")}>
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
          <select className="input sort" aria-label={t("Sort")} value={sort} onChange={(e) => onSort(e.target.value as SortOrder)}>
            <option value="name">A–Z</option>
            <option value="recent">{t("Recently played")}</option>
            <option value="most">{t("Most played")}</option>
          </select>
          <div className="view-toggle" role="radiogroup" aria-label={t("View")}>
            {VIEWS.map((v) => (
              <button key={v.value} role="radio" aria-checked={view === v.value} aria-label={v.label} title={v.label} onClick={() => pick(v.value)}>
                <svg viewBox="0 0 24 24" aria-hidden><path d={v.d} /></svg>
              </button>
            ))}
          </div>
        </div>
      </div>

      {filterGames(games, "all", "").length === 0 ? (
        <div className="empty">
          {scanning ? (
            <>
              <div className="spinner" />
              <p className="empty-sub">{t("Scanning for games…")}</p>
            </>
          ) : (
            <>
              <p className="empty-title">{t("No games found")}</p>
              <button className="btn-primary" onClick={onAddGame}>{t("Add game")}</button>
            </>
          )}
        </div>
      ) : shown.length === 0 ? (
        <div className="empty">
          <p className="empty-sub">{t("No matching games.")}</p>
        </div>
      ) : (
        <div className="grid">
          {shown.map((g, i) => (
            <GameCard key={g.id} game={g} selected={g.id === selectedId} onSelect={onSelect} favorite={favorites.includes(g.id)} index={i} />
          ))}
        </div>
      )}
    </section>
  );
}
