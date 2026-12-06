import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Profile as ProfileData } from "../api";
import { Profile } from "./Profile";

const win = () => getCurrentWindow();

interface Props {
  query: string;
  /** Absent on pages without a game list: the search box is hidden. */
  onQuery?: (q: string) => void;
  profile?: ProfileData;
}

export function TopBar({ query, onQuery, profile }: Props) {
  return (
    <header className="top" data-tauri-drag-region>
      <span className="wordmark">
        <b>SOVEREIGN</b> CLIENT
      </span>
      {profile && <Profile profile={profile} />}
      {onQuery && (
        <input
          className="search"
          type="search"
          placeholder="Search games"
          aria-label="Search games"
          spellCheck={false}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
        />
      )}
      <div className="win">
        <button className="win-btn" aria-label="Minimize" title="Minimize" onClick={() => win().minimize()}>
          <svg viewBox="0 0 10 10"><path d="M1 5h8" /></svg>
        </button>
        <button className="win-btn" aria-label="Maximize" title="Maximize" onClick={() => win().toggleMaximize()}>
          <svg viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" rx="1" /></svg>
        </button>
        <button className="win-btn win-close" aria-label="Close" title="Close" onClick={() => win().close()}>
          <svg viewBox="0 0 10 10"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" /></svg>
        </button>
      </div>
    </header>
  );
}
