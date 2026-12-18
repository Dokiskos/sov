import { useEffect, useState, type CSSProperties } from "react";
import {
  mcCreate,
  mcOfflineReleases,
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
  type OfflineReleases,
  type OptionalView,
} from "../../api";
import type { Notify } from "../Toast";
import { Catalog, McIcon } from "./Catalog";
import { ORIGIN_LOGO } from "./ProfileStage";
import { versionLabel } from "./VersionPick";
import customArt from "../../assets/art/custom.svg";
import rustArt from "../../assets/art/rust.svg";
import sovereignArt from "../../assets/art/sovereign.svg";
import { t } from "../../i18n";

/** Our own pictures for the three kinds of profile. */
const KIND_ART = { doki_client: sovereignArt, custom: customArt, rust: rustArt };

type Kind = "doki_client" | "custom";
type Origin = "curseforge" | "modrinth" | "file" | "scratch";

interface Props {
  /** the global offline name; with one, "From scratch" lists every release for Vanilla/Fabric */
  player?: string | null;
  onClose: () => void;
  browsePacks?: boolean;
  onCreated: (profile: McProfileView) => void;
  notify: Notify;
}

/** Fabric needs Minecraft 1.14 or newer ("1.x" releases only; snapshots never match). */
const preFabric = (mc: string) => /^1\.\d+(\.\d+)?$/.test(mc) && Number(mc.split(".")[1]) < 14;

const Soon =() => <em className="mc-soon">{t("coming soon")}</em>;

/** Two steps: the kind of profile, then where it comes from. */
export function NewProfileModal({ onClose, onCreated, notify, browsePacks, player }: Props) {
  const [step, setStep] = useState<1 | 2>(1);
  const [kind, setKind] = useState<Kind>("doki_client");
  const [origin, setOrigin] = useState<Origin | null>(browsePacks ? "modrinth" : null);
  const [versions, setVersions] = useState<McVersionView[]>([]);
  const [mc, setMc] = useState("");
  const [optional, setOptional] = useState<OptionalView[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [loader, setLoader] = useState<Loader>(player ? "vanilla" : "fabric");
  const [fallback, setFallback] = useState<OfflineReleases | null>(null); // set when the release list is not live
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

  // SOV versions, or every release for a scratch profile (offline: every stable release, cached without a connection).
  const needVersions = step === 2 && (kind === "doki_client" || origin === "scratch");
  const everyRelease = kind === "custom" && !!player;
  useEffect(() => {
    if (!needVersions) return;
    let stale = false;
    (everyRelease
      ? mcOfflineReleases().then((r) => {
          if (!stale) setFallback(r.source === "live" ? null : r);
          return r.versions.map((mc) => ({ mc, available: true }));
        })
      : mcVersions(kind))
      .then((v) => {
        if (stale) return;
        setVersions(v);
        setMc(kind === "custom" ? (v[0]?.mc ?? "") : "");
      })
      .catch((e) => notify(t(String(e))));
    return () => {
      stale = true;
    };
  }, [needVersions, everyRelease, kind, notify]);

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
    const onDisk = fallback?.installed.filter((i) => i.mc === mc && i.loader_version).map((i) => i.loader_version!) ?? [];
    // Without a manifest the installed Fabric loaders are all that can be offered (no network call needed).
    (fallback?.source === "installed" ? Promise.resolve(onDisk) : mcLoaderVersions(mc, loader).catch((e) => {
      if (!onDisk.length) throw e;
      return onDisk;
    }))
      .then((v) => {
        if (stale) return;
        setLoaderVersions(v);
        setLoaderVersion(v[0] ?? ""); // the recommended one comes first
      })
      .catch((e) => notify(String(e)));
    return () => {
      stale = true;
    };
  }, [origin, mc, loader, fallback, notify]);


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
    if (kind === "doki_client") return mc ? { name: "", kind, source: "doki", mc, optional_mods: chosen } : null;
    if (origin === "file") return file ? { name: "", kind, source: "mrpack", mrpack_path: file } : null;
    if (origin === "curseforge") return cf ? { name: "", kind, source: "curseforge", cf_instance: cf.dir } : null;
    if (origin === "scratch" && mc && (loader === "vanilla" || loaderVersion))
      return { name: name.trim(), kind, source: "scratch", mc, loader, ...(loader === "vanilla" ? {} : { loader_version: loaderVersion }) };
    return null;
  }
  const req = request();
  const loaders = (Object.keys(LOADER_LABEL) as Loader[]).filter((l) => !player || l === "vanilla" || l === "fabric");
  // With only installed versions, a loader is offered when this Minecraft version has it on disk.
  const loaderOff = (l: Loader) => ((l === "fabric" || l === "quilt") && preFabric(mc)) ||
    (fallback?.source === "installed" && !fallback.installed.some((i) => i.mc === mc && (l === "fabric" ? i.loader_version : !i.loader_version)));
  // A disabled loader (Fabric before 1.14, or not installed) falls back to one that works.
  useEffect(() => {
    if (!loaderOff(loader)) return;
    const next = (["vanilla", ...loaders] as Loader[]).find((l) => !loaderOff(l));
    if (next) setLoader(next);
  });
  const offlineNote =!everyRelease || !fallback ? null
    : fallback.versions.length === 0
      ? t("No versions are available offline. Connect to the internet once, or start a Vanilla or Fabric version in the official launcher, then try again.")
      : fallback.source === "cache"
        ? t("Mojang's version list could not be reached. Showing the last saved list; versions that are not installed need a connection.")
        : t("Mojang's version list could not be reached. Showing only the versions installed on this PC.");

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
      <div className="mc-modal mc-wizard" role="dialog" aria-modal="true" aria-labelledby="mc-new-title" onKeyDown={(e) => {
        // Enter moves on / creates, unless it already means something to the focused control.
        if (e.key !== "Enter" || creating || e.defaultPrevented || (e.target as HTMLElement).closest("button, select, summary, textarea, a")) return;
        if (step === 1) setStep(2); else if (req) void create();
      }}>
        <ol className="mc-steps" aria-label={t("Steps")}>
          {[t("Profile type"), kind === "doki_client" ? t("Version") : t("Source")].map((name, i) => (
            <li key={name} className={step === i + 1 ? "on" : step > i + 1 ? "done" : ""} aria-current={step === i + 1 ? "step" : undefined}>
              <i aria-hidden>{step > i + 1 ? "✓" : i + 1}</i>{name}
            </li>
          ))}
        </ol>
        <h1 id="mc-new-title">{t("New profile")}{step === 2 && ` · ${kind === "doki_client" ? "SOV" : t("Custom")}`}</h1>

        {step === 1 && (
          <div className="mc-types" onKeyDown={(e) => {
            const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
            if (!dir) return;
            const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
            all[(all.indexOf(document.activeElement as HTMLButtonElement) + dir + all.length) % all.length]?.focus();
            e.preventDefault();
          }}>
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
                  {k === kind && <i className="mc-type-check" aria-hidden>✓</i>}
                </span>
                <b>{title}{k === "rust" && <Soon />}</b>
                <span>{t(k === "custom" ? "Choose a loader or import a pack" : k === "rust" ? "New engine in development" : "Performance mods and ready-to-play presets")}</span>
              </button>
            ))}
          </div>
        )}

        {step === 1 && <p className="mc-account-hint">{player
          ? t("Offline: Vanilla and Fabric profiles play with {name}. Missing game files download on the first launch.", { name: player })
          : t("At launch, select this installation in Minecraft Launcher and use your licensed Microsoft account.")}</p>}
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

            {origin === "scratch" && offlineNote && <p className="mc-warn" role="status">{offlineNote}</p>}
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
                    {loaders.map((l) => (
                      <option key={l} value={l} disabled={loaderOff(l)}>{LOADER_LABEL[l]}</option>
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
          {step === 1 ? (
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
