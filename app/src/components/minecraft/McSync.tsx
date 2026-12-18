import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  LOADER_LABEL, mcSyncApply, mcSyncCancel, mcSyncCard, mcSyncPreview, mcSyncShare, mcSyncShares, mcSyncUnshare, onSyncProgress, partyMc,
  type McShareCard, type McShared, type McProfileView, type Party, type PartyState, type SyncPreview, type SyncProblem, type SyncProgress,
} from "../../api";
import { t } from "../../i18n";
import type { Notify } from "../Toast";
import { validAddress } from "./JoinServer";
import "./mcsync.css";

/** profile id -> the share made from it, so sharing again updates the same card friends have */
const SHARES_KEY = "sov-mc-shares";
export function sharesOf(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(SHARES_KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}
function rememberShare(profile: string, share: string | null) {
  const all = sharesOf();
  if (share) all[profile] = share;
  else delete all[profile];
  localStorage.setItem(SHARES_KEY, JSON.stringify(all));
}

const mb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const loaderName = (l: string) => LOADER_LABEL[l as keyof typeof LOADER_LABEL] ?? l;

/** Opens the Minecraft page's join dialog with the synced profile and the server picked. */
export function joinWith(profile: string, address: string, name = "") {
  window.dispatchEvent(new CustomEvent("minecraft-invite", { detail: { address, name, profile }, cancelable: true }));
}

const PROBLEM: Record<SyncProblem["kind"], string> = {
  gone: "{mod} is no longer on Modrinth",
  changed: "{mod} has changed on Modrinth since it was shared",
  wrong_game: "{mod} isn't made for this Minecraft version",
  wrong_loader: "{mod} isn't made for this loader",
  missing_dep: "{mod} needs {other}, which this profile doesn't have",
  conflict: "{mod} doesn't work with {other}",
};

export function problemText(p: SyncProblem, name: (id: string) => string) {
  const other = p.kind === "missing_dep" ? p.needs : p.kind === "conflict" ? p.with : "";
  return t(PROBLEM[p.kind], { mod: name(p.project), other: name(other) });
}

/**
 * What a sync of someone's shared profile would change, then the sync itself with its progress.
 * `join`: a server to open the join dialog for once the profile is ready.
 */
export function SyncDialog({ share, join, notify, onClose, onDone }: { share: string; join?: string | null; notify: Notify; onClose: () => void; onDone?: (profile: string) => void }) {
  const [pv, setPv] = useState<SyncPreview | null>(null);
  const [failed, setFailed] = useState("");
  const [prog, setProg] = useState<SyncProgress | null>(null);
  const [running, setRunning] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    mcSyncPreview(share)
      .then((p) => { if (alive.current) { setPv(p); setRunning(p.running); } })
      .catch((e) => alive.current && setFailed(t(String(e))));
    const off = onSyncProgress((p) => { if (p.share === share && alive.current) setProg(p); });
    return () => {
      alive.current = false;
      off.then((f) => f()).catch(() => {});
    };
  }, [share]);

  const names = new Map(pv?.titles ?? []);
  const name = (id: string) => names.get(id) || id;

  async function go() {
    setRunning(true);
    setProg({ share, step: "fetch", done: 0, total: 0 });
    try {
      const id = await mcSyncApply(share);
      notify(t("{name} is ready", { name: pv?.name ?? "" }), "info");
      onDone?.(id);
      if (join) joinWith(id, join, pv?.name ?? "");
      onClose();
    } catch (e) {
      if (String(e) !== "Sync cancelled") notify(t(String(e)));
      else notify(t("Sync cancelled; nothing in the profile changed"), "info");
      if (alive.current) { setRunning(false); setProg(null); }
    }
  }

  const step = prog?.step;
  const pct = prog && prog.total ? Math.round((prog.done / prog.total) * 100) : step === "apply" ? 100 : 0;
  const plan = pv?.plan;
  const nothing = !!plan && !plan.add.length && !plan.change.length && !plan.toggle.length && !plan.remove.length && !plan.packs_add.length && !plan.packs_remove.length && !plan.configs;
  const blocking = pv?.problems.filter((p) => p.kind === "gone" || p.kind === "changed") ?? [];
  const warnings = pv?.problems.filter((p) => p.kind !== "gone" && p.kind !== "changed") ?? [];

  return createPortal(
    <div className="sync-backdrop" onPointerDown={(e) => { if (!running && e.target === e.currentTarget) onClose(); }}>
      <div className="sync-modal" role="dialog" aria-modal="true" aria-label={t("Sync Minecraft profile")} onKeyDown={(e) => { if (e.key === "Escape" && !running) onClose(); }}>
        <header>
          <h1>{t("Sync Minecraft profile")}</h1>
          <button className="sync-x" aria-label={t("Close")} disabled={running} onClick={onClose}>×</button>
        </header>
        {!pv && !failed && <span className="spinner" role="status" aria-label={t("Loading")} />}
        {failed && <p className="sync-warn" role="alert">{failed}</p>}
        {pv && plan && (
          <>
            <div className="sync-head">
              <span className="sync-badge" aria-hidden>⛏</span>
              <span>
                <b>{pv.name}</b>
                <small>
                  {t("Minecraft {mc}", { mc: pv.mc })} · {loaderName(pv.loader)}{pv.loader_version ? ` ${pv.loader_version}` : ""} · {t("{n} mods", { n: pv.mods })}
                  {pv.owner.name && !pv.mine ? ` · ${t("From {name}", { name: pv.owner.name })}` : ""}
                </small>
              </span>
            </div>
            <p className="sync-target">
              {pv.target_name ? t("Updates your profile {name}; your other profiles stay as they are.", { name: pv.target_name }) : t("Makes a new profile; your other profiles stay as they are.")}
            </p>
            {nothing ? (
              <p className="sync-ok">{t("This profile already matches.")}</p>
            ) : (
              <ul className="sync-plan">
                {plan.add.length > 0 && <li><b>+{plan.add.length}</b> {t("mods to download")}<small>{plan.add.slice(0, 6).map((i) => i.title || i.file).join(", ")}{plan.add.length > 6 ? "…" : ""}</small></li>}
                {plan.change.length > 0 && <li><b>↻{plan.change.length}</b> {t("mods to change version")}<small>{plan.change.slice(0, 6).map(([, i]) => i.title || i.file).join(", ")}</small></li>}
                {plan.remove.length > 0 && <li><b>−{plan.remove.length}</b> {t("mods the shared profile doesn't have")}<small>{plan.remove.slice(0, 6).map((h) => name(h.project) === h.project ? h.file : name(h.project)).join(", ")}</small></li>}
                {plan.toggle.length > 0 && <li><b>⏻{plan.toggle.length}</b> {t("mods to switch on or off")}</li>}
                {plan.packs_add.length > 0 && <li><b>+{plan.packs_add.length}</b> {t("resource packs and shaders")}<small>{plan.packs_add.map((k) => k.title || k.file).join(", ")}</small></li>}
                {plan.packs_remove.length > 0 && <li><b>−{plan.packs_remove.length}</b> {t("packs the shared profile doesn't have")}</li>}
                {plan.configs > 0 && <li><b>⚙{plan.configs}</b> {t("settings files (yours are kept as a backup until the sync finishes)")}</li>}
              </ul>
            )}
            {pv.bytes > 0 && <p className="sync-note">{t("Downloads {size} from Modrinth; every file is checked against the sharer's copy.", { size: mb(pv.bytes) })}</p>}
            {blocking.length > 0 && (
              <div className="sync-warn" role="alert">
                <b>{t("This profile can't be synced right now")}</b>
                <ul>{blocking.map((p, i) => <li key={i}>{problemText(p, name)}</li>)}</ul>
                <small>{t("Ask its owner to share it again.")}</small>
              </div>
            )}
            {warnings.length > 0 && (
              <details className="sync-notice">
                <summary>{t("{n} things to know", { n: warnings.length })}</summary>
                <ul>{warnings.map((p, i) => <li key={i}>{problemText(p, name)}</li>)}</ul>
                <small>{t("The owner plays with exactly this set, so these don't stop the sync.")}</small>
              </details>
            )}
            {pv.local.length > 0 && (
              <details className="sync-notice">
                <summary>{t("{n} mods aren't on Modrinth", { n: pv.local.length })}</summary>
                <ul>{pv.local.map((f) => <li key={f}>{f}</li>)}</ul>
                <small>{t("SOV only downloads from Modrinth. Ask the owner where to get these, if you need them.")}</small>
              </details>
            )}
            {running && (
              <div className="sync-progress" aria-live="polite">
                <div className="sync-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>
                <small>
                  {step === "profile" ? t("Setting up the game version and loader…")
                    : step === "download" ? t("Downloading {file} ({done} of {total})", { file: prog?.message ?? "", done: (prog?.done ?? 0) + 1, total: prog?.total ?? 0 })
                    : step === "apply" ? t("Putting the files in place…")
                    : t("Checking files on Modrinth…")}
                </small>
              </div>
            )}
            <div className="sync-foot">
              {running ? (
                <button className="btn" disabled={step === "apply" || step === "profile"} onClick={() => mcSyncCancel(share).catch(() => {})}>{t("Cancel")}</button>
              ) : (
                <>
                  <button className="btn" onClick={onClose}>{t("Close")}</button>
                  <button className="btn-primary" disabled={!pv.ok} onClick={() => void go()}>
                    {join ? t("Sync and join") : nothing ? t("Check again") : t("Sync")}
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Share this profile with friends: sharing again updates the card they already have. */
export function ShareProfile({ profile, notify }: { profile: McProfileView; notify: Notify }) {
  const [share, setShare] = useState<string | undefined>(() => sharesOf()[profile.id]);
  const [configs, setConfigs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<McShared | null>(null);

  async function doShare() {
    setBusy(true);
    try {
      let r: McShared;
      try {
        r = await mcSyncShare(profile.id, configs, share);
      } catch (e) {
        // the card was deleted elsewhere: make a new one
        if (share && String(e) === "Unknown profile") r = await mcSyncShare(profile.id, configs);
        else throw e;
      }
      rememberShare(profile.id, r.id);
      setShare(r.id);
      setDone(r);
      notify(t("Shared; send it from a chat with Share a Minecraft profile"), "info");
    } catch (e) {
      notify(t(String(e)));
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    if (!share) return;
    setBusy(true);
    try {
      await mcSyncUnshare(share);
    } catch (e) {
      if (String(e) !== "Unknown profile") { notify(t(String(e))); setBusy(false); return; }
    }
    rememberShare(profile.id, null);
    setShare(undefined);
    setDone(null);
    setBusy(false);
    notify(t("Friends can no longer sync this profile"), "info");
  }

  return (
    <div className="sync-share">
      <p className="field-help">{t("Friends, your groups and your party can make the same profile: game version, loader, Modrinth mods, resource packs and shaders. Only the list travels; every file comes from Modrinth.")}</p>
      <label className="sync-check">
        <input type="checkbox" checked={configs} disabled={busy} onChange={(e) => setConfigs(e.target.checked)} />
        <span>
          {t("Include settings files")}
          <small>{t("Only small text files under config/. Any file whose name or text mentions a password, token, key or webhook is left out.")}</small>
        </span>
      </label>
      <div className="sync-foot">
        {share && <button className="btn" disabled={busy} onClick={() => void stop()}>{t("Stop sharing")}</button>}
        <button className="btn-primary" disabled={busy || !profile.launcher_version_id} onClick={() => void doShare()}>
          {busy ? t("Sharing…") : share ? t("Update share") : t("Share profile")}
        </button>
      </div>
      {done && (
        <div className="sync-result" role="status">
          <b>{t("{mods} mods, {packs} packs and {configs} settings files are shared.", { mods: done.mods, packs: done.packs, configs: done.configs })}</b>
          {done.local.length > 0 && <small>{t("Not on Modrinth, friends see only the names: {list}", { list: done.local.join(", ") })}</small>}
          {done.skipped.length > 0 && <small>{t("Left out: {list}", { list: done.skipped.slice(0, 12).join(", ") + (done.skipped.length > 12 ? "…" : "") })}</small>}
        </div>
      )}
    </div>
  );
}

/** A shared profile in a chat: who shared it and what's in it, with Sync. */
export function McSyncCard({ id, mine, notify }: { id: string; mine: boolean; notify: Notify }) {
  const [card, setCard] = useState<McShareCard | null>(null);
  const [gone, setGone] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    mcSyncCard(id).then((c) => alive && setCard(c)).catch(() => alive && setGone(true));
    return () => { alive = false; };
  }, [id]);
  return (
    <div className="dc-embed sync-card">
      <span className="dc-game-badge minecraft" aria-hidden>⛏</span>
      <span className="dc-embed-text">
        <small>{t(mine ? "You shared a Minecraft profile" : "Minecraft profile")}</small>
        <b>{card?.name ?? (gone ? t("No longer shared") : "…")}</b>
        {card && <small>{t("Minecraft {mc}", { mc: card.mc })} · {loaderName(card.loader)} · {t("{n} mods", { n: card.mods })}</small>}
      </span>
      {card && <button className="dc-save" onClick={() => setOpen(true)}>{t("Sync")}</button>}
      {open && <SyncDialog share={id} notify={notify} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Chat composer: pick one of my shared profiles to send. */
export function SharePicker({ onPick, notify }: { onPick: (share: string) => void; notify: Notify }) {
  const [list, setList] = useState<McShareCard[] | null>(null);
  useEffect(() => {
    let alive = true;
    mcSyncShares().then((l) => alive && setList(l)).catch((e) => { if (alive) { setList([]); notify(t(String(e))); } });
    return () => { alive = false; };
  }, [notify]);
  return (
    <div className="dc-picker">
      <b>{t("Share a Minecraft profile")}</b>
      {list === null && <small>{t("Loading")}</small>}
      {list?.length === 0 && <small>{t("Share a profile first: on the Minecraft page, open Mods and press Share with friends.")}</small>}
      {list?.map((s) => (
        <button type="button" key={s.id} onClick={() => onPick(s.id)}>
          <span className="dc-pick-ico">⛏</span>
          <span>{s.name}</span>
          <small>{s.mc} · {loaderName(s.loader)}</small>
        </button>
      ))}
    </div>
  );
}

/** The party's Minecraft: the leader sets a profile and a server; everyone can sync and join. */
export function PartyMinecraft({ party, notify, onState }: { party: Party; notify: Notify; onState: (s: PartyState) => void }) {
  const mc = party.mc ?? null;
  const [editing, setEditing] = useState(false);
  const [mine, setMine] = useState<McShareCard[]>([]);
  const [pick, setPick] = useState(mc?.share?.id ?? "");
  const [server, setServer] = useState(mc?.server ?? "");
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState<"sync" | "join" | null>(null);

  useEffect(() => {
    if (!editing) return;
    let alive = true;
    mcSyncShares().then((l) => alive && setMine(l)).catch(() => {});
    setPick(mc?.share?.id ?? "");
    setServer(mc?.server ?? "");
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  const addr = server.trim().toLowerCase();
  const badServer = !!addr && !validAddress(addr);

  async function save() {
    setBusy(true);
    try {
      onState(await partyMc(pick || null, addr || null));
      setEditing(false);
    } catch (e) {
      notify(t(String(e)));
    } finally {
      setBusy(false);
    }
  }

  if (!mc && !party.you_leader) return null;
  return (
    <div className="party-mc">
      {mc?.share ? (
        <div className="dc-embed sync-card">
          <span className="dc-game-badge minecraft" aria-hidden>⛏</span>
          <span className="dc-embed-text">
            <small>{t("The party's Minecraft")}</small>
            <b>{mc.share.name}</b>
            <small>{t("Minecraft {mc}", { mc: mc.share.mc })} · {loaderName(mc.share.loader)} · {t("{n} mods", { n: mc.share.mods })}{mc.server ? ` · ${mc.server}` : ""}</small>
          </span>
          <span className="party-mc-acts">
            {mc.server && <button className="btn-primary" onClick={() => setSyncing("join")}>{t("Sync and join")}</button>}
            <button className="btn" onClick={() => setSyncing("sync")}>{t("Sync")}</button>
          </span>
        </div>
      ) : mc?.server ? (
        <small className="party-hint">{t("The party plays on {server}", { server: mc.server })}</small>
      ) : null}
      {party.you_leader && !editing && (
        <button className="btn" onClick={() => setEditing(true)}>⛏ {mc ? t("Change the party's Minecraft") : t("Set the party's Minecraft")}</button>
      )}
      {editing && (
        <fieldset className="party-mc-edit" disabled={busy}>
          <label>
            {t("Shared profile")}
            <select className="input" value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">{t("None")}</option>
              {mine.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.mc} · {loaderName(s.loader)})</option>)}
            </select>
          </label>
          {!mine.length && <small>{t("Share a profile first: on the Minecraft page, open Mods and press Share with friends.")}</small>}
          <label>
            {t("Server address")}
            <input className="input" value={server} maxLength={100} placeholder="play.example.net:25565" spellCheck={false} aria-invalid={badServer} onChange={(e) => setServer(e.target.value)} />
          </label>
          {badServer && <small className="sync-bad">{t("Invalid Minecraft server address")}</small>}
          <span className="party-mc-acts">
            <button className="btn" onClick={() => setEditing(false)}>{t("Cancel")}</button>
            <button className="btn-primary" disabled={badServer} onClick={() => void save()}>{t("Save")}</button>
          </span>
        </fieldset>
      )}
      {syncing && mc?.share && <SyncDialog share={mc.share.id} join={syncing === "join" ? mc.server : null} notify={notify} onClose={() => setSyncing(null)} />}
    </div>
  );
}
