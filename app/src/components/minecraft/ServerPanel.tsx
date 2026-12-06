import { useEffect, useRef, useState } from "react";
import { mcServerCommand, mcServerStart, mcServerStatus, mcServerStop, openDoc, type McProfileView, type ServerView } from "../../api";
import type { Notify } from "../Toast";
import { t } from "../../i18n";

interface Props {
  profile: McProfileView;
  notify: Notify;
}

/** Runs this profile's world as a server on this PC; friends join with the address. */
export function ServerPanel({ profile: p, notify }: Props) {
  const [v, setV] = useState<ServerView | null>(null);
  const [accept, setAccept] = useState(false);
  const [cmd, setCmd] = useState("");
  const [busy, setBusy] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);
  const supported = p.loader === "fabric" || p.loader === "vanilla";

  // The server keeps no event stream to the page: it is read once a second while the panel is open.
  useEffect(() => {
    if (!supported) return;
    let live = true;
    const read = () => mcServerStatus(p.id).then((s) => live && setV(s)).catch(() => {});
    read();
    const timer = setInterval(read, 1000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [p.id, supported]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [v?.log.length]);

  async function act(f: () => Promise<void>) {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      notify(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      notify(t("Address copied"), "info");
    } catch {
      notify(t("Could not copy"));
    }
  }

  if (!supported) {
    return (
      <div className="mc-panel-body">
        <p className="mc-modal-sub">{t("Servers work with Fabric and vanilla profiles")}</p>
      </div>
    );
  }

  const on = !!v?.running;
  const starting = !!v?.starting || busy;

  return (
    <div className="mc-panel-body mc-server">
      <div className="mc-server-head">
        <span className={`mc-server-dot${on ? " on" : starting ? " wait" : ""}`} aria-hidden />
        <b>{on ? t("Server running") : starting ? t("Starting…") : t("Server stopped")}</b>
      </div>

      {on && (
        <div className="mc-server-address">
          {v?.address ? (
            <>
              <code>{v.address}</code>
              <button className="btn" onClick={() => copy(v.address!)}>{t("Copy")}</button>
            </>
          ) : (
            <span className="mc-modal-sub">{t("Getting the address…")}</span>
          )}
        </div>
      )}

      {!on && v && !v.eula && (
        <label className="mc-eula">
          <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
          <span>
            {t("I accept the")}{" "}
            <button className="link" type="button" onClick={() => openDoc("minecraft-eula")}>
              {t("Minecraft EULA")}
            </button>
          </span>
        </label>
      )}

      <div className="field-row">
        {on ? (
          <button className="btn" disabled={busy} onClick={() => act(() => mcServerStop(p.id))}>{t("Stop server")}</button>
        ) : (
          <button
            className="btn-primary"
            disabled={starting || !v || v.busy || (!v.eula && !accept)}
            onClick={() => act(() => mcServerStart(p.id, accept))}
          >
            {t("Start server")}
          </button>
        )}
      </div>
      {v?.busy && <p className="mc-modal-sub">{t("Another profile's server is running")}</p>}

      {!!v?.log.length && (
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
            if (line) act(() => mcServerCommand(p.id, line)).then(() => setCmd(""));
          }}
        >
          <input className="input" aria-label={t("Server command")} placeholder="say hi" value={cmd} onChange={(e) => setCmd(e.target.value)} spellCheck={false} />
          <button className="btn" type="submit" disabled={!cmd.trim()}>{t("Send")}</button>
        </form>
      )}
    </div>
  );
}
