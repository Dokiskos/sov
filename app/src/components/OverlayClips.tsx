import { useEffect, useRef, useState } from "react";

import { clipShare, clipSrc, clipsList, onClipSaved, type ClipFile, type Friend, type Group } from "../api";
import { LANG, t } from "../i18n";
import type { Target } from "./FriendsPage";
import type { Notify } from "./Toast";

const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;
const when = (s: number) => new Date(s * 1000).toLocaleString(LANG === "tr" ? "tr-TR" : "en-US", { dateStyle: "medium", timeStyle: "short" });
const fmt = (s: number) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");
/** Recipient value: "d:<friend id>" or "g:<group id>"; empty when there is no conversation. */
const keyOf = (x: Target | null) => (x ? (x.kind === "dm" ? `d:${x.friend.id}` : `g:${x.group.id}`) : "");

interface Props {
  active: boolean;
  friends: Friend[];
  groups: Group[];
  target: Target | null;
  nick: (f: { id: string; name: string }) => string;
  notify: Notify;
}

/** Compact clip list for the in-game overlay: preview one, pick a recipient, send it explicitly. */
export function OverlayClips({ active, friends, groups, target, nick, notify }: Props) {
  const [clips, setClips] = useState<ClipFile[]>([]);
  const [picked, setPicked] = useState<ClipFile | null>(null);
  const [duration, setDuration] = useState(0);
  const [to, setTo] = useState(() => keyOf(target));
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const current = keyOf(target);

  // the list is read only while the overlay is shown
  useEffect(() => {
    if (!active) return;
    const load = () => clipsList().then((l) => setClips([...l].sort((a, b) => b.modified - a.modified))).catch((e) => notify(String(e)));
    load();
    const off = onClipSaved(load);
    return () => void off.then((f) => f());
  }, [active, notify]);

  // pause the preview when the overlay is hidden
  useEffect(() => {
    if (!active) video.current?.pause();
  }, [active]);

  const valid = friends.some(f => to === "d:" + f.id) || groups.some(g => to === "g:" + g.id);

  // Esc goes back to the list here, and is swallowed so the overlay itself stays open
  useEffect(() => {
    if (!picked || !active) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (!sending && !document.fullscreenElement) setPicked(null);
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [picked, active, sending]);

  // the upload happens only here, on an explicit send; a failure keeps the clip and the recipient
  async function send() {
    if (!picked || !valid || duration <= 0 || sending) return;
    const isGroup = to.startsWith("g:");
    const id = to.slice(2);
    setFailed(false);
    setSending(true);
    try {
      await clipShare(picked.path, isGroup ? [] : [id], isGroup ? id : undefined);
      notify(t("Clip sent"), "info");
      setPicked(null);
    } catch (e) {
      setFailed(true);
      notify(t(String(e)));
    } finally {
      setSending(false);
    }
  }

  if (picked)
    return (
      <section className="oc oc-preview" aria-label={picked.name}>
        <header className="oc-bar">
          <button type="button" className="oc-back" disabled={sending} onClick={() => setPicked(null)}>
            ← {t("Back")}
          </button>
          <b className="oc-title" title={picked.name}>{picked.name}</b>
        </header>
        <video
          key={picked.path}
          ref={video}
          className="oc-video"
          src={clipSrc(picked.path)}
          controls
          autoPlay
          preload="metadata"
          onLoadedMetadata={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : -1)}
          onError={() => setDuration(-1)}
        />
        <p className="oc-meta">
          {when(picked.modified)} · {mb(picked.size)} · {duration < 0 ? t("Preview unavailable") : duration ? fmt(duration) : "…"}
        </p>
        <div className="oc-send">
          <label className="oc-label">
            <span>{t("Send to")}</span>
            <select className="oc-select" value={valid ? to : ""} disabled={sending} onChange={(e) => setTo(e.target.value)}>
              {!valid && <option value="">{t("Choose a recipient")}</option>}
              {groups.length > 0 && (
                <optgroup label={t("Groups")}>
                  {groups.map((g) => (
                    <option key={g.id} value={`g:${g.id}`}>
                      {g.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {friends.length > 0 && (
                <optgroup label={t("Friends")}>
                  {friends.map((f) => (
                    <option key={f.id} value={`d:${f.id}`}>
                      {nick(f)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          <button type="button" className="oc-send-btn" disabled={!valid || duration <= 0 || sending} onClick={send}>
            {sending ? t("Sending…") : failed ? t("Retry") : t("Send")}
          </button>
        </div>
      </section>
    );

  return (
    <section className="oc" aria-label={t("Clips")}>
      <h3 className="oc-head">{t("Clips")}</h3>
      {!clips.length && <p className="oc-empty">{t("No clips yet")}</p>}
      <ul className="oc-list">
        {clips.map((c) => (
          <li key={c.path}>
            <button type="button" className="oc-row" onClick={() => (setFailed(false), setDuration(0), setTo(current), setPicked(c))}>
              <span className="oc-name">{c.name}</span>
              <small>
                {when(c.modified)} · {mb(c.size)}
              </small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
