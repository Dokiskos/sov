import { useState } from "react";
import { confirmDialog, mcServerBannedIps, mcServerPardonIp, mcServerPlayerAction, mcServerPlayers, type McItem, type McPlayer, type PlayerAction } from "../../api";
import { playTime } from "../../filter";
import { t } from "../../i18n";
import type { Notify } from "../Toast";

const MODES = ["Survival", "Creative", "Adventure", "Spectator"];
const EFFECTS = ["speed", "haste", "strength", "jump_boost", "regeneration", "resistance", "fire_resistance", "water_breathing", "invisibility", "night_vision", "health_boost", "absorption", "saturation", "slow_falling"];
const bare = (id: string) => id.replace(/^minecraft:/, "").replace(/_/g, " ");

function Items({ items }: { items: McItem[] }) {
  if (!items.length) return <p className="mc-modal-sub">{t("Empty")}</p>;
  return (
    <ul className="mc-items">
      {items.map((i) => (
        <li key={`${i.slot}-${i.id}`}>{bare(i.id)} ×{i.count}</li>
      ))}
    </ul>
  );
}

/** The server's players, read from its world; actions only while it runs. */
export function PlayersPanel({ id, running, notify }: { id: string; running: boolean; notify: Notify }) {
  const [list, setList] = useState<McPlayer[] | null>(null);
  const [ips, setIps] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [effect, setEffect] = useState(EFFECTS[0]);
  const [secs, setSecs] = useState(60);
  const [busy, setBusy] = useState(false);

  async function load() {
    setBusy(true);
    try {
      setList(await mcServerPlayers(id));
      setIps(await mcServerBannedIps(id));
    } catch (e) {
      notify(t(String(e)));
    } finally {
      setBusy(false);
    }
  }

  async function act(p: McPlayer, action: PlayerAction) {
    const name = p.name!;
    if (action !== "effect" && action !== "pardon" && !(await confirmDialog(t("{action} {name}?", { action: t(action), name })))) return;
    try {
      await mcServerPlayerAction(id, action, name, action === "effect" ? effect : undefined, secs, 0);
      notify(t("Sent"), "info");
    } catch (e) {
      notify(t(String(e)));
    }
  }

  async function pardonIp(ip: string) {
    try {
      await mcServerPardonIp(id, ip);
      setIps(ips.filter((i) => i !== ip));
    } catch (e) {
      notify(t(String(e)));
    }
  }

  return (
    <details className="mc-field mc-server-more" onToggle={(e) => (e.currentTarget.open && !list ? load() : undefined)}>
      <summary className="field-label">{t("Players")}</summary>
      <button className="btn" disabled={busy} onClick={load}>{busy ? t("Loading…") : t("Refresh")}</button>
      {list && !list.length && <p className="mc-modal-sub">{t("Nobody has joined yet")}</p>}
      {running && ips.length > 0 && (
        <div className="field-row">
          <span>{t("IP bans")}</span>
          {ips.map((ip) => (
            <button key={ip} className="btn" onClick={() => pardonIp(ip)}>{t("pardon")} {ip}</button>
          ))}
        </div>
      )}
      <ul className="mc-server-files">
        {list?.map((p) => (
          <li key={p.uuid} className="mc-player">
            <button className="link" onClick={() => setOpen(open === p.uuid ? null : p.uuid)}>{p.name ?? p.uuid}</button>
            {open === p.uuid && (
              <div className="mc-player-body">
                <p>
                  {t("Health")}: {p.health.toFixed(1)} · {t(MODES[p.game_mode] ?? "Survival")} · {t("{time} played", { time: playTime(p.play_secs) })}
                </p>
                <p>
                  {t("Position")}: {p.pos.map(Math.round).join(", ")} ({bare(p.dimension)})
                </p>
                <p>
                  {t("Last death")}:{" "}
                  {p.last_death
                    ? `${p.last_death.pos.join(", ")} (${bare(p.last_death.dimension)})${p.secs_since_death != null ? ` · ${t("{time} of play ago", { time: playTime(p.secs_since_death) })}` : ""}`
                    : t("never")}
                </p>
                <b>{t("Inventory")}</b>
                <Items items={p.inventory} />
                <b>{t("Ender chest")}</b>
                <Items items={p.ender_chest} />
                {running && p.name && (
                  <>
                    <div className="field-row">
                      {(["kick", "ban", "ban-ip", "pardon"] as const).map((a) => (
                        <button key={a} className="btn" onClick={() => act(p, a)}>{t(a)}</button>
                      ))}
                    </div>
                    <div className="field-row">
                      <select className="input" aria-label={t("Effect")} value={effect} onChange={(e) => setEffect(e.target.value)}>
                        {EFFECTS.map((e) => (
                          <option key={e} value={e}>{bare(e)}</option>
                        ))}
                      </select>
                      <input className="input mc-num" type="number" min={1} max={86400} aria-label={t("Seconds")} value={secs} onChange={(e) => setSecs(Math.min(86400, Math.max(1, Number(e.target.value) || 1)))} />
                      <button className="btn" onClick={() => act(p, "effect")}>{t("Give effect")}</button>
                    </div>
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
