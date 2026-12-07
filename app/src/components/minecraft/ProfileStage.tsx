import { useEffect, useState, type ReactNode } from "react";
import { artSrc, LOADER_LABEL, type McProfileView } from "../../api";
import sovereignArt from "../../assets/art/sovereign.svg";
import { t } from "../../i18n";
import { lastPlayedText } from "../../filter";

/** Kind tag text and color class; a custom profile imported from a modpack is tagged MODPACK. */
export function kindTag(p: McProfileView): [string, string] {
  if (p.kind === "doki_client") return ["SOVEREIGN CLIENT", "doki"];
  if (p.kind === "rust") return ["RUST", "rust"];
  return p.from_modpack ? ["MODPACK", "pack"] : ["CUSTOM", "ozel"];
}

const SCENES = Object.values(
  import.meta.glob("../../assets/art/scene-*.webp", { eager: true, query: "?url", import: "default" }),
) as string[];

/** The user's picture; else our own art: Sovereign Client's, or a scene that stays the same for the profile. */
export function profileArt(p: McProfileView): string | null {
  if (p.art) return artSrc(p.art_src);
  if (p.kind === "doki_client") return sovereignArt;
  let h = 0;
  for (const c of p.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return SCENES[h % SCENES.length];
}

/** The profile's picture, or a kind-colored gradient if it fails to load. */
export function ProfileArt({ profile, className }: { profile: McProfileView; className: string }) {
  const src = profileArt(profile);
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span className={`${className} mc-art-${kindTag(profile)[1]}`} aria-hidden>
      {src && src !== broken && (
        <img className={profile.art ? undefined : "own"} src={src} alt="" decoding="async" onError={() => setBroken(src)} />
      )}
    </span>
  );
}

function lastPlayed(ts: number | null) {
  return ts ? lastPlayedText(ts) : t("never");
}

interface Props {
  profile: McProfileView;
  /** This profile's game is open. */
  running: boolean;
  /** install percent from "mc-progress" */
  percent?: number;
  onPlay: () => void;
  onMods: () => void;
  onSettings: () => void;
  onServer: () => void;
  onWorlds: () => void;
  onOpenFolder: () => void;
  onUndo: () => void;
  onDelete: () => void;
  /** crash box or an open panel */
  children?: ReactNode;
}

/** The selected profile, big: tag, title, info chips and actions. */
export function ProfileStage({ profile: p, running, percent, onPlay, onMods, onSettings, onServer, onWorlds, onOpenFolder, onUndo, onDelete, children }: Props) {
  const [menu, setMenu] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [tag, tone] = kindTag(p);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  // The official launcher takes a moment to show up; keep the feedback visible briefly.
  useEffect(() => {
    if (!launching) return;
    const t = setTimeout(() => setLaunching(false), 1500);
    return () => clearTimeout(t);
  }, [launching]);

  const label = p.installing
    ? t("Installing… {p}%", { p: percent ?? 0 })
    : running
      ? t("Game running")
      : launching
        ? t("LAUNCHING…")
        : t("PLAY");
  const item = (text: string, run: () => void, disabled = false) => (
    <button role="menuitem" disabled={disabled} onClick={() => { setMenu(false); run(); }}>{text}</button>
  );

  return (
    <section className="mc-stage">
      <ProfileArt profile={p} className="mc-stage-art" />
      <div className="mc-stage-shade" />
      <div className="mc-stage-content">
        {children}
        <span className={`mc-tag mc-tag-${tone}`}>{tag}</span>
        <h1 className="mc-title">{p.name}</h1>
        <div className="mc-chips">
          <span>{LOADER_LABEL[p.loader]} · {p.mc_version}</span>
          <span>{p.mod_count === 1 ? t("1 mod") : t("{n} mods", { n: p.mod_count })}</span>
          <span>{t("Last played: {when}", { when: lastPlayed(p.last_played) })}</span>
        </div>
        {p.error && !p.installing && <p className="mc-error">{p.error}</p>}
        <div className="mc-actions">
          <button
            className="play"
            disabled={p.installing || running || launching || !p.launcher_version_id}
            onClick={() => { setLaunching(true); onPlay(); }}
          >
            {label}
          </button>
          <button className="btn" onClick={onMods}>{t("Mods")}</button>
          <button className="btn" onClick={onSettings}>{t("Settings")}</button>
          <button className="btn" onClick={onWorlds}>{t("Worlds")}</button>
          {(p.loader === "fabric" || p.loader === "vanilla") && <button className="btn" onClick={onServer}>{t("Server")}</button>}
          <div className="mc-more">
            <button
              className="btn btn-icon"
              aria-label={t("More options")}
              title={t("More options")}
              aria-haspopup="menu"
              aria-expanded={menu}
              onPointerDown={(e) => e.stopPropagation()} // the window listener would close, then the click reopen
              onClick={() => setMenu((m) => !m)}
            >
              <svg viewBox="0 0 16 16" aria-hidden>
                <circle cx="3" cy="8" r="1.4" />
                <circle cx="8" cy="8" r="1.4" />
                <circle cx="13" cy="8" r="1.4" />
              </svg>
            </button>
            {menu && (
              <div className="ctx mc-menu" role="menu" onPointerDown={(e) => e.stopPropagation()}>
                {item("Open folder", onOpenFolder)}
                {item("Undo last change", onUndo, running)}
                {item("Delete", onDelete)}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
