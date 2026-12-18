import { useState, type CSSProperties, type ReactNode } from "react";
import { LOADER_LABEL, type McProfileView } from "../../api";
import { McIcon } from "./Catalog";
import { kindTag, lastPlayed, ProfileArt } from "./ProfileStage";
import { playTime } from "../../filter";
import { t } from "../../i18n";

export type ProfileFilter = "all" | "sov" | "custom" | "packs";
/** Which view is open and what was searched; the page keeps it so "← Profiles" lands where you left. */
export interface ListNav { view: "home" | "versions"; query: string; filter: ProfileFilter }
export const HOME_NAV: ListNav = { view: "home", query: "", filter: "all" };

const FILTERS: [ProfileFilter, string][] = [["all", "All"], ["sov", "SOV"], ["custom", "Custom"], ["packs", "Modpacks"]];
const TONE: Record<ProfileFilter, string | null> = { all: null, sov: "doki", custom: "ozel", packs: "pack" };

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
  /** controlled view state; without it the list keeps its own */
  nav?: ListNav;
  onNav?: (nav: ListNav) => void;
}

const matches = (p: McProfileView, q: string) =>
  [p.name, p.mc_version, LOADER_LABEL[p.loader]].some((s) => s.toLowerCase().includes(q));

/** Home: the last played profile and recent ones. Versions: every profile, searchable. */
export function ProfileList({ profiles, progress, onSelect, onNew, onPacks, onJoin, onRetry, onManage, onPanel, onPlay, running, starting, account, nav: navProp, onNav }: Props) {
  const [own, setOwn] = useState(HOME_NAV);
  const nav = navProp ?? own;
  const setNav = (patch: Partial<ListNav>) => (onNav ?? setOwn)({ ...nav, ...patch });
  const [launching, setLaunching] = useState(false);
  const recent = [...profiles].sort((a, b) => (b.last_played ?? 0) - (a.last_played ?? 0));
  const featured = profiles.find((p) => p.id === running) ?? recent[0];
  async function launch(p: McProfileView) {
    if (launching || !onPlay) return;
    setLaunching(true);
    try { await onPlay(p); } finally { setLaunching(false); }
  }

  const card = (p: McProfileView, i: number) => (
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
          <button title={t("Manage content")} aria-label={t("Manage content")} onClick={() => onManage(p.id)}><McIcon name="mod" /></button>
          {onPlay && <button title={t("Play {name}", { name: p.name })} aria-label={t("Play {name}", { name: p.name })} disabled={!!running || launching || starting || !p.launcher_version_id}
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
  );

  const q = nav.query.trim().toLowerCase();
  const shown = profiles.filter((p) => (!TONE[nav.filter] || kindTag(p)[1] === TONE[nav.filter]) && (!q || matches(p, q)));
  const groups: [string, McProfileView[]][] = [
    ["SOV", shown.filter((p) => p.kind === "doki_client")],
    ["My profiles", shown.filter((p) => p.kind !== "doki_client")],
  ];

  return (
    <div className="mc-grid-page mc-home">
      <nav className="mc-nav" aria-label="Minecraft">
        <div className="mc-nav-tabs">
          <button aria-current={nav.view === "home" ? "page" : undefined} onClick={() => setNav({ view: "home" })}>{t("Home")}</button>
          {profiles.length > 0 && <button aria-current={nav.view === "versions" ? "page" : undefined} onClick={() => setNav({ view: "versions" })}>{t("Versions")}</button>}
          {onPacks && <button onClick={onPacks}>{t("Browse modpacks")}</button>}
          {onPanel && featured && <button onClick={() => onPanel(featured.id, "skins")}>{t("Wardrobe")}</button>}
        </div>
        {account}
      </nav>

      {!profiles.length ? (
        <div className="mc-first">
          <McIcon name="resourcepack" /><h2>{t("Your first profile")}</h2>
          <p>{t("Start with SOV, build your own profile or install a modpack.")}</p>
          <div className="mc-first-actions">
            <button className="btn-primary" onClick={onNew}>{t("+ New profile")}</button>
            {onJoin && <button className="btn" onClick={onJoin}><McIcon name="server" />{t("Join server")}</button>}
          </div>
        </div>
      ) : nav.view === "home" ? (
        <>
          {featured && (
            <section className="mc-hero">
              <ProfileArt key={featured.id} profile={featured} className="mc-stage-art" />
              <div className="mc-hero-shade" />
              <div className="mc-hero-body">
                <div className="feature-label">{running === featured.id ? t("Game running") : featured.last_played ? t("Continue playing") : "Minecraft · Java Edition"}</div>
                <h1 title={featured.name}>{featured.name}</h1>
                <p>{[
                  LOADER_LABEL[featured.loader],
                  !featured.name.includes(featured.mc_version) && featured.mc_version,
                  featured.mod_count === 1 ? t("1 mod") : t("{n} mods", { n: featured.mod_count }),
                  featured.play_seconds > 0 && playTime(featured.play_seconds),
                ].filter(Boolean).join(" · ")}</p>
                <div className="mc-hero-actions">
                  <button className="play" onClick={() => launch(featured)}
                    disabled={!onPlay || !!running || launching || starting || featured.installing || !featured.launcher_version_id}>
                    <McIcon name="play" />
                    {featured.installing ? t("Installing… {p}%", { p: progress[featured.id] ?? 0 }) :
                      running === featured.id ? t("Game running") : starting || launching ? t("Preparing…") : t("PLAY")}
                  </button>
                  {onJoin && <button className="btn" onClick={onJoin}><McIcon name="server" />{t("Join server")}</button>}
                  <button className="btn btn-icon" aria-label={t("Manage profile")} title={t("Manage profile")} onClick={() => onSelect(featured.id)}><McIcon name="settings" /></button>
                </div>
              </div>
            </section>
          )}
          <div className="mc-grid-head">
            <h2>{t("Recent profiles")}</h2>
            <button className="mc-link" onClick={() => setNav({ view: "versions", query: "", filter: "all" })}>{t("View all")}</button>
            <button className="btn-primary" onClick={onNew}>{t("+ New profile")}</button>
          </div>
          <div className={`mc-recent${profiles.length < 3 ? " mc-recent-few" : ""}`}>{recent.slice(0, 4).map(card)}</div>
        </>
      ) : (
        <>
          <div className="mc-grid-head">
            <h1>{t("Versions")} <small>{profiles.length}</small></h1>
            <input type="search" className="mc-vsearch" aria-label={t("Search profiles")} placeholder={t("Search profiles")}
              value={nav.query} onChange={(e) => setNav({ query: e.target.value })} />
            <button className="btn-primary" onClick={onNew}>{t("+ New profile")}</button>
          </div>
          <div className="mc-filters" role="group" aria-label={t("Filter profiles")}>
            {FILTERS.map(([id, label]) => (
              <button key={id} aria-pressed={nav.filter === id} onClick={() => setNav({ filter: id })}>{t(label)}</button>
            ))}
          </div>
          {!shown.length && <p className="mc-none" role="status">{t("No profiles match")}</p>}
          <div className="mc-shelf">
            {groups.map(([title, list]) => list.length > 0 && (
              <section key={title} role="group" aria-label={t(title)}>
                <div className="mc-grid">{list.map(card)}</div>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
