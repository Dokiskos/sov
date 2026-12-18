import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  MC_PAGE, mcSearchMods, mcSearchPacks, mcVersions, mcServerSearch, type ServerContent,
  type CatalogFilters, type ContentKind, type ModHit,
} from "../../api";
import { LANG, t } from "../../i18n";
import { Landscape } from "./Landscape";
import "./catalog.css";

const paths = {
  play: "M6 3l14 9-14 9z",
  settings: "M3 7h5m4 0h9M3 17h9m4 0h5M8 4h4v6H8zm4 10h4v6h-4z",
  world: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2c6 5 6 15 0 20-6-5-6-15 0-20Z",
  server: "M3 3h18v7H3zM3 14h18v7H3zM6 6.5h1m-1 11h1",
  back: "M15 5l-7 7 7 7",
  mod: "M4 9V4h6a2 2 0 1 1 4 0h6v6a2 2 0 1 0 0 4v6h-6a2 2 0 1 0-4 0H4v-6a2.5 2.5 0 0 0 0-5Z",
  resourcepack: "M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5",
  shader: "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0Z",
  modpack: "M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
  folder: "M3 5h7l2 3h9v12H3zM3 11h18",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  list: "M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",
  version: "M3 5v5h5M3 10a9 9 0 1 1 1 7m8-10v5l3 2",
  remove: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7",
  add: "M12 5v14M5 12h14",
  check: "M4 12l5 5L20 6",
  file: "M5 3h9l5 5v13H5zM14 3v6h5M9 14h6M9 17h4",
  share: "M15 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0M15 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0M8.6 13.5l6.8 3M15.4 7.5l-6.8 3",
  offline: "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 1 1 16 0",
};

export function McIcon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export function ProjectIcon({ src, name }: { src?: string | null; name: string }) {
  const [failed, setFailed] = useState("");
  return src && failed !== src
    ? <img className="cat-icon" src={src} alt="" loading="lazy" onError={() => setFailed(src)} />
    : <span className="cat-icon" aria-hidden>{name.slice(0, 1).toUpperCase()}</span>;
}

const categories = {
  mod: ["optimization", "utility", "adventure", "equipment", "decoration", "technology", "magic", "worldgen", "library"],
  plugin: ["utility", "optimization", "management", "economy", "game-mechanics", "minigame", "social"],
  datapack: ["adventure", "utility", "worldgen", "decoration", "mobs", "game-mechanics"],
  modpack: ["adventure", "optimization", "quests", "technology", "magic", "kitchen-sink", "multiplayer", "lightweight"],
  resourcepack: ["vanilla-like", "realistic", "simplistic", "themed", "gui", "audio", "16x", "32x", "64x", "128x"],
  shader: ["realistic", "semi-realistic", "cartoon", "fantasy", "vanilla-like", "potato", "low", "medium", "high"],
};
const label = (key: string) => t(key[0].toUpperCase() + key.slice(1).replace(/-/g, " "));
const count = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const meta = (h: ModHit) => (h.author ? h.author + " · " : "") + t("{n} downloads", { n: count.format(h.downloads) });
const photos = (h: ModHit) => [...new Set([h.featured_gallery, ...h.gallery ?? []].filter((url): url is string => !!url))];

export function ProjectDialog({ title, hit, close, children }: { title: string; hit?: ModHit; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [slide, setSlide] = useState(0);
  const images = hit ? photos(hit) : [];
  useEffect(() => {
    const dialog = ref.current!;
    if (dialog.showModal) dialog.showModal();
    else dialog.open = true;
    return () => dialog.close?.();
  }, []);
  return createPortal(
    <dialog ref={ref} className="cat-dialog" aria-label={title} onCancel={(e) => { e.preventDefault(); close(); }}
      onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div>
        <div className="cat-title">
          {hit && <ProjectIcon name={title} src={hit.icon_url} />}
          <div><h2>{title}</h2>{hit && <small>{meta(hit)}</small>}</div>
          <button className="mc-x" aria-label={t("Close")} onClick={close}>×</button>
        </div>
        {!!images.length && <div className="cat-gallery">
          <img src={images[slide]} alt={title} onError={(e) => { e.currentTarget.hidden = true; }} key={slide} />
          {images.length > 1 && <>
            <button aria-label={t("Previous image")} onClick={() => setSlide((slide + images.length - 1) % images.length)}>‹</button>
            <span>{slide + 1} / {images.length}</span>
            <button aria-label={t("Next image")} onClick={() => setSlide((slide + 1) % images.length)}>›</button>
          </>}
        </div>}
        {hit && <p>{hit.description}</p>}
        {children}
      </div>
    </dialog>, document.body);
}

interface CatalogProps {
  id?: string;
  kind: ContentKind | ServerContent | "modpack";
  server?: boolean;
  title: string;
  actions?: (hit: ModHit, show: () => void) => ReactNode;
  details: (hit: ModHit, close: () => void, filters: CatalogFilters) => ReactNode;
  busy?: boolean;
  /** open in the media-card grid instead of the list */
  tiles?: boolean;
  /** project ids already in the profile: those cards are marked */
  installed?: ReadonlySet<string>;
}

export function Catalog({ id, kind, title, actions, details, busy, server, tiles, installed }: CatalogProps) {
  const packs = kind === "modpack";
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [filters, setFilters] = useState<CatalogFilters>({});
  const [versions, setVersions] = useState<string[]>([]);
  const [hits, setHits] = useState<ModHit[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState({ offset: 0 });
  const [selected, select] = useState<ModHit | null>(null);
  const [grid, setGrid] = useState(tiles ?? (!server && kind !== "mod"));
  const scroll = useRef<HTMLDivElement>(null);
  const search = t("Search {label}", { label: title.toLowerCase() });

  useEffect(() => {
    if (packs) mcVersions("custom").then((vs) => setVersions(vs.map((v) => v.mc))).catch(() => {});
  }, [packs]);
  useEffect(() => {
    if (query.trim() === q) return;
    const timer = setTimeout(() => { setQ(query.trim()); setPage({ offset: 0 }); }, 300);
    return () => clearTimeout(timer);
  }, [query, q]);
  useEffect(() => {
    let stale = false;
    const { offset } = page;
    setLoading(true);
    setError("");
    if (!offset) {
      setHits([]);
      setMore(false);
      if (scroll.current) scroll.current.scrollTop = 0;
    }
    const params = Object.keys(filters).length ? filters : undefined;
    const request = kind === "modpack" ? mcSearchPacks(q, offset, params)
      : kind === "plugin" || kind === "datapack" || (server && kind === "mod")
        ? mcServerSearch(id!, kind, q, offset, params) : mcSearchMods(id!, kind, q, offset, params);
    request.then((results) => {
      if (stale) return;
      setHits((prev) => [...new Map([...(offset ? prev : []), ...results].map((h) => [h.project_id, h])).values()]);
      setMore(results.length === MC_PAGE);
    }).catch((e) => { if (!stale) setError(String(e)); })
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
  }, [id, kind, q, filters, page, server]);

  function filter(change: CatalogFilters) {
    setFilters({ ...filters, ...change });
    setPage({ offset: 0 });
  }

  return <div className={server ? "cat-browser" : "cat-browser store"}>
    <div className="cat-tools">
      <label><McIcon name="search" /><input type="search" aria-label={search} placeholder={t("Search {label} on Modrinth", { label: title.toLowerCase() })} spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      <select aria-label={t("Sort by")} value={filters.sort ?? ""} onChange={(e) => filter({ sort: e.target.value })}>
        <option value="">{t("Relevance")}</option><option value="downloads">{t("Most downloaded")}</option>
        <option value="updated">{t("Recently updated")}</option><option value="newest">{t("Newest")}</option>
        <option value="follows">{t("Most followed")}</option>
      </select>
      <div>{(["list", "grid"] as const).map((mode) => <button key={mode} title={t(mode === "list" ? "List view" : "Grid view")} aria-pressed={grid === (mode === "grid")} onClick={() => setGrid(mode === "grid")}><McIcon name={mode} /></button>)}</div>
    </div>
    <div className="cat-filters">
      <select aria-label={t("Category")} value={filters.category ?? ""} onChange={(e) => filter({ category: e.target.value })}>
        <option value="">{t("All categories")}</option>{categories[kind].map((c) => <option key={c} value={c}>{label(c)}</option>)}
      </select>
      {packs ? <>
        <select aria-label={t("Loader")} value={filters.loader ?? ""} onChange={(e) => filter({ loader: e.target.value })}>
          <option value="">{t("All loaders")}</option><option value="fabric">Fabric</option><option value="forge">Forge</option><option value="neoforge">NeoForge</option><option value="quilt">Quilt</option>
        </select>
        {!!versions.length && <select aria-label={t("Game version")} value={filters.version ?? ""} onChange={(e) => filter({ version: e.target.value })}>
          <option value="">{t("All versions")}</option>{versions.map((v) => <option key={v}>{v}</option>)}
        </select>}
      </> : categories[kind].slice(0, server ? 3 : undefined).map((c) => <button key={c} aria-pressed={filters.category === c} onClick={() => filter({ category: filters.category === c ? "" : c })}>{label(c)}</button>)}
      {Object.values(filters).some(Boolean) && <button onClick={() => { setFilters({}); setPage({ offset: 0 }); }}>{t("Reset")}</button>}
    </div>
    <div ref={scroll} className="cat-scroll" aria-busy={loading}>
      <ul className={grid ? "cat-results tiles" : "cat-results"}>
        {hits.map((hit) => {
          const show = () => select(hit);
          const cover = hit.featured_gallery || hit.gallery?.[0];
          const owned = installed?.has(hit.project_id);
          return <li key={hit.project_id} className={owned ? "owned" : undefined}>
            <button className="cat-info" onClick={show} aria-label={hit.title}>
              {grid && <span className="cat-cover">
                {!server && <Landscape seed={hit.project_id} />}
                {(cover || hit.icon_url) && <img src={cover || hit.icon_url!} className={cover ? "" : "blur"} loading="lazy" alt="" onError={(e) => { e.currentTarget.hidden = true; }} />}
                {owned && <em className="cat-owned-tag"><McIcon name="check" />{t("Installed")}</em>}
              </span>}
              <ProjectIcon name={hit.title} src={hit.icon_url} />
              <span className="cat-copy">
                <b title={hit.title}>{hit.title}</b>
                <small>{meta(hit)}</small>
                <span className="cat-desc">{hit.description}</span>
              </span>
            </button>
            <div className="cat-actions">
              {grid && <small>{hit.display_categories?.slice(0, 2).map(label).join(" · ")}</small>}
              {actions ? actions(hit, show) : <button className="cat-install" onClick={show}>{t("Install")} ›</button>}
            </div>
          </li>;
        })}
      </ul>
      {error ? <div className="cat-message" role="alert">{t("Could not load projects")}<small>{error}</small><button className="btn" onClick={() => setPage({ ...page })}>{t("Retry")}</button></div>
        : loading ? <div className="cat-message" role="status"><span className="spinner" />{t("Loading projects…")}</div>
        : !hits.length ? <div className="cat-message">{t("No projects found")}<button className="btn" onClick={() => { setQuery(""); setQ(""); setFilters({}); setPage({ offset: 0 }); }}>{t("Clear search")}</button></div>
        : more && <button className="btn mc-more-btn" onClick={() => setPage({ offset: page.offset + MC_PAGE })}>{t("Load more")}</button>}
    </div>
    {selected && <ProjectDialog title={selected.title} hit={selected} close={() => !busy && select(null)}>
      {selected.date_modified && <small>{t("Updated")} · {new Date(selected.date_modified).toLocaleDateString(LANG === "tr" ? "tr-TR" : "en-US", { dateStyle: "medium" })}</small>}
      {details(selected, () => select(null), filters)}
    </ProjectDialog>}
  </div>;
}
