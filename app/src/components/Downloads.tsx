import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { mcProfiles, mcRetry, type McProgress } from "../api";
import { statusText, useUpdateStatus } from "../update";
import { t } from "../i18n";

export function Downloads() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<McProgress[]>([]);
  const [names, setNames] = useState<Record<string,string>>({});
  const [retrying, setRetrying] = useState<string>();
  const update = useUpdateStatus();
  useEffect(() => {
    const off = listen<McProgress>("mc-progress", ({payload}) => {
      setRows(old => [payload, ...old.filter(r => r.id !== payload.id)]);
    });
    return () => { void off.then(stop => stop()).catch(() => {}); };
  }, []);
  const active = rows.some(r => r.step !== "done" && r.step !== "error") || update?.state === "downloading";
  function open() {
    dialog.current?.showModal();
    mcProfiles().then(list => {
      setNames(Object.fromEntries(list.map(p => [p.id,p.name])));
      setRows(old => [...old, ...list.filter(p => p.installing && !old.some(r => r.id === p.id))
        .map(p => ({ id:p.id, step:"loader" as const, percent:0 }))]);
    }).catch(() => {});
  }
  async function retry(id:string) {
    setRetrying(id);
    try { await mcRetry(id); }
    catch(e) { setRows(old => old.map(r => r.id === id ? {...r, message:String(e)} : r)); }
    finally { setRetrying(undefined); }
  }
  return <>
    <button className="win-btn sov-download" type="button" aria-label={t("Download center")} title={t("Download center")} onClick={open}>
      <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 1v10m-4-4 4 4 4-4M2 11v3h12v-3"/></svg>
      {active && <i />}
    </button>
    <dialog ref={dialog} className="sov-downloads" aria-label={t("Download center")}>
      <header><strong>{t("Download center")}</strong><button className="btn" onClick={() => dialog.current?.close()}>{t("Close")}</button></header>
      {statusText(update) && <p>SOV · {statusText(update)}</p>}
      {!rows.length && <p>{t("No Minecraft installations this session.")}</p>}
      {rows.map(r => <section key={r.id}>
        <b>{names[r.id] || r.id}</b>
        <span>{r.step === "error" ? t(r.message || "Installation failed") : t(r.step === "done" ? "Installed" : r.step === "mods" ? "Downloading mods" : "Installing loader")}</span>
        {r.step === "error" ? <button className="btn" disabled={!!retrying} onClick={() => retry(r.id)}>{t("Retry")}</button>
          : <progress max={100} value={r.percent} aria-label={names[r.id] || r.id}/>}
      </section>)}
      {rows.some(r => r.step === "done") && <button className="btn" onClick={() => setRows(old => old.filter(r => r.step !== "done"))}>{t("Clear completed")}</button>}
    </dialog>
  </>;
}
