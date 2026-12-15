import { convertFileSrc } from "@tauri-apps/api/core";
import { useState } from "react";
import { filterGames, playTime } from "../filter";
import type { Page } from "./Rail";
import type { Game, LibraryMeta, Profile as ProfileData } from "../api";
import { Panel } from "./Panel";
import { t } from "../i18n";

export function Profile({ profile }: { profile: ProfileData }) {
  return (
    <span className="profile">
      <span className="avatar">
        {profile.avatar ? (
          <img src={convertFileSrc(profile.avatar)} alt="" />
        ) : (
          <span className="avatar-letter" aria-hidden>{profile.name.charAt(0).toUpperCase()}</span>
        )}
      </span>
      <span>
        <span className="profile-name">{profile.name}</span>
        <span className="profile-sub">
          {profile.source === "steam" ? "· Steam" : "Windows"}
        </span>
      </span>
    </span>
  );
}

interface PlayerProps {
  profile: ProfileData;
  games: Game[];
  meta: LibraryMeta | null;
  onNavigate: (page: Page) => void;
}

export function PlayerMenu({ profile, games, meta, onNavigate }: PlayerProps) {
  const [show, setShow] = useState(false);
  const visible = filterGames(games, "all", "");
  const seconds = visible.reduce((n, game) => n + (meta?.play[game.id]?.seconds ?? 0), 0);
  const favorites = visible.filter(game => meta?.favorites.includes(game.id));
  function open(page: Page) {
    setShow(false);
    onNavigate(page);
  }
  return (
    <>
      <button className="player-toggle" title={profile.name} aria-label={t("Profile")} aria-haspopup="dialog"
        onClick={() => setShow(true)}>
        <Profile profile={profile} />
      </button>
      {show && (
        <Panel title={t("Profile")} onClose={() => setShow(false)}>
          <Profile profile={profile} />
          <dl className="panel-stats">
            <div><dt>{t("Games")}</dt><dd>{visible.length}</dd></div>
            <div><dt>{t("Favorites")}</dt><dd>{meta ? favorites.length : "—"}</dd></div>
            <div><dt>{t("Play time")}</dt><dd>{seconds ? playTime(seconds) : "—"}</dd></div>
          </dl>
          <div className="panel-actions">
            <button className="btn-primary" onClick={() => open("friends")}>{t("Social")}</button>
            <button className="btn" onClick={() => open("settings")}>{t("Settings")}</button>
          </div>
        </Panel>
      )}
    </>
  );
}
