import { useState } from "react";
import { LOADER_LABEL, mcAddMod, mcCheckMods, mcToggleMod, type McProfileView, type ModEntry } from "../../api";
import type { Notify } from "../Toast";
import { t } from "../../i18n";
import {
  MAX_CODE, MAX_COLLECTIONS, MAX_NAME, applySteps, blocker, cleanName, decodeCode, encodeCode, fromProfile, loadCollections,
  plan, saveCollections, savable, type Blocker, type Collection, type CodeError,
} from "./collectionCode";

const BLOCK: Record<Blocker, string> = {
  unsupported: "This profile type does not support mod collections.",
  vanilla: "Vanilla profiles have no mods.",
  loader: "Built for another loader than this profile.",
  mc: "Built for another Minecraft version than this profile.",
};
const CODE_ERR: Record<CodeError, string> = {
  empty: "Paste a share code first.",
  long: "This code is too long.",
  format: "This is not a valid share code.",
  version: "This code is from a newer or unknown version.",
  content: "This code has invalid or too many mods.",
};

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

interface Props {
  profile: McProfileView;
  mods: ModEntry[];
  running: boolean;
  notify: Notify;
  titleOf: (project: string) => string;
  /** mods were installed: reload the list */
  onApplied: () => void;
}

export function ModCollections({ profile, mods, running, notify, titleOf, onApplied }: Props) {
  const [list, setList] = useState(loadCollections);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<CodeError | null>(null);
  const [target, setTarget] = useState<Collection | null>(null); // the collection being previewed
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ done: number; failed: { project_id: string; error: string }[]; warnings: number } | null>(null);

  const mine = savable(mods);
  const block = target ? blocker(profile, target) : null;
  const steps = target ? plan(mods, target) : [];
  const todo = steps.filter((s) => s.action === "add" || s.action === "change" || s.action === "enable");
  const label = (id: string, c: Collection) => c.mods.find((m) => m.project_id === id)?.title || titleOf(id);

  function commit(next: Collection[]) {
    if (saveCollections(next)) setList(next);
    else notify(t("Could not save the collection."));
  }

  function save(c: Collection | null) {
    if (!c) return notify(t("Nothing to save: no enabled Modrinth mods."));
    if (list.length >= MAX_COLLECTIONS) return notify(t("Too many collections. Delete one first."));
    commit([...list, c]);
  }

  function saveCurrent() {
    const named = fromProfile(profile, mods, cleanName(name), uid());
    if (!named) return notify(t("Nothing to save: no enabled Modrinth mods."));
    // Keep the titles we know, for the list only; they never go into share codes.
    named.mods = named.mods.map((m) => ({ ...m, title: titleOf(m.project_id) }));
    save(named);
    setName("");
  }

  function read() {
    if (busy) return;
    const r = decodeCode(code);
    if ("error" in r) return setCodeError(r.error);
    setCodeError(null);
    setResult(null);
    setTarget({ ...r.ok, id: uid() });
  }

  async function copy(c: Collection) {
    try {
      await navigator.clipboard.writeText(encodeCode(c));
      notify(t("Share code copied."));
    } catch {
      notify(t("Could not copy the code."));
    }
  }

  async function apply() {
    if (!target || block || !todo.length || busy) return;
    setBusy(true);
    const { done, failed } = await applySteps(steps, (p, v) => mcAddMod(profile.id, p, v), (p) => mcToggleMod(profile.id, p, true));
    const warnings = done.length ? await mcCheckMods(profile.id).then((r) => r.warnings.length).catch(() => 0) : 0;
    setResult({ done: done.length, failed, warnings });
    setBusy(false);
    if (done.length) onApplied();
  }

  const locked = busy || running;
  const meta = (c: Collection) => `${c.mods.length} · ${LOADER_LABEL[c.loader]} · ${c.mc}`;

  return <div className="col">
    <div className="col-row">
      <input aria-label={t("Collection name")} placeholder={t("Collection name")} maxLength={MAX_NAME} value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn" disabled={!cleanName(name) || !mine.length || profile.loader === "vanilla"} onClick={saveCurrent}>{t("Save current mods")}</button>
    </div>
    <p className="field-help">{mine.length ? t("{n} enabled Modrinth mods will be saved with their versions.", { n: mine.length }) : t("Nothing to save: no enabled Modrinth mods.")}</p>

    {!!list.length && <ul className="cat-owned">{list.map((c) => <li key={c.id}>
      <span className="mc-mod-name"><b>{c.name}</b><small>{meta(c)}</small></span>
      <button className="btn" disabled={busy} aria-label={t("Preview {name}", { name: c.name })} onClick={() => { setResult(null); setTarget(c); }}>{t("Apply…")}</button>
      <button className="btn" aria-label={t("Copy code of {name}", { name: c.name })} onClick={() => copy(c)}>{t("Copy")}</button>
      <button className="btn" aria-label={t("Delete {name}", { name: c.name })}
        onClick={() => { if (confirmDelete === c.id) { commit(list.filter((x) => x.id !== c.id)); setConfirmDelete(null); } else setConfirmDelete(c.id); }}>
        {confirmDelete === c.id ? t("Confirm delete") : t("Delete")}
      </button>
    </li>)}</ul>}

    <label className="field-help" htmlFor="col-code">{t("Share code")}</label>
    <textarea id="col-code" className="col-code" rows={2} maxLength={MAX_CODE} spellCheck={false} value={code} placeholder="SOV1.…"
      onChange={(e) => { setCode(e.target.value); setCodeError(null); }} />
    <div className="col-row">
      <button className="btn" disabled={busy || !code.trim()} onClick={read}>{t("Read code")}</button>
      {codeError && <span role="alert" className="mc-warn">{t(CODE_ERR[codeError])}</span>}
    </div>

    {target && <section className="col-preview" aria-label={t("Preview")}>
      <h3>{target.name} <small>{meta(target)}</small></h3>
      {block && <div className="mc-warn" role="alert">{t(BLOCK[block])}</div>}
      {!block && <>
        <p className="field-help">{t("{add} to install, {change} to change version, {same} already installed.", {
          add: steps.filter((s) => s.action === "add" || s.action === "enable").length, change: steps.filter((s) => s.action === "change").length,
          same: steps.filter((s) => s.action === "same" || s.action === "bundled").length,
        })}</p>
        <ul className="col-steps">{steps.map((s) => <li key={s.project_id} className={s.action === "same" || s.action === "bundled" ? "off" : ""}>
          <span>{label(s.project_id, target)}</span>
          <small>{{ add: t("New"), change: t("Version change (may conflict)"), enable: t("Installed, will be enabled"), same: t("Installed"), bundled: t("Bundled by SOV, kept") }[s.action]}</small>
        </li>)}</ul>
        {running && <p className="field-help">{t("Close the game to change mods.")}</p>}
        <div className="col-row">
          <button className="btn-primary" disabled={locked || !todo.length} onClick={apply}>
            {busy ? t("Installing…") : t("Install {n} mods", { n: todo.length })}
          </button>
          <button className="btn" disabled={busy} onClick={() => { setTarget(null); setResult(null); }}>{t("Cancel")}</button>
          {!list.some((c) => c.id === target.id) && <button className="btn" disabled={busy} onClick={() => save(target)}>{t("Save to my collections")}</button>}
        </div>
      </>}
      {result && <div role="status">
        <p>{t("{done} installed, {failed} failed.", { done: result.done, failed: result.failed.length })}
          {!!result.warnings && <> {t("{n} compatibility warnings: use Check mods.", { n: result.warnings })}</>}</p>
        {result.failed.map((f) => <div className="mc-warn" key={f.project_id}><b>{label(f.project_id, target)}</b> · {f.error}</div>)}
        {!!result.failed.length && <p className="field-help">{t("The mods above were not installed; the rest stay installed. Apply again to retry.")}</p>}
      </div>}
    </section>}
  </div>;
}
