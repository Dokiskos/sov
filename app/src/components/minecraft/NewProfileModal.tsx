import { useEffect, useState, type CSSProperties } from "react";
import {
  mcCreate,
  mcOfflineVersions,
  mcCfInstances,
  mcLoaderVersions,
  mcOptionalMods,
  type CatalogFilters,
  mcPackVersions,
  type VersionChoice,
  mcVersions,
  pickFile,
  LOADER_LABEL,
  type CfInstance,
  type CreateReq,
  type Loader,
  type McProfileView,
  type McVersionView,
  type ModHit,
  type OptionalView,
} from "../../api";
import type { Notify } from "../Toast";
import { AccountChoice } from "./AccountChoice";
import { Catalog, McIcon } from "./Catalog";
import { ORIGIN_LOGO } from "./ProfileStage";
import { versionLabel } from "./VersionPick";
import { OfflinePlayer, validPlayerName } from "./ProfileSettings";
import customArt from "../../assets/art/custom.svg";
import rustArt from "../../assets/art/rust.svg";
import sovereignArt from "../../assets/art/sovereign.svg";
import { t } from "../../i18n";

/** Our own pictures for the three kinds of profile. */
const KIND_ART = { doki_client: sovereignArt, custom: customArt, rust: rustArt };

type Kind = "doki_client" | "custom";
type Origin = "curseforge" | "modrinth" | "file" | "scratch" | "offline";

interface Props {
  onClose: () => void;
  browsePacks?: boolean;
  onCreated: (profile: McProfileView) => void;
  notify: Notify;
}

const Soon = () => <em className="mc-soon">{t("coming soon")}</em>;

/** Two steps: the kind of profile, then where it comes from. */
export function NewProfileModal({ onClose, onCreated, notify, browsePacks }: Props) {
  const [step, setStep] = useState<1 | 2>(1);
  const [kind, setKind] = useState<Kind>("doki_client");
  const [origin, setOrigin] = useState<Origin | null>(browsePacks ? "modrinth" : null);
  const [versions, setVersions] = useState<McVersionView[]>([]);
  const [mc, setMc] = useState("");
  const [optional, setOptional] = useState<OptionalView[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [player, setPlayer] = useState("");
  const [localVersions, setLocalVersions] = useState<[string, string | null][] | null>(null);
  const [localIndex, setLocalIndex] = useState(0);
  const [loader, setLoader] = useState<Loader>("fabric");
  const [loaderVersions, setLoaderVersions] = useState<string[]>([]);
  const [loaderVersion, setLoaderVersion] = useState("");
  const [file, setFile] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [cfList, setCfList] = useState<CfInstance[] | null>(null);
  const [cf, setCf] = useState<CfInstance | null>(null);


  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector("dialog[open]") && !creating && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, creating]);

  useEffect(() => {
    if (origin !== "offline" || localVersions) return;
    mcOfflineVersions().then(setLocalVersions).catch((e) => {
      setLocalVersions([]);
      notify(t(String(e)));
    });
  }, [origin, localVersions, notify]);

  // SOV versions, or every release for a scratch profile.
  const needVersions = origin !== "offline" && step === 2 && (kind === "doki_client" || origin === "scratch");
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

  useEffect(() => {
    if (origin !== "curseforge" || cfList) return;
    mcCfInstances()
      .then(setCfList)
      .catch((e) => notify(String(e)));
  }, [origin, cfList, notify]);

  async function chooseFile() {
    try {
      setFile(await pickFile("Modpack", ["mrpack"]));
    } catch (e) {
      notify(String(e));
    }
  }

  function request(): CreateReq | null {
    if (origin === "offline") {
      const version = localVersions?.[localIndex];
      if (!version || !validPlayerName(player)) return null;
      const [mc, fabric] = version;
      return { name: player + " · " + mc, kind: "custom", source: "scratch", mc, offline_name: player,
        loader: fabric ? "fabric" : "vanilla", loader_version: fabric ?? undefined };
    }
    if (kind === "doki_client") return mc ? { name: "", kind, source: "doki", mc, optional_mods: chosen } : null;
    if (origin === "file") return file ? { name: "", kind, source: "mrpack", mrpack_path: file } : null;
    if (origin === "curseforge") return cf ? { name: "", kind, source: "curseforge", cf_instance: cf.dir } : null;
    if (origin === "scratch" && mc && (loader === "vanilla" || loaderVersion))
      return { name: name.trim(), kind, source: "scratch", mc, loader, ...(loader === "vanilla" ? {} : { loader_version: loaderVersion }) };
    return null;
  }
  const req = request();
  const offline = origin === "offline";

  const verBtn = (v: McVersionView) => (
    <button key={v.mc} className={`mc-ver${v.mc === mc ? " on" : ""}`} aria-pressed={v.mc === mc} onClick={() => setMc(v.mc)}>
      {v.mc}
      {!v.available && v.mc === mc && <em className="mc-soon">{t("untested")}</em>}
    </button>
  );

  async function create() {
    if (!req) return;
    setCreating(true);
    try {
      onCreated(await mcCreate(req));
    } catch (e) {
      notify(t(String(e)));
      setCreating(false);
    }
  }

  const types: [Kind | "rust", string][] = [
    ["doki_client", "SOV"],
    ["custom", t("Custom")],
    ["rust", "Rust"],
  ];
  const origins: [Origin, string][] = [
    ["curseforge", "CurseForge"],
    ["modrinth", "Modrinth"],
    ["file", t("From file")],
    ["scratch", t("From scratch")],
  ];

  if (origin === "modrinth") {
    const back = () => { if (!creating) browsePacks ? onClose() : setOrigin(null); };
    return <div className="mc-backdrop">
      <div className="cat-packs" role="dialog" aria-modal="true" aria-label={t("Modpacks")}>
        <div className="cat-top">
          <button className="cat-back" aria-label={t("Back")} onClick={back}><McIcon name="back" /></button>
          <h1>{t("Modpacks")}</h1>
          <span className="cat-provider"><svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d={ORIGIN_LOGO.modrinth} /></svg>Modrinth</span>
          <button className="mc-x" aria-label={t("Close")} disabled={creating} onClick={onClose}>×</button>
        </div>
        <Catalog kind="modpack" title={t("Modpacks")} busy={creating} details={(hit, _, filters) =>
          <PackInstall hit={hit} filters={filters} creating={creating} install={async (version) => {
            setCreating(true);
            try {
              onCreated(await mcCreate({ name: "", kind: "custom", source: "modrinth_pack", pack_project_id: hit.project_id, pack_version_id: version }));
            } finally { setCreating(false); }
          }} />
        } />
      </div>
    </div>;
  }

  return (
    <div className="mc-backdrop" onPointerDown={(e) => e.target === e.currentTarget && !creating && onClose()}>
      <div className="mc-modal" role="dialog" aria-modal="true" aria-labelledby="mc-new-title">
        <div className="mc-steps" aria-hidden hidden={offline}>
          <span className="on" />
          <span className={step === 2 ? "on" : ""} />
        </div>
        <h1 id="mc-new-title">{t("New profile")}{!offline && step === 2 && ` · ${kind === "doki_client" ? "SOV" : t("Custom")}`}</h1>

        {step === 1 && <AccountChoice offline={offline} onChange={(local) => setOrigin(local ? "offline" : null)} />}
        {step === 1 && !offline && (
          <div className="mc-types">
            {types.map(([k, title]) => (
              <button
                key={k}
                className={`mc-type${k === kind ? " on" : ""}`}
                disabled={k === "rust"}
                aria-label={title}
                aria-pressed={k === kind}
                onClick={() => k !== "rust" && setKind(k)}
              >
                <span className={`mc-type-pic mc-art-${k === "doki_client" ? "doki" : k === "custom" ? "ozel" : "rust"}`}>
                  <img src={KIND_ART[k]} alt="" />
                </span>
                <b>{title}{k === "rust" && <Soon />}</b>
                <span>{t(k === "custom" ? "Choose a loader or import a pack" : k === "rust" ? "New engine in development" : "Performance mods and ready-to-play presets")}</span>
              </button>
            ))}
          </div>
        )}

        {step === 1 && !offline && <p className="mc-account-hint">{t("At launch, select this installation in Minecraft Launcher and use your licensed Microsoft account.")}</p>}
        {step === 2 && kind === "doki_client" && (
          <>
            <div className="mc-versions">
              {versions.some((v) => v.available) ? (
                versions.filter((v) => v.available).map(verBtn)
              ) : (
                <p className="mc-modal-sub">{t("No verified versions")}</p>
              )}
            </div>
            {versions.some((v) => !v.available) && (
              <details className="mc-untested">
                <summary>{t("Untested versions")}</summary>
                <p className="mc-warn">{t("These versions haven't been tried with a real launch yet; the game may not start or may crash.")}</p>
                <div className="mc-versions">{versions.filter((v) => !v.available).map(verBtn)}</div>
              </details>
            )}
            {optional.length > 0 && (
              <fieldset className="mc-optional">
                <legend>{t("Optional mods")}</legend>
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

        {offline && (
          <>
            <div className="mc-fields">
              <OfflinePlayer name={player} onChange={setPlayer} />
              <label>
                <span>{t("Installed version")}</span>
                <select className="input" disabled={!localVersions?.length} value={localIndex} onChange={(e) => setLocalIndex(Number(e.target.value))}>
                  {localVersions?.map(([version, fabric], i) => (
                    <option key={i} value={i}>{version} · {fabric ? "Fabric " + fabric : "Vanilla"}</option>
                  ))}
                </select>
              </label>
            </div>
            <p className="mc-account-hint">{!localVersions ? t("Loading…") : localVersions.length
              ? t("Play solo or join servers that allow offline profiles. Verified servers and Realms require Microsoft sign-in.")
              : t("No installed versions found. Start Vanilla or Fabric 1.19+ in the official launcher first.")}</p>
          </>
        )}

        {step === 2 && kind === "custom" && (
          <>
            <div className="mc-sources">
              {origins.map(([o, title]) => (
                <button
                  key={o}
                  className={`mc-source${o === origin ? " on" : ""}`}
                  aria-pressed={o === origin}
                  disabled={creating}
                  onClick={() => setOrigin(o)}
                >
                  <i className={`mc-ic mc-src-${o}`}>
                    {o === "modrinth" || o === "curseforge"
                      ? <svg aria-hidden width="21" height="21" viewBox="0 0 24 24" fill="currentColor"><path d={ORIGIN_LOGO[o]} /></svg>
                      : <McIcon name={o === "scratch" ? "add" : o} />}
                  </i>
                  <b>{title}</b>
                </button>
              ))}
            </div>

            {origin === "curseforge" && (
              <ul className="mc-cards mc-pack-cards">
                {cfList?.length === 0 && <p className="mc-modal-sub">{t("No CurseForge instances found")}</p>}
                {cfList?.map((i, n) => {
                  const on = i.dir === cf?.dir;
                  return (
                    <li key={i.dir} className={`mc-card${on ? " on" : ""}`} style={{ "--i": Math.min(n, 20) } as CSSProperties}>
                      <button className="mc-pick" aria-pressed={on} onClick={() => setCf(i)}>
                        <div className="mc-card-banner">{i.thumb && <img src={i.thumb} alt="" loading="lazy" className="blur" />}</div>
                        <div className="mc-card-body">
                          {i.thumb ? <img className="mc-card-icon" src={i.thumb} alt="" loading="lazy" /> : <span className="mc-card-icon" />}
                          <b className="mc-card-title" title={i.name}>{i.name}</b>
                          <small className="mc-card-meta">
                            {LOADER_LABEL[i.loader]} · {i.mc} · {i.mods} mods
                          </small>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {origin === "file" && (
              <div className="field-row">
                <button className="btn" onClick={chooseFile}>{t("Choose file")}</button>
                <span className="mc-file" title={file ?? undefined}>{file ?? t("No file chosen")}</span>
              </div>
            )}

            {origin === "scratch" && (
              <div className="mc-fields">
                <label>
                  <span>{t("Name")}</span>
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
                  <span>{t("Loader")}</span>
                  <select className="input" value={loader} onChange={(e) => setLoader(e.target.value as Loader)}>
                    {(Object.keys(LOADER_LABEL) as Loader[]).map((l) => (
                      <option key={l} value={l}>{LOADER_LABEL[l]}</option>
                    ))}
                  </select>
                </label>
                {loader !== "vanilla" && (
                  <label>
                    <span>{t("Loader version")}</span>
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
          {offline ? (
            <>
              <button className="btn" disabled={creating} onClick={onClose}>{t("Cancel")}</button>
              <button className="btn-primary" disabled={!req || creating} onClick={create}>{creating ? t("Creating…") : t("Create")}</button>
            </>
          ) : step === 1 ? (
            <>
              <button className="btn" onClick={onClose}>{t("Cancel")}</button>
              <button className="btn-primary" onClick={() => setStep(2)}>{t("Next →")}</button>
            </>
          ) : (
            <>
              <button className="btn" disabled={creating} onClick={() => { setStep(1); setOrigin(null); setMc(""); setVersions([]); }}>{t("← Back")}</button>
              <button className="btn-primary" disabled={!req || creating} onClick={create}>
                {creating ? t("Creating…") : t("Create")}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function PackInstall({ hit, filters, creating, install }: {
  hit: ModHit; filters: CatalogFilters; creating: boolean; install: (version: string) => Promise<void>;
}) {
  const [versions, setVersions] = useState<VersionChoice[] | null>(null);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let stale = false;
    mcPackVersions(hit.project_id).then((all) => {
      if (stale) return;
      const valid = all.filter((v) => (!filters.loader || v.loaders.includes(filters.loader)) &&
        (!filters.version || v.game_versions.includes(filters.version)));
      setVersions(valid);
      setSelected(valid[0]?.id ?? "");
    }).catch((e) => { if (!stale) { setError(String(e)); setVersions([]); } });
    return () => { stale = true; };
  }, [hit.project_id, filters]);
  return <>
    <label className="mc-pack-version">
      <span>{t("{pack} version", { pack: hit.title })}</span>
      <select className="input" value={selected} disabled={creating || !versions?.length} onChange={(e) => setSelected(e.target.value)}>
        {!versions ? <option value="">{t("Loading versions…")}</option>
          : !versions.length ? <option value="">{t("No versions found")}</option>
          : versions.map((v, i) => <option key={v.id} value={v.id}>{versionLabel(v)}{!i && ` (${t("newest")})`}</option>)}
      </select>
    </label>
    {error && <p className="mc-warn" role="alert">{t(error)}</p>}
    <div className="cat-create">
      <small>{t("Installs as a new Microsoft profile")}</small>
      <button className="btn-primary" disabled={!selected || creating} onClick={() => { setError(""); install(selected).catch((e) => setError(String(e))); }}>
        {creating ? t("Creating…") : t("Create")}
      </button>
    </div>
  </>;
}
