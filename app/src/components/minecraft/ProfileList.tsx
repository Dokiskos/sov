import { useState, type CSSProperties, type ReactNode } from "react";
import { LOADER_LABEL, type McProfileView } from "../../api";
import { McIcon } from "./Catalog";
import { lastPlayed, ProfileArt } from "./ProfileStage";
import { t } from "../../i18n";

interface Props {
  profiles: McProfileView[];
  selectedId?: string;
  /** install percent by profile id (from "mc-progress") */
  progress: Record<string, number>;
  onSelect: (id: string) => void;
  onNew: () => void;
  onPacks?: () => void;
  onJoin?: () => void;
  onManage?: (id: string) => void;
  onPlay?: (profile: McProfileView) => Promise<void>;
  running?: string | null;
  /** a launch is being prepared; Play stays blocked */
  starting?: boolean;
  /** the account switcher */
  account?: ReactNode;
  onRetry: (id: string) => void;
}

/** All profiles as cards: SOV ones, then the user's own. A card opens its profile. */
export function ProfileList({ profiles, progress, onSelect, onNew, onPacks, onJoin, onRetry, onManage, onPlay, running, starting, account }: Props) {
  const [launching, setLaunching] = useState(false);
  const groups: [string, McProfileView[]][] = [
    ["SOV", profiles.filter((p) => p.kind === "doki_client")],
    ["My profiles", profiles.filter((p) => p.kind !== "doki_client")],
  ];
  return (
    <div className="mc-grid-page">
      <div className="mc-grid-head">
        <h1>Minecraft</h1>
        {account}
        <button className="btn" onClick={onJoin}><McIcon name="server" />{t("Join server")}</button>
        <button className="btn" onClick={onPacks}><McIcon name="modpack" />{t("Browse modpacks")}</button>
        <button className="btn-primary" onClick={onNew}>{t("+ New profile")}</button>
      </div>
      {!profiles.length && <div className="mc-first">
        <McIcon name="resourcepack" /><h2>{t("Your first profile")}</h2>
        <p>{t("Start with SOV, build your own profile or install a modpack.")}</p>
        <button className="btn-primary" onClick={onNew}>{t("New profile")}</button>
      </div>}
      {groups.map(
        ([title, list]) =>
          list.length > 0 && (
            <section key={title} role="group" aria-label={t(title)}>
              <h2 className="mc-lh">{t(title)} · {list.length}</h2>
              <div className={`mc-grid${title === "SOV" && list.length === 1 ? " featured" : ""}`}>
                {list.map((p, i) => (
                  <div key={p.id} className="mc-gcard" style={{ "--i": Math.min(i, 20) } as CSSProperties}>
                    <button className="mc-gcard-main" onClick={() => onSelect(p.id)}>
                      <ProfileArt profile={p} className="mc-gcard-art" />
                      <span className="mc-card-mc">{p.mc_version}</span>
                      <span className="mc-gcard-text">
                        <span className="mc-li-name">{p.name}</span>
                        {p.kind === "rust" ? (
                          <small className="mc-sub mc-sub-rust">Rust engine · {p.mc_version}</small>
                        ) : (
                          <small className="mc-sub">{`${LOADER_LABEL[p.loader]} · ${p.mod_count === 1 ? t("1 mod") : t("{n} mods", { n: p.mod_count })}`}</small>
                        )}
                        {p.kind !== "rust" && (
                          <small className="mc-sub mc-when">{p.last_played ? lastPlayed(p.last_played) : t("Not played yet")}</small>
                        )}
                      </span>
                    </button>
                    {onManage && !p.installing && (
                      <div className="mc-quick">
                        <button title={t("Manage content")} onClick={() => onManage(p.id)}><McIcon name="mod" /></button>
                        {onPlay && <button title={t("Play {name}", { name: p.name })} disabled={!!running || launching || starting || !p.launcher_version_id}
                          onClick={async () => { setLaunching(true); try { await onPlay(p); } finally { setLaunching(false); } }}>
                          <McIcon name="play" />
                        </button>}
                      </div>
                    )}
                    {p.installing && (
                      <div className="mc-bar" role="progressbar" aria-label={t("Installing {name}", { name: p.name })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress[p.id] ?? 0}>
                        <i style={{ width: `${progress[p.id] ?? 0}%` }} />
                      </div>
                    )}
                    {!p.installing && p.error && (
                      <button className="mc-retry" title={p.error} onClick={() => onRetry(p.id)}>{t("Retry")}</button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          ),
      )}
    </div>
  );
}
