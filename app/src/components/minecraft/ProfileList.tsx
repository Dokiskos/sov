import { useState, type CSSProperties, type ReactNode } from "react";
import { LOADER_LABEL, type McProfileView } from "../../api";
import { McIcon } from "./Catalog";
import { lastPlayed, ProfileArt } from "./ProfileStage";
import { playTime } from "../../filter";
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
  onPanel?: (id: string, section: "settings" | "worlds" | "skins") => void;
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
export function ProfileList({ profiles, progress, onSelect, onNew, onPacks, onJoin, onRetry, onManage, onPanel, onPlay, running, starting, account }: Props) {
  const [launching, setLaunching] = useState(false);
  const featured = profiles.find(p => p.id === running) ?? profiles.reduce<McProfileView | undefined>(
    (recent, p) => !recent || (p.last_played ?? 0) > (recent.last_played ?? 0) ? p : recent, undefined);
  async function launch(p: McProfileView) {
    if (launching || !onPlay) return;
    setLaunching(true);
    try { await onPlay(p); } finally { setLaunching(false); }
  }
  const groups: [string, McProfileView[]][] = [
    ["SOV", profiles.filter((p) => p.kind === "doki_client")],
    ["My profiles", profiles.filter((p) => p.kind !== "doki_client")],
  ];
  return (
    <div className="mc-grid-page">
      {featured && (
        <section className="mc-spot">
          <ProfileArt key={featured.id} profile={featured} className="mc-stage-art" />
          <div className="mc-spot-shade" />
          <div className="mc-stage-acct">{account}</div>
          <div className="mc-spot-body">
            <div className="feature-label">Minecraft · Java Edition</div>
            <h1 title={featured.name}>{featured.name}</h1>
            <p>{LOADER_LABEL[featured.loader]}{!featured.name.includes(featured.mc_version) && " · " + featured.mc_version}
              {"   ·   "}{featured.mod_count === 1 ? t("1 mod") : t("{n} mods", { n: featured.mod_count })}
              {featured.play_seconds > 0 && "   ·   " + playTime(featured.play_seconds)}
            </p>
            <div className="feature-actions">
              <button className="play" onClick={() => launch(featured)}
                disabled={!onPlay || !!running || launching || starting || featured.installing || !featured.launcher_version_id}>
                <McIcon name="play" />
                {featured.installing ? t("Installing… {p}%", { p: progress[featured.id] ?? 0 }) :
                  running === featured.id ? t("Game running") : starting || launching ? t("Preparing…") : t("PLAY")}
              </button>
              <button className="btn" onClick={onJoin}><McIcon name="server" />{t("Join server")}</button>
              <button className="btn" onClick={() => onSelect(featured.id)}>{t("Profile")}</button>
            </div>
            <div className="mc-shortcuts">
              <button onClick={() => onManage?.(featured.id)}><McIcon name="mod" />{t("Mods")}</button>
              <button onClick={() => onPanel?.(featured.id, "worlds")}><McIcon name="world" />{t("Worlds")}</button>
              <button onClick={() => onPanel?.(featured.id, "skins")}><McIcon name="offline" />{t("Skin wardrobe")}</button>
              <button onClick={() => onPanel?.(featured.id, "settings")}><McIcon name="settings" />{t("Settings")}</button>
            </div>
          </div>
        </section>
      )}
      <div className="mc-grid-head">
        <h1>{featured ? t("My profiles") : "Minecraft"} <small>{profiles.length || ""}</small></h1>
        {!featured && account}
        {!featured && <button className="btn" onClick={onJoin}><McIcon name="server" />{t("Join server")}</button>}
        <button className="btn" onClick={onPacks}><McIcon name="modpack" />{t("Browse modpacks")}</button>
        <button className="btn-primary" onClick={onNew}>{t("+ New profile")}</button>
      </div>
      {!profiles.length && <div className="mc-first">
        <McIcon name="resourcepack" /><h2>{t("Your first profile")}</h2>
        <p>{t("Start with SOV, build your own profile or install a modpack.")}</p>
        <button className="btn-primary" onClick={onNew}>{t("New profile")}</button>
      </div>}
      <div className="mc-shelf">
      {groups.map(
        ([title, list]) =>
          list.length > 0 && (
            <section key={title} role="group" aria-label={t(title)}>
              <div className="mc-grid">
                {list.map((p, i) => (
                  <div key={p.id} className="mc-gcard" style={{ "--i": Math.min(i, 20) } as CSSProperties}>
                    <button aria-current={featured?.id === p.id ? "true" : undefined} aria-label={p.name} className="mc-gcard-main" onClick={() => onSelect(p.id)}>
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
                          onClick={() => launch(p)}>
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
    </div>
  );
}
