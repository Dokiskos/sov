import { useCallback, useEffect, useState } from "react";

import { clipCut, clipDelete, clipRename, clipSrc, clipsList, clipsOpenFolder, getSettings, onClipSaved, type ClipFile, type ClipSettings } from "../api";
import { LANG, t } from "../i18n";
import type { Notify } from "./Toast";
import { ClipViewer } from "./ClipViewer";
import { ShareDialog } from "./ShareDialog";

const mb = (b: number) => `${(b / 1048576).toFixed(b < 10485760 ? 1 : 0)} MB`;
const when = (s: number) => new Date(s * 1000).toLocaleString(LANG === "tr" ? "tr-TR" : "en-US", { dateStyle: "medium", timeStyle: "short" });

export function ClipsPage({ notify, onFriends }: { notify: Notify; onFriends?: () => void }) {
  const [sharing, setSharing] = useState<ClipFile | null>(null);
  const [clips, setClips] = useState<ClipFile[] | null>(null);
  const [cfg, setCfg] = useState<ClipSettings>();
  const [playing, setPlaying] = useState<ClipFile | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  const load = useCallback(() => clipsList().then(setClips).catch((e) => notify(String(e))), [notify]);
  useEffect(() => {
    load();
    getSettings().then((s) => setCfg(s.clips)).catch(() => {});
    const off = onClipSaved(() => load());
    return () => void off.then((f) => f());
  }, [load]);

  async function rename(c: ClipFile, name: string) {
    setRenaming(null);
    if (!name.trim() || name.trim() === c.name) return;
    try {
      await clipRename(c.path, name.trim());
      load();
    } catch (e) {
      notify(String(e));
    }
  }

  async function remove(c: ClipFile) {
    try {
      await clipDelete(c.path);
      if (playing?.path === c.path) setPlaying(null);
      load();
    } catch (e) {
      notify(String(e));
    }
  }

  const open = (path: string | null) => clipsOpenFolder(path).catch((e) => notify(String(e)));

  return (
    <section className="settings clips">
      <div className="clips-head">
        <h1>{t("Clips")}</h1>
        <button className="btn" onClick={() => open(null)}>{t("Open folder")}</button>
      </div>
      {clips && clips.length === 0 && (
        <div className="empty">
          <p className="empty-title">{t("No clips yet")}</p>
          {cfg && (
            <p className="empty-sub">
              {cfg.enabled && cfg.keys[0] ? t("Press {key} to save the last {n} seconds.", { key: cfg.keys[0].hotkey, n: cfg.keys[0].seconds }) : t("Turn on clips in Settings.")}
            </p>
          )}
        </div>
      )}
      <ul className="clip-grid">
        {clips?.map((c) => (
          <li key={c.path} className="clip">
            <button className="clip-thumb" onClick={() => setPlaying(c)} aria-label={t("Play {name}", { name: c.name })}>
              <video src={`${clipSrc(c.path)}#t=1`} preload="metadata" muted />
              <span className="clip-play" aria-hidden>
                <svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z" /></svg>
              </span>
              <span className="clip-size" aria-hidden>{mb(c.size)}</span>
            </button>
            <div className="clip-actions">
              <button className="clip-act" aria-label={t("Rename")} title={t("Rename")} onClick={() => setRenaming(c.path)}>
                <svg viewBox="0 0 24 24" aria-hidden><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-4-4L4 16z" /></svg>
              </button>
              <button className="clip-act" aria-label={t("Show in folder")} title={t("Show in folder")} onClick={() => open(c.path)}>
                <svg viewBox="0 0 24 24" aria-hidden><path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" /></svg>
              </button>
              <button className="clip-act" aria-label={t("Share")} title={t("Share")} onClick={() => setSharing(c)}>
                <svg viewBox="0 0 24 24" aria-hidden><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M12 3v13M7 8l5-5 5 5" /></svg>
              </button>
              <button className="clip-act danger" aria-label={t("Delete")} title={t("Delete")} onClick={() => remove(c)}>
                <svg viewBox="0 0 24 24" aria-hidden><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
              </button>
            </div>
            {renaming === c.path ? (
              <input
                className="input clip-name-input"
                defaultValue={c.name}
                autoFocus
                aria-label={t("Name")}
                onBlur={(e) => rename(c, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") setRenaming(null);
                }}
              />
            ) : (
              <p className="clip-name" title={c.name}>{c.name}</p>
            )}
            <p className="clip-meta">{when(c.modified)}</p>
          </li>
        ))}
      </ul>
      {playing && clips && (
        <ClipViewer
          clip={playing}
          index={clips.findIndex((c) => c.path === playing.path)}
          count={clips.length}
          meta={`${when(playing.modified)} · ${mb(playing.size)}`}
          onNav={(step) => {
            const i = clips.findIndex((c) => c.path === playing.path) + step;
            if (clips[i]) setPlaying(clips[i]);
          }}
          onClose={() => setPlaying(null)}
          onFolder={() => open(playing.path)}
          onDelete={() => remove(playing)}
          onShare={() => setSharing(playing)}
          onCut={async (start, end, gif) => {
            try {
              const out = await clipCut(playing.path, start, end, gif);
              notify(gif ? t("GIF saved next to the clip") : t("Cut saved as a new clip"), "info");
              if (gif) open(out);
              else load();
            } catch (e) {
              notify(t(String(e)));
            }
          }}
        />
      )}
      {sharing && <ShareDialog clip={sharing} notify={notify} onClose={() => setSharing(null)} onFriends={() => onFriends?.()} />}
    </section>
  );
}
