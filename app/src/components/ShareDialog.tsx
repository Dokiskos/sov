import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { clipShare, friendsList, friendsMe, onShareProgress, type ClipFile, type Friend } from "../api";
import { t } from "../i18n";
import type { Notify } from "./Toast";

/** Pick friends and send them a clip (made smaller first when it's big). */
export function ShareDialog({ clip, notify, onClose, onFriends }: { clip: ClipFile; notify: Notify; onClose: () => void; onFriends: () => void }) {
  const [friends, setFriends] = useState<Friend[] | null>(null);
  const [signedIn, setSignedIn] = useState(true);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<string | null>(null);
  const [pct, setPct] = useState(0);

  useEffect(() => {
    friendsMe()
      .then((m) => {
        if (!m) return setSignedIn(false);
        friendsList().then((v) => setFriends(v.friends)).catch((e) => notify(t(String(e))));
      })
      .catch(() => setSignedIn(false));
    const off = onShareProgress((p) => {
      if (p.step === "compress") setProgress(t("Making it smaller to share…"));
      else {
        setProgress(t("Sending…"));
        setPct(p.total ? (p.done ?? 0) / p.total : 0);
      }
    });
    return () => void off.then((f) => f()).catch(() => {});
  }, [notify]);

  async function send() {
    setProgress(t("Sending…"));
    try {
      await clipShare(clip.path, [...pick]);
      notify(t("Sent to {n}", { n: pick.size }), "info");
      onClose();
    } catch (e) {
      notify(t(String(e)));
      setProgress(null);
    }
  }

  return createPortal(
    <div className="mc-backdrop share-backdrop" onPointerDown={(e) => e.target === e.currentTarget && !progress && onClose()}>
      <div className="mc-modal share" role="dialog" aria-modal="true" aria-label={t("Share clip")}>
        <h2>{t("Share clip")}</h2>
        <p className="share-name" title={clip.name}>{clip.name}</p>
        {!signedIn ? (
          <>
            <p className="field-help">{t("Pick a name on the Friends page first, then add your friends.")}</p>
            <div className="field-row">
              <button className="btn" onClick={onClose}>{t("Cancel")}</button>
              <button className="btn-primary" onClick={onFriends}>{t("Go to Friends")}</button>
            </div>
          </>
        ) : (
          <>
            {friends && !friends.length && <p className="field-help">{t("No friends yet. Send them your code.")}</p>}
            <ul className="share-friends">
              {friends?.map((f) => (
                <li key={f.id}>
                  <label className={pick.has(f.id) ? "on" : ""}>
                    <input
                      type="checkbox"
                      checked={pick.has(f.id)}
                      disabled={!!progress}
                      onChange={(e) => {
                        const n = new Set(pick);
                        if (e.target.checked) n.add(f.id);
                        else n.delete(f.id);
                        setPick(n);
                      }}
                    />
                    <span className="friend-avatar">{f.name[0]?.toUpperCase()}</span>
                    <b>{f.name}</b>
                    {f.online && <i className="friend-online">{t("Online")}</i>}
                  </label>
                </li>
              ))}
            </ul>
            {progress && (
              <div className="share-progress" role="status">
                <span>{progress}</span>
                <div className="mc-bar">
                  <i style={{ width: `${Math.round(pct * 100)}%` }} />
                </div>
              </div>
            )}
            <small className="field-help">{t("Friends can watch and save it for 7 days.")}</small>
            <div className="field-row">
              <button className="btn" disabled={!!progress} onClick={onClose}>{t("Cancel")}</button>
              <button className="btn-primary" disabled={!pick.size || !!progress} onClick={send}>{t("Send")}</button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
