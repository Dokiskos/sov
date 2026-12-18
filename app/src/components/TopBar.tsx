import { getCurrentWindow } from "@tauri-apps/api/window";
import type { ReactNode } from "react";
import type { Game, LibraryMeta, Profile as ProfileData } from "../api";
import { Downloads } from "./Downloads";
import { MicIndicator } from "./MicIndicator";
import { NowPlaying } from "./NowPlaying";
import { PlayerMenu } from "./Profile";
import "./palette.css";
import type { Page } from "./Rail";
import { t } from "../i18n";

const win = () => getCurrentWindow();

interface Props {
  query: string;
  /** Absent on pages without a game list: the search box is hidden. */
  onQuery?: (q: string) => void;
  profile?: ProfileData;
  games: Game[];
  meta: LibraryMeta | null;
  children: ReactNode;
  onNavigate: (page: Page) => void;
  /** Opens the Ctrl+K palette; the compact button shows when given. */
  onPalette?: () => void;
}

export function Wordmark() {
  return (
      <svg className="wordmark" viewBox="0 0 610 212" role="img" aria-label="SOV by Sovereign">
        <path stroke="currentColor" fill="none" strokeWidth="52" d="M187 34H62A36 36 0 0 0 62 106H126A36 36 0 0 1 126 178H0" />
        <path stroke="currentColor" fill="none" strokeWidth="56" d="M356.616 56.914A78 78 0 1 1 345.086 45.384" />
        <path fill="currentColor" d="M395 8H459L502.5 115L546 8H610L530.5 204H474.5Z" />
      </svg>
  );
}

export function TopBar({ query, onQuery, profile, games, meta, children, onNavigate, onPalette }: Props) {
  return (
    <header className="top" data-tauri-drag-region>
      <Wordmark />
      {children}
      <NowPlaying />
      <MicIndicator />
      <Downloads />
      {onPalette && (
        <button className="search-key" type="button" aria-label={t("Search games and pages")} aria-keyshortcuts="Control+K" title={`${t("Search games and pages")} (Ctrl+K)`} onClick={onPalette}>
          <svg viewBox="0 0 24 24" aria-hidden><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></svg>
          <kbd aria-hidden>Ctrl K</kbd>
        </button>
      )}
      {onQuery && (
        <input
          className="search"
          onKeyDown={(event) => { if (event.key === "Escape") onQuery(""); }}
          type="search"
          placeholder={t("Search games")}
          aria-label={t("Search games")}
          spellCheck={false}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
        />
      )}
      {profile && <PlayerMenu profile={profile} games={games} meta={meta} onNavigate={onNavigate} />}
      <div className="win">
        <button className="win-btn" aria-label={t("Minimize")} title={t("Minimize")} onClick={() => win().minimize()}>
          <svg viewBox="0 0 10 10"><path d="M1 5h8" /></svg>
        </button>
        <button className="win-btn" aria-label={t("Maximize")} title={t("Maximize")} onClick={() => win().toggleMaximize()}>
          <svg viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" rx="1" /></svg>
        </button>
        <button className="win-btn win-close" aria-label={t("Close")} title={t("Close")} onClick={() => win().close()}>
          <svg viewBox="0 0 10 10"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" /></svg>
        </button>
      </div>
    </header>
  );
}
