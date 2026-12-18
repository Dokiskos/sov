import { useEffect, useRef, useState, type CSSProperties } from "react";
import { confirmDialog, mcCurrentSkin, mcImportSkin, mcSetSkin, type McProfileView } from "../../api";
import { t } from "../../i18n";
import { Panel } from "../Panel";
import { validPlayerName } from "./accounts";
import { SkinPreview } from "./SkinPreview";
import "./wardrobe.css";

const KEY = "sov-skin-wardrobe";
const PICKS = "sov-skin-pick";
const INVALID = "Choose a 64 × 64 PNG skin under 1 MB";
const BAD_SOURCE = "Enter a Minecraft username or a textures.minecraft.net skin link";
/** Mirrors the Rust importer: official http(s) link, 56-64 hex hash. */
const TEXTURE = /^https?:\/\/textures\.minecraft\.net\/texture\/([0-9a-f]{56,64})$/i;
/** Local skins only work through our Fabric component on these versions (one optional patch number). */
const SUPPORTED = /^26\.[23](\.\d+)?$/;

interface Skin { id: string; name: string; src: string; fav?: boolean }
/** The chosen skin and arm model, remembered per player across all profiles. */
interface Pick { id: string; slim: boolean }

/** Stable id from the PNG data, so favorites and picks survive reloads without touching the saved library format. */
function skinId(src: string) {
  let h = 5381;
  for (let i = 0; i < src.length; i++) h = ((h * 33) ^ src.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function savedSkins(): Skin[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return saved.filter((s: Skin) => typeof s?.name === "string" && typeof s.src === "string" &&
      /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(s.src))
      .map((s: Skin) => ({ ...s, id: skinId(s.src), fav: s.fav === true }));
  } catch { return []; }
}

function savedPicks(): Record<string, Pick> {
  try {
    const picks = JSON.parse(localStorage.getItem(PICKS) ?? "{}");
    return picks && typeof picks === "object" ? picks : {};
  } catch { return {}; }
}

export async function loadSkin(file: File): Promise<{ name: string; src: string }> {
  if (file.size > 1024 * 1024 || !/\.png$/i.test(file.name)) throw Error(INVALID);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const data = new DataView(bytes.buffer);
  if (bytes.length < 33 || data.getUint32(0) !== 0x89504e47 || data.getUint32(4) !== 0x0d0a1a0a ||
      data.getUint32(16) !== 64 || data.getUint32(20) !== 64) throw Error(INVALID);
  for (let i = 8; i + 12 <= bytes.length; i += data.getUint32(i) + 12) {
    if (data.getUint32(i + 4) === 0x6163544c) throw Error(INVALID); // acTL marks animated PNGs
  }
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) throw Error(INVALID);
  image.close();
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return { name: file.name.slice(0, -4), src: "data:image/png;base64," + btoa(binary) };
}

const Star = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
    <path d="m12 2.8 2.9 6 6.6.9-4.8 4.6 1.2 6.5-5.900-3.200-5.900 3.200 1.200-6.500-4.800-4.600 6.600-.9z"
      fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
  </svg>
);

const icon = { viewBox: "0 0 16 16", width: 15, height: 15, "aria-hidden": true, fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const UploadIcon = () => <svg {...icon}><path d="M8 11V2.5M4.8 5.5 8 2.3l3.2 3.2M2.5 11v2.5h11V11" /></svg>;
const LinkIcon = () => <svg {...icon}><path d="M6.7 9.3a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-.8.8M9.3 6.7a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l.8-.8" /></svg>;

/** Front of the figure cropped from the user's own 64×64 texture: [x, y, w, h] on the figure, [u, v] base layer, [u, v] overlay (texels). */
const FRONT: [number, number, number, number, number, number, number, number][] = [
  [4, 8, 8, 12, 20, 20, 20, 36], // body
  [0, 8, 4, 12, 44, 20, 44, 36], // right arm
  [12, 8, 4, 12, 36, 52, 52, 52], // left arm
  [4, 20, 4, 12, 4, 20, 4, 36], // right leg
  [8, 20, 4, 12, 20, 52, 4, 52], // left leg
  [4, 0, 8, 8, 8, 8, 40, 8], // head
];
const K = 4; // px per texel
const Mini = ({ src }: { src: string }) => (
  <span className="wd-mini" aria-hidden="true" style={{ "--skin": `url(${src})`, width: 16 * K, height: 32 * K } as CSSProperties}>
    {FRONT.flatMap(([x, y, w, h, u, v, ou, ov], i) => [[u, v], [ou, ov]].map(([a, b], layer) => (
      <i key={`${i}${layer}`} style={{ left: x * K, top: y * K, width: w * K, height: h * K, backgroundSize: 64 * K, backgroundPosition: `${-a * K}px ${-b * K}px` }} />
    )))}
  </span>
);

/** Scale for the 3D figure so it fills the stage: CSS cannot divide two lengths, so it is measured. */
function useFit() {
  const ref = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setZoom(Math.min(1.8, Math.max(0.6, Math.min((el.clientHeight - 8) / 350, (el.clientWidth - 70) / 300)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, zoom] as const;
}

interface Props {
  profile: McProfileView;
  player: string | null;
  blocked: boolean;
  onSaved: () => void;
  onClose: () => void;
}

export function Wardrobe({ profile, player, blocked, onSaved, onClose }: Props) {
  const who = JSON.stringify([player?.toLowerCase() ?? null]);
  const [skins, setSkins] = useState(savedSkins);
  const [picks, setPicks] = useState(savedPicks);
  const [query, setQuery] = useState("");
  const [favs, setFavs] = useState(false);
  const [source, setSource] = useState<string | null>(null); // null: import row closed
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [viewRef, zoom] = useFit();
  const mine = picks[who];
  const current = skins.find(s => s.id === mine?.id); // never inherit another account's latest choice
  const slim = mine?.slim === true;
  const needle = query.trim().toLowerCase();
  const visible = skins.filter(s => (!favs || s.fav) && s.name.toLowerCase().includes(needle));
  const compatible = !!player && profile.loader === "fabric" && SUPPORTED.test(profile.mc_version);
  const locked = busy || blocked || profile.installing || !profile.launcher_version_id;

  function save(list: Skin[]) {
    setSkins(list);
    setError("");
    try { localStorage.setItem(KEY, JSON.stringify(list)); }
    catch { setError(t("Storage full. Changes will last until you close the wardrobe.")); }
  }

  function choose(next: Partial<Pick>) {
    const all = { ...picks, [who]: { id: current?.id ?? "", slim, ...next } };
    setPicks(all);
    setError("");
    try { localStorage.setItem(PICKS, JSON.stringify(all)); } catch { /* the choice lasts until the wardrobe closes */ }
  }

  // Prefer the last skin actually applied over a legacy profile's preview.
  function showActive([png, model]: [string, boolean]) {
    const src = "data:image/png;base64," + png;
    const id = skinId(src);
    if (!skins.some(s => s.id === id)) save([{ id, name: player ?? "Skin", src }, ...skins]);
    choose({ id, slim: model });
  }

  useEffect(() => {
    if (mine || !player || !compatible || locked) return;
    let active = true;
    const legacy = picks[JSON.stringify([profile.id, player])];
    mcCurrentSkin(profile.id, player).then(result => {
      if (!active) return;
      if (result) showActive(result);
      else if (legacy) choose(legacy);
    }).catch(() => { if (active && legacy) choose(legacy); });
    return () => { active = false; };
  }, [who, mine, profile.id, compatible, locked, skins]);

  function step(dir: 1 | -1) {
    const list = visible.length ? visible : skins;
    const at = list.findIndex(s => s.id === current?.id);
    choose({ id: list[at < 0 ? (dir > 0 ? 0 : list.length - 1) : (at + dir + list.length) % list.length].id });
  }

  async function add(make: () => Promise<File> | File) {
    if (busy) return;
    setBusy(true);
    try {
      const { name, src } = await loadSkin(await make());
      const id = skinId(src);
      choose({ id });
      save([{ id, name, src, fav: skins.find(s => s.id === id)?.fav }, ...skins.filter(s => s.id !== id)]);
      setQuery("");
      setFavs(false);
      setSource(null);
    } catch (e) { setError(t(e instanceof Error ? e.message : String(e))); }
    finally { setBusy(false); }
  }

  function importSkin() {
    const text = (source ?? "").trim();
    const hash = TEXTURE.exec(text)?.[1].toLowerCase();
    if (!validPlayerName(text) && !hash) { setError(t(BAD_SOURCE)); return; }
    void add(async () => new File([new Uint8Array(await mcImportSkin(hash ? `https://textures.minecraft.net/texture/${hash}` : text))], `${hash ? "skin-" + hash.slice(0, 6) : text}.png`, { type: "image/png" }));
  }

  async function apply(restore: boolean) {
    if (!compatible || locked || (!restore && !current)) return;
    setBusy(true);
    setError("");
    try {
      const question = restore ? "Restore the previous skin for {name} in all compatible profiles?" : "Apply this skin to {name} in all compatible profiles?";
      if (!await confirmDialog(t(question, { name: player }) + " " + t("Visible on this PC only. Other players will not see it."))) return;
      if (restore) {
        const restored = await mcSetSkin(profile.id, null, player!);
        if (restored) showActive(restored);
      } else await mcSetSkin(profile.id, Array.from(atob(current!.src.split(",")[1]), c => c.charCodeAt(0)), player!, slim);
      onSaved();
    } catch (e) { setError(t(String(e))); }
    finally { setBusy(false); }
  }

  const note = !player ? "Change your Microsoft skin in Minecraft Launcher under Skins."
    : !compatible ? "Local skins require Fabric 26.2 or 26.3"
    : blocked ? "Close the game first"
    : "Applies to all compatible profiles on this PC. Only you can see it.";

  return (
    <Panel title={t("Skin wardrobe")} onClose={() => { if (!busy) onClose(); }}>
      <div className="wd">
        <section className="wd-lib">
          <h2>{t("Skin wardrobe")}</h2>
          <div className="wd-bar">
            <div className="wd-row">
              <input type="search" className="search" value={query} aria-label={t("Search skins")} placeholder={t("Search skins")} onChange={e => setQuery(e.target.value)} />
              <div className="wd-seg">
                <button aria-pressed={!favs} onClick={() => setFavs(false)}>{t("All")} <b>{skins.length}</b></button>
                <button aria-pressed={favs} onClick={() => setFavs(true)}>{t("Favorites")} <b>{skins.filter(s => s.fav).length}</b></button>
              </div>
            </div>
            <div className="wd-row">
              <input ref={input} type="file" accept="image/png" hidden onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void add(() => file);
              }} />
              <button className="btn-primary" disabled={busy} onClick={() => input.current?.click()}><UploadIcon />{t("Choose skin PNG")}</button>
              <button className="btn" aria-expanded={source !== null} onClick={() => setSource(source === null ? "" : null)}><LinkIcon />{t("Import by name or link")}</button>
            </div>
          </div>
          {source !== null && (
            <form className="wd-import" onSubmit={e => { e.preventDefault(); if (!busy) importSkin(); }}>
              <input className="input" autoFocus value={source} aria-label={t("Minecraft username or textures.minecraft.net link")}
                placeholder={t("Minecraft username or textures.minecraft.net link")} onChange={e => setSource(e.target.value)} />
              <button className="btn-primary" disabled={busy || !source.trim()}>{t("Import")}</button>
            </form>
          )}
          {error && <p role="alert" className="wd-error">{error}</p>}
          {skins.length === 0 ? (
            <div className="wd-empty" role="button" tabIndex={0} aria-disabled={busy} onClick={() => !busy && input.current?.click()}
              onKeyDown={e => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); if (!busy) input.current?.click(); } }}>
              <svg viewBox="0 0 16 16" width="88" height="88" aria-hidden="true" shapeRendering="crispEdges">
                <path fill="currentColor" opacity=".25" d="M3 1h10v10H3z" /><path fill="currentColor" d="M5 5h2v2H5zm4 0h2v2H9zM6 9h4v1H6z" />
                <path fill="currentColor" opacity=".25" d="M5 12h6v3H5z" />
              </svg>
              <h3>{t("Your wardrobe is empty")}</h3>
              <p>{t("Upload a 64 × 64 PNG, or import a skin by Minecraft username or textures.minecraft.net link.")}</p>
            </div>
          ) : visible.length === 0 ? (
            <div className="wd-empty"><h3>{t("No skins match")}</h3><p>{t(favs ? "Star a skin to keep it close." : "Try another name.")}</p></div>
          ) : (
            <ul className="wd-grid">
              {visible.map(s => (
                <li key={s.id} className="wd-card">
                  <button className="wd-pick" aria-pressed={s.id === current?.id} disabled={busy} title={s.name} onClick={() => choose({ id: s.id })}>
                    <Mini src={s.src} /><span>{s.name}</span>
                    {s.id === current?.id && <i className="wd-check" aria-hidden="true">✓</i>}
                  </button>
                  <button className="wd-star" aria-pressed={!!s.fav} disabled={busy} aria-label={t("Favorite {name}", { name: s.name })}
                    onClick={() => save(skins.map(x => x.id === s.id ? { ...x, fav: !x.fav } : x))}><Star /></button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="wd-stage">
          <div className="wd-who">
            <div><small>{t("Account")}</small><b>{player ?? "Microsoft"}</b></div>
            <div><small>{t("Profile")}</small><b>{profile.name}</b><em>{profile.loader} · {profile.mc_version}</em></div>
          </div>
          <div className="wd-view" ref={viewRef} style={{ "--wd-zoom": zoom } as CSSProperties}>
            {skins.length > 1 && <button className="wd-nav wd-prev" aria-label={t("Previous skin")} disabled={busy} onClick={() => step(-1)}>‹</button>}
            <div className="wd-fig">
              <div className="wd-pedestal" />
              {current ? <SkinPreview src={current.src} slim={slim} /> : <p className="wd-hint">{t(skins.length ? "Select a skin to preview" : "Upload a skin to preview it here")}</p>}
            </div>
            {skins.length > 1 && <button className="wd-nav wd-next" aria-label={t("Next skin")} disabled={busy} onClick={() => step(1)}>›</button>}
          </div>
          <div className="wd-meta">
          <p className="wd-name">{current ? <span title={current.name}>{current.name}</span> : " "}<small>{current && t("Drag to rotate")}</small></p>
          <div className="wd-arms" role="group" aria-label={t("Arm model")}>
            <button onClick={() => choose({ slim: false })} aria-pressed={!slim} disabled={!current || busy}>{t("Classic")}</button>
            <button onClick={() => choose({ slim: true })} aria-pressed={slim} disabled={!current || busy}>{t("Slim")}</button>
          </div>
          </div>
          {player && <button className="btn-primary wd-apply" onClick={() => apply(false)} disabled={!compatible || locked || !current}>{t("Apply skin")}</button>}
          <p className="wd-note">{t(note)}</p>
          <div className="wd-more">
            {player && <button className="btn" onClick={() => apply(true)} disabled={!compatible || locked}>{t("Restore previous skin")}</button>}
            {current && <button className="btn wd-remove" disabled={busy} onClick={async () => {
              if (await confirmDialog(t("Remove {name} from the wardrobe?", { name: current.name }))) save(skins.filter(s => s.id !== current.id));
            }}>{t("Remove from wardrobe")}</button>}
          </div>
        </section>
      </div>
    </Panel>
  );
}
