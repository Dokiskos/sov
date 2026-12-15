import { useRef, useState } from "react";
import { confirmDialog, mcSetSkin, type McProfileView } from "../../api";
import { t } from "../../i18n";
import { Panel } from "../Panel";
import { SkinPreview } from "./SkinPreview";

const KEY = "sov-skin-wardrobe";
const INVALID = "Choose a 64 × 64 PNG skin under 1 MB";
interface Skin { name: string; src: string }

function savedSkins(): Skin[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return saved.filter((s: Skin) => typeof s?.name === "string" && typeof s.src === "string" &&
      /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(s.src));
  } catch { return []; }
}

export async function loadSkin(file: File): Promise<Skin> {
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

interface Props {
  profile: McProfileView;
  player: string | null;
  blocked: boolean;
  onSaved: () => void;
  onClose: () => void;
}

export function Wardrobe({ profile, player, blocked, onSaved, onClose }: Props) {
  const [skins, setSkins] = useState(savedSkins);
  const [index, setIndex] = useState(0);
  const [slim, setSlim] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const current = skins[index];
  const compatible = player && profile.loader === "fabric";
  const locked = busy || blocked || profile.installing || !profile.launcher_version_id;

  function save(list: Skin[]) {
    setSkins(list);
    setIndex(0);
    setError("");
    try { localStorage.setItem(KEY, JSON.stringify(list)); }
    catch { setError(t("Storage full. Changes will last until you close the wardrobe.")); }
  }

  async function add(file?: File) {
    if (!file || busy) return;
    setBusy(true);
    try {
      const skin = await loadSkin(file);
      save([skin, ...skins.filter(s => s.src !== skin.src)]);
    } catch { setError(t(INVALID)); }
    finally { setBusy(false); }
  }

  async function apply(restore: boolean) {
    if (!compatible || locked || (!restore && !current)) return;
    setBusy(true);
    setError("");
    try {
      const question = restore ? "Restore the previous skin for {name} in {profile}?" : "Apply this skin to {name} in {profile}?";
      if (!await confirmDialog(t(question, { name: player, profile: profile.name }) + " " +
          t("SOV installs OfflineSkins and its required mods from Modrinth if needed."))) return;
      const bytes = restore ? null : Array.from(atob(current.src.split(",")[1]), c => c.charCodeAt(0));
      await mcSetSkin(profile.id, bytes, player);
      onSaved();
    } catch (e) { setError(t(String(e))); }
    finally { setBusy(false); }
  }

  return (
    <Panel title={t("Skin wardrobe")} onClose={() => { if (!busy) onClose(); }}>
      <h2>{t("Skin wardrobe")}</h2>
      <div className="mc-wardrobe">
        <div className="skin-list">
          <input ref={input} type="file" accept="image/png" hidden onChange={e => {
            void add(e.target.files?.[0]);
            e.target.value = "";
          }} />
          <button className="btn" disabled={busy} onClick={() => input.current?.click()}>{t("Choose skin PNG")}</button>
          {skins.map((skin, i) => (
            <button key={i} aria-pressed={index === i} disabled={busy} title={skin.name} onClick={() => { setIndex(i); setError(""); }}>
              <i style={{backgroundImage: `url(${skin.src})`}} />{skin.name}
            </button>
          ))}
        </div>
        <div className="skin-stage">
          {current ? <SkinPreview src={current.src} slim={slim} /> : <p>{t(INVALID)}</p>}
          <div className="skin-arms">
            <button onClick={() => setSlim(false)} aria-pressed={!slim}>{t("Classic")}</button>
            <button onClick={() => setSlim(true)} aria-pressed={slim}>{t("Slim")}</button>
          </div>
          <small>{t("Arm width affects the preview only.")}</small>
        </div>
        <section>
          <small>{t("Account")}</small>
          <b>{player ?? "Microsoft"}</b>
          <small>{t("Profile")}</small>
          <b>{profile.name}{!profile.name.includes(profile.mc_version) && " · " + profile.mc_version}</b>
          {compatible ? <>
            <p>{t("The skin belongs to the selected offline account. Local skins need a compatible OfflineSkins version and are visible on this PC.")}</p>
            {blocked && <p>{t("Close the game first")}</p>}
            <button className="btn-primary" onClick={() => apply(false)} disabled={locked || !current}>{t("Apply skin")}</button>
            <button className="btn" onClick={() => apply(true)} disabled={locked}>{t("Restore previous skin")}</button>
          </> : <p>{t(player ? "Local skins require an offline Fabric profile" : "Change your Microsoft skin in Minecraft Launcher under Skins.")}</p>}
          {current && <button className="btn" disabled={busy} onClick={async () => {
            if (await confirmDialog(t("Remove {name} from the wardrobe?", { name: current.name }))) save(skins.filter(s => s !== current));
          }}>{t("Remove from wardrobe")}</button>}
          {error && <p role="alert">{error}</p>}
        </section>
      </div>
    </Panel>
  );
}
