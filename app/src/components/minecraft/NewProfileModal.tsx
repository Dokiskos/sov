import { useEffect, useState } from "react";
import {
  mcCreate,
  mcLoaderVersions,
  mcOptionalMods,
  mcSearchPacks,
  mcVersions,
  pickFile,
  LOADER_LABEL,
  type CreateReq,
  type Loader,
  type McProfileView,
  type McVersionView,
  type ModHit,
  type OptionalView,
} from "../../api";
import type { Notify } from "../Toast";
import { useDebounced } from "./ModsPanel";

type Kind = "doki_client" | "custom";
type Origin = "modrinth" | "file" | "scratch";

interface Props {
  onClose: () => void;
  onCreated: (profile: McProfileView) => void;
  notify: Notify;
}

const Soon = () => <em className="mc-soon">yakında</em>;

/** Two steps: the kind of profile, then where it comes from. */
export function NewProfileModal({ onClose, onCreated, notify }: Props) {
  const [step, setStep] = useState<1 | 2>(1);
  const [kind, setKind] = useState<Kind>("doki_client");
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [versions, setVersions] = useState<McVersionView[]>([]);
  const [mc, setMc] = useState("");
  const [optional, setOptional] = useState<OptionalView[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [loader, setLoader] = useState<Loader>("fabric");
  const [loaderVersions, setLoaderVersions] = useState<string[]>([]);
  const [loaderVersion, setLoaderVersion] = useState("");
  const [query, setQuery] = useState("");
  const [packs, setPacks] = useState<ModHit[]>([]);
  const [pack, setPack] = useState<ModHit | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Doki Client versions, or every release for a scratch profile.
  const needVersions = step === 2 && (kind === "doki_client" || origin === "scratch");
  useEffect(() => {
    if (!needVersions) return;
    let stale = false;
    mcVersions(kind)
      .then((v) => {
        if (stale) return;
        setVersions(v);
        setMc(kind === "custom" ? (v[0]?.mc ?? "") : "");
      })
      .catch((e) => notify(String(e)));
    return () => {
      stale = true;
    };
  }, [needVersions, kind, notify]);

  useEffect(() => {
    setChosen([]);
    setOptional([]);
    if (kind !== "doki_client" || !mc) return;
    let stale = false;
    mcOptionalMods(mc)
      .then((o) => !stale && setOptional(o))
      .catch((e) => notify(String(e)));
    return () => {
      stale = true;
    };
  }, [kind, mc, notify]);

  useEffect(() => {
    setLoaderVersions([]);
    setLoaderVersion("");
    if (origin !== "scratch" || !mc || loader === "vanilla") return;
    let stale = false;
    mcLoaderVersions(mc, loader)
      .then((v) => {
        if (stale) return;
        setLoaderVersions(v);
        setLoaderVersion(v[0] ?? ""); // the recommended one comes first
      })
      .catch((e) => notify(String(e)));
    return () => {
      stale = true;
    };
  }, [origin, mc, loader, notify]);

  const q = useDebounced(query.trim());
  useEffect(() => {
    if (origin !== "modrinth") return;
    let stale = false;
    mcSearchPacks(q, 0)
      .then((r) => !stale && setPacks(r))
      .catch((e) => !stale && notify(String(e)));
    return () => {
      stale = true;
    };
  }, [origin, q, notify]);

  async function chooseFile() {
    try {
      setFile(await pickFile("Modpack", ["mrpack"]));
    } catch (e) {
      notify(String(e));
    }
  }

  function request(): CreateReq | null {
    if (kind === "doki_client") return mc ? { name: "", kind, source: "doki", mc, optional_mods: chosen } : null;
    if (origin === "modrinth") return pack ? { name: "", kind, source: "modrinth_pack", pack_project_id: pack.project_id } : null;
    if (origin === "file") return file ? { name: "", kind, source: "mrpack", mrpack_path: file } : null;
    if (origin === "scratch" && mc && (loader === "vanilla" || loaderVersion))
      return { name: name.trim(), kind, source: "scratch", mc, loader, ...(loader === "vanilla" ? {} : { loader_version: loaderVersion }) };
    return null;
  }
  const req = request();

  const verBtn = (v: McVersionView) => (
    <button key={v.mc} className={`mc-ver${v.mc === mc ? " on" : ""}`} aria-pressed={v.mc === mc} onClick={() => setMc(v.mc)}>
      {v.mc}
      {!v.available && v.mc === mc && <em className="mc-soon">test edilmedi</em>}
    </button>
  );

  async function create() {
    if (!req) return;
    setCreating(true);
    try {
      onCreated(await mcCreate(req));
    } catch (e) {
      notify(String(e));
      setCreating(false);
    }
  }

  const types: [Kind | "rust", string, string][] = [
    ["doki_client", "Doki Client", "Hazır FPS + HUD paketi. Sürümü seç, oyna."],
    ["custom", "Özel", "Modpack içe aktar ya da kendi modlarınla sıfırdan kur."],
    ["rust", "Rust", "Rust motorlu Minecraft 26.3. Mod yok, ham FPS."],
  ];
  const origins: [Origin | "curseforge", string, string][] = [
    ["curseforge", "CurseForge", "modpack ara"],
    ["modrinth", "Modrinth", "modpack ara"],
    ["file", "Dosyadan", ".mrpack"],
    ["scratch", "Sıfırdan", "boş profil"],
  ];

  return (
    <div className="mc-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mc-modal" role="dialog" aria-modal="true" aria-labelledby="mc-new-title">
        <div className="mc-steps" aria-hidden>
          <span className="on" />
          <span className={step === 2 ? "on" : ""} />
        </div>
        <h1 id="mc-new-title">Yeni profil{step === 2 && ` · ${kind === "doki_client" ? "Doki Client" : "Özel"}`}</h1>
        <p className="mc-modal-sub">
          {step === 1 ? "Adım 1 · Ne tür bir profil?" : kind === "doki_client" ? "Adım 2 · Sürüm seç" : "Adım 2 · Nereden başlayalım?"}
        </p>

        {step === 1 && (
          <div className="mc-types">
            {types.map(([k, title, desc]) => (
              <button
                key={k}
                className={`mc-type${k === kind ? " on" : ""}`}
                disabled={k === "rust"}
                aria-pressed={k === kind}
                onClick={() => k !== "rust" && setKind(k)}
              >
                <i className={`mc-ic mc-art-${k === "doki_client" ? "doki" : k === "custom" ? "ozel" : "rust"}`} />
                <b>{title}{k === "rust" && <Soon />}</b>
                <span>{desc}</span>
              </button>
            ))}
          </div>
        )}

        {step === 2 && kind === "doki_client" && (
          <>
            <div className="mc-versions">
              {versions.some((v) => v.available) ? (
                versions.filter((v) => v.available).map(verBtn)
              ) : (
                <p className="mc-modal-sub">Henüz doğrulanmış sürüm yok, aşağıdan test edebilirsin.</p>
              )}
            </div>
            {versions.some((v) => !v.available) && (
              <details className="mc-untested">
                <summary>Test edilmemiş sürümler</summary>
                <p className="mc-warn">Bu sürümler henüz gerçek bir açılışla denenmedi; oyun açılmayabilir ya da çökebilir.</p>
                <div className="mc-versions">{versions.filter((v) => !v.available).map(verBtn)}</div>
              </details>
            )}
            {optional.length > 0 && (
              <fieldset className="mc-optional">
                <legend>İsteğe bağlı modlar</legend>
                {optional.map((o) => (
                  <label key={o.project_id}>
                    <input
                      type="checkbox"
                      checked={chosen.includes(o.project_id)}
                      onChange={(e) =>
                        setChosen((c) => (e.target.checked ? [...c, o.project_id] : c.filter((x) => x !== o.project_id)))
                      }
                    />
                    <span>
                      <b>{o.title}</b> {o.desc_tr}
                      <small>{o.license_note_tr}</small>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
          </>
        )}

        {step === 2 && kind === "custom" && (
          <>
            <div className="mc-sources">
              {origins.map(([o, title, sub]) => (
                <button
                  key={o}
                  className={`mc-source${o === origin ? " on" : ""}`}
                  disabled={o === "curseforge"}
                  aria-pressed={o === origin}
                  onClick={() => o !== "curseforge" && setOrigin(o)}
                >
                  <i className={`mc-ic mc-src-${o}`} />
                  <b>{title}</b>
                  <small>{sub}</small>
                  {o === "curseforge" && <Soon />}
                </button>
              ))}
            </div>

            {origin === "modrinth" && (
              <>
                <input
                  type="search"
                  className="search mc-search"
                  aria-label="Modpack ara"
                  placeholder="Modpack ara"
                  spellCheck={false}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <ul className="mc-hits mc-packs">
                  {packs.map((h) => (
                    <li key={h.project_id}>
                      <button className={h.project_id === pack?.project_id ? "on" : ""} aria-pressed={h.project_id === pack?.project_id} onClick={() => setPack(h)}>
                        <b>{h.title}</b>
                        <small>{h.description}</small>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}

            {origin === "file" && (
              <div className="field-row">
                <button className="btn" onClick={chooseFile}>Dosya seç</button>
                <span className="mc-file" title={file ?? undefined}>{file ?? "Dosya seçilmedi"}</span>
              </div>
            )}

            {origin === "scratch" && (
              <div className="mc-fields">
                <label>
                  <span>Ad</span>
                  <input className="input" value={name} maxLength={64} placeholder={mc ? `Minecraft ${mc}` : ""} onChange={(e) => setName(e.target.value)} />
                </label>
                <label>
                  <span>Minecraft</span>
                  <select className="input" value={mc} onChange={(e) => setMc(e.target.value)}>
                    {versions.map((v) => (
                      <option key={v.mc} value={v.mc}>{v.mc}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Yükleyici</span>
                  <select className="input" value={loader} onChange={(e) => setLoader(e.target.value as Loader)}>
                    {(Object.keys(LOADER_LABEL) as Loader[]).map((l) => (
                      <option key={l} value={l}>{LOADER_LABEL[l]}</option>
                    ))}
                  </select>
                </label>
                {loader !== "vanilla" && (
                  <label>
                    <span>Yükleyici sürümü</span>
                    <select className="input" value={loaderVersion} onChange={(e) => setLoaderVersion(e.target.value)}>
                      {loaderVersions.map((v) => (
                        <option key={v} value={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}
          </>
        )}

        <div className="mc-foot">
          {step === 1 ? (
            <>
              <button className="btn" onClick={onClose}>Vazgeç</button>
              <button className="btn-primary" onClick={() => setStep(2)}>İleri →</button>
            </>
          ) : (
            <>
              <button className="btn" onClick={() => { setStep(1); setOrigin(null); setMc(""); setVersions([]); }}>← Geri</button>
              <button className="btn-primary" disabled={!req || creating} onClick={create}>
                {creating ? "Oluşturuluyor…" : "Oluştur"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
