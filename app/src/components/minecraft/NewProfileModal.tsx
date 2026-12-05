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

const Soon = () => <em className="mc-soon">coming soon</em>;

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
      {!v.available && v.mc === mc && <em className="mc-soon">untested</em>}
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
    ["doki_client", "Doki Client", "Ready-made FPS + HUD pack. Pick a version and play."],
    ["custom", "Custom", "Import a modpack or build one from scratch with your own mods."],
    ["rust", "Rust", "Rust-engine Minecraft 26.3. No mods, raw FPS."],
  ];
  const origins: [Origin | "curseforge", string, string][] = [
    ["curseforge", "CurseForge", "search modpacks"],
    ["modrinth", "Modrinth", "search modpacks"],
    ["file", "From file", ".mrpack"],
    ["scratch", "From scratch", "empty profile"],
  ];

  return (
    <div className="mc-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mc-modal" role="dialog" aria-modal="true" aria-labelledby="mc-new-title">
        <div className="mc-steps" aria-hidden>
          <span className="on" />
          <span className={step === 2 ? "on" : ""} />
        </div>
        <h1 id="mc-new-title">New profile{step === 2 && ` · ${kind === "doki_client" ? "Doki Client" : "Custom"}`}</h1>
        <p className="mc-modal-sub">
          {step === 1 ? "Step 1 · What kind of profile?" : kind === "doki_client" ? "Step 2 · Pick a version" : "Step 2 · Where do we start?"}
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
                <p className="mc-modal-sub">No verified versions yet; you can test one below.</p>
              )}
            </div>
            {versions.some((v) => !v.available) && (
              <details className="mc-untested">
                <summary>Untested versions</summary>
                <p className="mc-warn">These versions haven't been tried with a real launch yet; the game may not start or may crash.</p>
                <div className="mc-versions">{versions.filter((v) => !v.available).map(verBtn)}</div>
              </details>
            )}
            {optional.length > 0 && (
              <fieldset className="mc-optional">
                <legend>Optional mods</legend>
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
                  aria-label="Search modpacks"
                  placeholder="Search modpacks"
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
                <button className="btn" onClick={chooseFile}>Choose file</button>
                <span className="mc-file" title={file ?? undefined}>{file ?? "No file chosen"}</span>
              </div>
            )}

            {origin === "scratch" && (
              <div className="mc-fields">
                <label>
                  <span>Name</span>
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
                  <span>Loader</span>
                  <select className="input" value={loader} onChange={(e) => setLoader(e.target.value as Loader)}>
                    {(Object.keys(LOADER_LABEL) as Loader[]).map((l) => (
                      <option key={l} value={l}>{LOADER_LABEL[l]}</option>
                    ))}
                  </select>
                </label>
                {loader !== "vanilla" && (
                  <label>
                    <span>Loader version</span>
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
              <button className="btn" onClick={onClose}>Cancel</button>
              <button className="btn-primary" onClick={() => setStep(2)}>Next →</button>
            </>
          ) : (
            <>
              <button className="btn" onClick={() => { setStep(1); setOrigin(null); setMc(""); setVersions([]); }}>← Back</button>
              <button className="btn-primary" disabled={!req || creating} onClick={create}>
                {creating ? "Creating…" : "Create"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
