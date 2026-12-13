import { useEffect, useRef, useState } from "react";
import { onTrProgress, trCommand, trInstall, trStart, trStatus, trStop, type TrSettings, type TrView } from "../../api";
import { t } from "../../i18n";
import type { Notify } from "../Toast";

const SIZES = ["Small", "Medium", "Large"];
const DIFFICULTIES = ["Classic", "Expert", "Master", "Journey"];

/** A Terraria server on this PC: the official server, a world set up here, friends join through playit. */
export function TerrariaPanel({ notify }: { notify: Notify }) {
  const [v, setV] = useState<TrView | null>(null);
  const [form, setForm] = useState<TrSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [cmd, setCmd] = useState("");
  const logRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    let live = true;
    const read = () => trStatus().then((s) => live && setV(s)).catch(() => {});
    read();
    const timer = setInterval(read, 1000);
    const off = onTrProgress((p) => setPct(p.total ? p.done / p.total : 0));
    return () => {
      live = false;
      clearInterval(timer);
      off.then((f) => f()).catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (v && !form) setForm(v.settings);
  }, [v, form]);
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [v?.log.length]);

  async function act(f: () => Promise<void>) {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      notify(t(String(e)));
    } finally {
      setBusy(false);
      setPct(null);
    }
  }

  if (!v) return null;
  const on = v.running;
  const exists = !!form && v.worlds.includes(form.world.trim());

  return (
    <div className="mc-panel-body mc-server">
      <div className="mc-server-head">
        <span className={`mc-server-dot${on ? " on" : ""}`} aria-hidden />
        <b>{on ? t("Server running") : t("Server stopped")}</b>
      </div>
      {on && (
        <div className="mc-server-address">
          {v.address ? (
            <>
              <code>{v.address}</code>
              <button className="btn" onClick={() => navigator.clipboard.writeText(v.address!).then(() => notify(t("Address copied"), "info"))}>{t("Copy")}</button>
            </>
          ) : (
            <span className={v.address_error ? "mc-error" : "mc-modal-sub"}>{v.address_error ? t(v.address_error) : t("Getting the address…")}</span>
          )}
        </div>
      )}
      {on && v.dpi_tool && <p className="mc-error">{t("{tool} is on: nobody else can join while it runs. Close it while you host.", { tool: v.dpi_tool })}</p>}

      {!v.installed ? (
        <div className="field-row">
          <button className="btn-primary" disabled={busy} onClick={() => act(trInstall)}>
            {pct !== null ? t("Downloading… {pct}%", { pct: Math.round(pct * 100) }) : t("Download the Terraria server")}
          </button>
        </div>
      ) : (
        !on &&
        form && (
          <div className="mc-server-form">
            <label className="toggle">
              <span>{t("World name")}</span>
              <input className="input" maxLength={32} list="tr-worlds" value={form.world} onChange={(e) => setForm({ ...form, world: e.target.value })} />
              <datalist id="tr-worlds">
                {v.worlds.map((w) => (
                  <option key={w} value={w} />
                ))}
              </datalist>
            </label>
            {exists && <p className="mc-modal-sub">{t("This world exists: size and difficulty were set when it was made.")}</p>}
            <label className="toggle">
              <span>{t("World size")}</span>
              <select className="input" disabled={exists} value={form.size} onChange={(e) => setForm({ ...form, size: Number(e.target.value) })}>
                {SIZES.map((s, i) => (
                  <option key={s} value={i + 1}>{t(s)}</option>
                ))}
              </select>
            </label>
            <label className="toggle">
              <span>{t("Difficulty")}</span>
              <select className="input" disabled={exists} value={form.difficulty} onChange={(e) => setForm({ ...form, difficulty: Number(e.target.value) })}>
                {DIFFICULTIES.map((d, i) => (
                  <option key={d} value={i}>{t(d)}</option>
                ))}
              </select>
            </label>
            <label className="toggle">
              <span>{t("Password")}</span>
              <input className="input" type="password" maxLength={32} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            </label>
            <label className="toggle">
              <span>{t("Max players")}</span>
              <input className="input mc-num" type="number" min={1} max={255} value={form.max_players} onChange={(e) => setForm({ ...form, max_players: Math.min(255, Math.max(1, Number(e.target.value) || 1)) })} />
            </label>
          </div>
        )
      )}

      {v.installed && (
        <div className="field-row">
          {!v.playit ? (
            <p className="mc-modal-sub">{t("Link playit.gg on a Minecraft server first; Terraria uses the same link.")}</p>
          ) : on ? (
            <button className="btn" disabled={busy} onClick={() => act(trStop)}>{t("Stop server")}</button>
          ) : (
            <button className="btn-primary" disabled={busy || !form} onClick={() => form && act(() => trStart(form))}>{t("Start server")}</button>
          )}
        </div>
      )}
      {on && !v.log.length && <p className="mc-modal-sub">{t("A new world takes a minute or two to make.")}</p>}
      {!!v.log.length && (
        <pre className="mc-console" ref={logRef} aria-label={t("Server console")}>
          {v.log.join("\n")}
        </pre>
      )}
      {on && (
        <form
          className="field-row"
          onSubmit={(e) => {
            e.preventDefault();
            const line = cmd.trim();
            if (line) act(() => trCommand(line)).then(() => setCmd(""));
          }}
        >
          <input className="input" aria-label={t("Server command")} placeholder="say hi" value={cmd} onChange={(e) => setCmd(e.target.value)} spellCheck={false} />
          <button className="btn" type="submit" disabled={!cmd.trim()}>{t("Send")}</button>
        </form>
      )}
    </div>
  );
}
