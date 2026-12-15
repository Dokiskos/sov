import { useState } from "react";
import { createPortal } from "react-dom";
import { LOADER_LABEL, type McProfileView } from "../../api";
import { t } from "../../i18n";
import { atLeast120 } from "./accounts";
import { McIcon } from "./Catalog";

export interface ServerLink { name: string; address: string }
const KEY = "sov-mc-favorites";

export function validAddress(value: string) {
  const m = /^(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::([0-9]{1,5}))?$/i.exec(value);
  if (!m || m[1].length > 253 || (m[2] && (+m[2] < 1 || +m[2] > 65535))) return false;
  if (m[1].startsWith("[")) {
    try { return !!new URL("http://" + m[1]).hostname; } catch { return false; }
  }
  return m[1].split(".").every((s) => !!s && s.length <= 63 && !s.startsWith("-") && !s.endsWith("-"));
}

function favorites(): ServerLink[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((s) => typeof s?.name === "string" && typeof s?.address === "string" && validAddress(s.address)) : [];
  } catch { return []; }
}

interface Props {
  initial: ServerLink;
  profiles: McProfileView[];
  /** the global offline name; null is Microsoft */
  player: string | null;
  running: boolean;
  onClose: () => void;
  onJoin: (p: McProfileView, server?: string) => Promise<void>;
}

export function JoinServer({ initial, profiles, player, running, onClose, onJoin }: Props) {
  const [saved, setSaved] = useState(favorites);
  const [address, setAddress] = useState(initial.address);
  const [name, setName] = useState(initial.name);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const ready = profiles.filter((p) => p.launcher_version_id && !p.installing);
  const profile = ready.find((p) => p.id === selected) ?? ready[0];
  const addr = address.trim().toLowerCase();
  const valid = validAddress(addr);
  const favorite = saved.some((s) => s.address === addr);
  const quick = !!player && !!profile && atLeast120(profile.mc_version);

  function toggle() {
    const next = favorite ? saved.filter((s) => s.address !== addr) : [{ name: name.trim() || addr, address: addr }, ...saved];
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
      setSaved(next);
    } catch { setMessage(t("Could not save favorites")); }
  }
  async function copy() {
    await navigator.clipboard.writeText(addr);
    setMessage(t("Address copied"));
  }
  async function join() {
    if (!valid || busy || !profile || running) return;
    setBusy(true);
    try {
      if (!quick) await copy();
      await onJoin(profile, quick ? addr : undefined);
    } catch (e) { setMessage(t(String(e))); }
    finally { setBusy(false); }
  }

  return createPortal(<div className="mc-backdrop" onPointerDown={(e) => { if (!busy && e.target === e.currentTarget) onClose(); }}>
    <div className="mc-modal mc-join" role="dialog" aria-modal="true" aria-label={t("Join server")}
      onKeyDown={(e) => { if (e.key === "Escape" && !busy) onClose(); }}>
      <header><h1>{t("Join server")}</h1><button className="mc-x" aria-label={t("Close")} disabled={busy} onClick={onClose}>×</button></header>
      <div className="mc-join-grid">
        <section>
          <h3>{t("Favorites")}</h3>
          {saved.length === 0 && <p className="field-help">{t("Save a server to find it here next time.")}</p>}
          {saved.map((s) => <button key={s.address} aria-pressed={s.address === addr} disabled={busy}
            onClick={() => { setName(s.name); setAddress(s.address); setMessage(""); }}>
            <McIcon name="server" /><span><b>{s.name}</b><small>{s.address}</small></span>
          </button>)}
        </section>
        <fieldset disabled={busy}>
          <label>{t("Server address")}<input className="input" autoFocus value={address} maxLength={260} placeholder="play.example.net:25565"
            aria-invalid={!!address && !valid} spellCheck={false} onChange={(e) => { setAddress(e.target.value); setMessage(""); }} /></label>
          {address && !valid && <p className="mc-warn">{t("Invalid Minecraft server address")}</p>}
          <label>{t("Server name (optional)")}<input className="input" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} /></label>
          <button className="btn" disabled={!valid} onClick={toggle}>{favorite ? t("Remove from favorites") : t("Add to favorites")}</button>
          <label>{t("Minecraft profile")}<select className="input" disabled={!ready.length} value={profile?.id ?? ""} onChange={(e) => setSelected(e.target.value)}>
            {!ready.length && <option value="">{t("Create a profile first")}</option>}
            {ready.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.mc_version}</option>)}
          </select></label>
          {profile && <small>{LOADER_LABEL[profile.loader]} {profile.mc_version} · {player ? t("Offline") + " · " + player : "Microsoft"}</small>}
          {profile && <p className="field-help">{quick ? t("Only join trusted servers that accept offline players. The server will see your IP address.")
            : t("SOV copies the address. Start this profile, then paste it into Multiplayer → Direct Connection.")}</p>}
          {message && <p role="status">{message}</p>}
        </fieldset>
      </div>
      <div className="mc-foot">
        <button className="btn" disabled={!valid || busy} onClick={() => copy().catch(() => setMessage(t("Could not copy the address")))}>{t("Copy address")}</button>
        <button className="btn-primary" disabled={!valid || !profile || busy || running} onClick={join}>
          {running ? t("Game running") : busy ? t("Launching…") : quick ? t("Join") : t("Copy and launch")}
        </button>
      </div>
    </div>
  </div>, document.body);
}
