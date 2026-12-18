import { ProfileArt } from "./ProfileStage";
import { useEffect, useState, useCallback } from "react";
import {
  LOADER_LABEL,
  mcOpenFolder,
  mcAddMod,
  mcCheckMods,
  type ModReport,
  mcAddPack,
  mcListMods,
  mcListPacks,
  mcModDetails,
  mcModVersions,
  mcRemoveMod,
  mcRemovePack,
  mcToggleMod,
  type ContentKind,
  type McProfileView,
  type ModDetail,
  type ModEntry,
  type ModHit,
  type PackEntry,
} from "../../api";
import type { Notify } from "../Toast";
import { t } from "../../i18n";
import { Catalog, McIcon, ProjectDialog, ProjectIcon } from "./Catalog";
import { Stability, VersionList } from "./VersionPick";
import { ModCollections } from "./CollectionDialog";
import { ShareProfile } from "./McSync";
import "./content.css";

/** `value` once it has stopped changing for `ms` (search boxes). */
export function useDebounced<T>(value: T, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/** "sodium-fabric-0.6.jar" -> "sodium-fabric-0.6" (the index keeps no titles). */
export const modName = (m: ModEntry) => m.file_name.replace(/\.jar(\.disabled)?$/i, "");

const KINDS: { kind: ContentKind; label: string }[] = [
  { kind: "mod", label: t("Mods") },
  { kind: "resourcepack", label: t("Resource packs") },
  { kind: "shader", label: t("Shaders") },
];

interface Props {
  profile: McProfileView;
  /** This profile's game is open: its mod files are in use, so changes are locked. */
  running: boolean;
  notify: Notify;
  /** the mod list changed (mod count on the profile) */
  onChange: () => void;
  onPacks?: () => void;
  onBack?: () => void;
}

export function ModsPanel({ profile, running, notify, onChange, onBack, onPacks }: Props) {
  const id = profile.id;
  const vanilla = profile.loader === "vanilla";
  const [pick, setKind] = useState<ContentKind>("mod");
  const kind: ContentKind = vanilla && pick === "mod" ? "resourcepack" : pick; // a vanilla profile has no mods
  const [mods, setMods] = useState<ModEntry[]>([]);
  const [packs, setPacks] = useState<PackEntry[]>([]);
  const [details, setDetails] = useState<Map<string, ModDetail>>(new Map());
  const [versionsOf, setVersionsOf] = useState<string | null>(null); // project id whose version list is open
  const [busy, setBusy] = useState<string | null>(null);
  const [report, setReport] = useState<ModReport | null>(null);
  const [filter, setFilter] = useState("");
  const [collections, setCollections] = useState(false);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    let stale = false;
    if (mods.length) mcModDetails(id)
      .then((d) => { if (!stale) setDetails(new Map(d.map((x) => [x.project_id, x]))); })
      .catch(() => {}); // Offline, keep file names.
    return () => { stale = true; };
  }, [id, mods]);

  const refresh = useCallback(() => {
    mcListMods(id).then(setMods).catch((e) => notify(String(e)));
    mcListPacks(id).then(setPacks).catch((e) => notify(String(e)));
  }, [id, notify]);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    if (busy || report) return;
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh, busy, report]);

  async function change<T>(projectId: string, run: () => Promise<T>, done: (r: T) => void) {
    setBusy(projectId);
    try {
      done(await run());
    } catch (e) {
      setReport(null);
      notify(String(e));
    } finally {
      setBusy(null);
    }
  }
  const changeMods = (projectId: string, run: () => Promise<ModEntry[]>) =>
    change(projectId, run, (r) => {
      setReport(null);
      setMods(r);
      onChange();
    });

  const isMods = kind === "mod";
  const label = KINDS.find((k) => k.kind === kind)!.label;
  const shownPacks = packs.filter((p) => p.kind === kind);
  const installed = new Set(isMods ? mods.map((m) => m.project_id) : shownPacks.map((p) => p.project_id));
  // Mod jars are in use while the game runs; packs are only read, but a busy change still locks.
  const locked = (isMods && running) || busy !== null;

  useEffect(() => {
    const back = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy && !document.querySelector('dialog[open], .mc-modal') && !(e.target instanceof HTMLInputElement)) onBack?.();
    };
    window.addEventListener("keydown", back);
    return () => window.removeEventListener("keydown", back);
  }, [busy, onBack]);

  const matches = (name: string) => name.toLowerCase().includes(filter.toLowerCase().trim());
  const listed = isMods
    ? mods.filter((m) => matches((details.get(m.project_id)?.title ?? "") + " " + m.file_name))
    : shownPacks.filter((p) => matches(p.title + " " + p.file_name));
  const projectName = (project: string) => details.get(project)?.title ?? mods.find((m) => m.project_id === project)?.file_name ?? project;
  const current = mods.find((m) => m.project_id === versionsOf);

  function add(hit: ModHit) {
    if (isMods) return changeMods(hit.project_id, () => mcAddMod(id, hit.project_id));
    return change(hit.project_id, () => mcAddPack(id, kind, hit.project_id, hit.title), setPacks);
  }

  function install(hit: ModHit) {
    const have = installed.has(hit.project_id);
    return <button className="cat-install" disabled={have || locked} onClick={() => add(hit)}>
      <McIcon name={have ? "check" : "add"} />
      {have ? t("Installed") : busy === hit.project_id ? t("Adding…") : t("Add")}
    </button>;
  }

  function versions(projectId: string, close: () => void) {
    return <VersionList load={() => mcModVersions(id, projectId)}
      current={mods.find((m) => m.project_id === projectId)?.version_id}
      disabled={locked || mods.some((m) => m.project_id === projectId && m.bundled)}
      onPick={(v) => { close(); changeMods(projectId, () => mcAddMod(id, projectId, v.id)); }} />;
  }

  return <div className="cat-workspace cp">
    <div className="cp-head">
      <button className="cat-back" disabled={!!busy} onClick={onBack} aria-label={t("Back")}><McIcon name="back" /></button>
      <h1>{t("Content management")}</h1>
      <ProfileArt profile={profile} className="mc-stage-art" />
      {onPacks && <button className="btn" disabled={!!busy} onClick={onPacks}>{t("Browse modpacks")}</button>}
    </div>

    <div className="cat-split">
      <section className="cat-local">
        <div className="cp-profile">
          <span aria-hidden><McIcon name="modpack" /></span>
          <div className="cat-context"><b>{profile.name}</b><small>{LOADER_LABEL[profile.loader]} · {profile.mc_version}</small></div>
        </div>
        <div className="cat-local-title">
          <h3>{t("Installed")} <span>{installed.size}</span></h3>
          <button title={t("Open folder")} onClick={() => mcOpenFolder(id, kind).catch((e) => notify(String(e)))}><McIcon name="folder" /></button>
        </div>
        {isMods && running && <p className="field-help">{t("Close the game to change mods.")}</p>}
        {isMods && mods.some((m) => m.enabled) && <button className="btn mc-check" disabled={!!busy}
          onClick={() => change("check", () => mcCheckMods(id), setReport)}>
          <McIcon name="version" />{busy === "check" ? t("Checking…") : t("Check mods")}
        </button>}
        {isMods && <button className="btn mc-check" disabled={!!busy} onClick={() => setCollections(true)}>
          <McIcon name="modpack" />{t("Collections")}
        </button>}
        <button className="btn mc-check" disabled={!!busy} onClick={() => setSharing(true)}>
          <McIcon name="share" />{t("Share with friends")}
        </button>
        <label className="cp-search"><McIcon name="search" />
          <input type="search" aria-label={t("Filter installed")} placeholder={t("Filter installed")} value={filter} onChange={(e) => setFilter(e.target.value)} />
        </label>
        <ul className="cat-owned" key={kind}>
          {listed.map((m) => {
            const mod = "enabled" in m ? m : null;
            const d = mod ? details.get(m.project_id) : null;
            const name = "title" in m ? m.title : d?.title || modName(m);
            return <li key={m.project_id} className={mod && !mod.enabled ? "off" : ""}>
              <ProjectIcon name={name} src={d?.icon_url} />
              <span className="mc-mod-name" title={m.file_name}><b>{name}</b>
                {d && <small>{d.version_number}<Stability type={d.version_type} /></small>}
              </span>
              {mod?.bundled ? <span className="mc-badge">SOV</span> : <>
                {mod && <button title={t("Change version")} disabled={locked} onClick={() => setVersionsOf(m.project_id)}><McIcon name="version" /></button>}
                <button aria-label={t("Remove {name}", { name })} title={t("Remove")} disabled={locked}
                  onClick={() => mod ? changeMods(m.project_id, () => mcRemoveMod(id, m.project_id))
                    : change(m.project_id, () => mcRemovePack(id, m.project_id), setPacks)}><McIcon name="remove" /></button>
              </>}
              {mod && <input type="checkbox" role="switch" className="switch" aria-label={name} checked={mod.enabled} disabled={locked}
                onChange={(e) => { const on = e.target.checked; changeMods(m.project_id, () => mcToggleMod(id, m.project_id, on)); }} />}
            </li>;
          })}
        </ul>
        {!listed.length && <div className="cat-message"><McIcon name={kind} />{installed.size ? t("No matches") : t("Nothing installed yet")}</div>}
      </section>
      <div className="cp-main">
        <div className="cp-tabs">
          <div role="radiogroup" aria-label={t("Content")}>
            {KINDS.filter((k) => !(vanilla && k.kind === "mod")).map((k) => (
              <button key={k.kind} role="radio" aria-checked={kind === k.kind} disabled={!!busy}
                onClick={() => { setKind(k.kind); setFilter(""); }}>
                <McIcon name={k.kind} />{k.label}
              </button>
            ))}
          </div>
          <span className="cp-provider"><McIcon name="world" />Modrinth</span>
        </div>
        <Catalog id={id} title={label} kind={kind} key={kind} tiles installed={installed} actions={(h, show) => <>
          {install(h)}
          {isMods && !installed.has(h.project_id) && <button className="cat-version" aria-label={t("Pick a version of {name}", { name: h.title })} title={t("Pick a version")} onClick={show}><McIcon name="version" /></button>}
        </>} details={(h, close) => isMods ? versions(h.project_id, close) : install(h)} />
      </div>
    </div>
    {report && <ProjectDialog title={t("Check mods")} close={() => setReport(null)}>
      <p>{t("Checks enabled Modrinth mods for stable updates and declared dependencies.")}</p>
      {!report.warnings.length && !report.updates.length && <p>{t("No updates or compatibility warnings found.")}</p>}
      {report.warnings.map((w, i) => <div className="mc-warn" key={i}><b>{projectName(w.project)}</b> · {t({
        unknown: "Metadata unavailable", unsupported: "Not listed for this version or loader",
        required: "Requires {mod} (missing, disabled or wrong version)", incompatible: "Conflicts with {mod}",
      }[w.kind], { mod: projectName(w.related) })}</div>)}
      {report.updates.map((u) => <div className="cat-create" key={u.project}>
        <div><b>{projectName(u.project)}</b><br /><small>{details.get(u.project)?.version_number} → {u.number}</small></div>
        <button className="btn-primary" disabled={locked} onClick={() => changeMods(u.project, () => mcAddMod(id, u.project, u.version))}>
          {busy === u.project ? t("Updating…") : t("Update")}
        </button>
      </div>)}
    </ProjectDialog>}
    {collections && <ProjectDialog title={t("Mod collections")} close={() => setCollections(false)}>
      <ModCollections profile={profile} mods={mods} running={running} notify={notify} titleOf={projectName}
        onApplied={() => { refresh(); onChange(); }} />
    </ProjectDialog>}
    {sharing && <ProjectDialog title={t("Share {name}", { name: profile.name })} close={() => setSharing(false)}>
      <ShareProfile profile={profile} notify={notify} />
    </ProjectDialog>}
    {current && <ProjectDialog title={details.get(current.project_id)?.title ?? modName(current)} close={() => setVersionsOf(null)}>
      {versions(current.project_id, () => setVersionsOf(null))}
    </ProjectDialog>}
  </div>;
}
