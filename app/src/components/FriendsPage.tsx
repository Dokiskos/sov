import { useCallback, useEffect, useState } from "react";
import {
  confirmDialog,
  friendsAccept,
  friendsList,
  friendsMe,
  friendsRegister,
  friendsRemove,
  friendsRequest,
  onFriendsNews,
  sharedDelete,
  sharedDownload,
  sharedInbox,
  type FriendMe,
  type FriendsView,
  type SharedClip,
} from "../api";
import { LANG, t } from "../i18n";
import type { Notify } from "./Toast";

const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;
const daysLeft = (exp: number) => Math.max(0, Math.ceil((exp - Date.now() / 1000) / 86400));
const ago = (s: number) => new Date(s * 1000).toLocaleString(LANG === "tr" ? "tr-TR" : "en-US", { dateStyle: "medium", timeStyle: "short" });
const initial = (n: string) => n[0]?.toUpperCase() ?? "?";

/** Friends: your name and code, add by code or name, requests, who's online, and clips they sent. */
export function FriendsPage({ notify }: { notify: Notify }) {
  const [me, setMe] = useState<FriendMe | null | undefined>(undefined);
  const [name, setName] = useState("");
  const [who, setWho] = useState("");
  const [v, setV] = useState<FriendsView | null>(null);
  const [inbox, setInbox] = useState<SharedClip[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    friendsList().then(setV).catch((e) => notify(t(String(e))));
    sharedInbox().then(setInbox).catch(() => {});
  }, [notify]);
  useEffect(() => {
    friendsMe().then(setMe).catch(() => setMe(null));
  }, []);
  useEffect(() => {
    if (!me) return;
    load();
    const off = onFriendsNews(() => load());
    const timer = setInterval(load, 30000);
    return () => {
      clearInterval(timer);
      off.then((f) => f()).catch(() => {});
    };
  }, [me, load]);

  async function run(key: string, f: () => Promise<unknown>, done?: string) {
    setBusy(key);
    try {
      await f();
      if (done) notify(done, "info");
      load();
    } catch (e) {
      notify(t(String(e)));
    } finally {
      setBusy(null);
    }
  }

  if (me === undefined) return null;
  if (!me) {
    return (
      <section className="settings friends">
        <h1>{t("Friends")}</h1>
        <div className="friends-start">
          <div className="friends-hero" aria-hidden>
            <span>👋</span>
          </div>
          <h2>{t("Play together, share your best moments")}</h2>
          <p>{t("Pick a name. Friends add you with it or with your code, see when you're online and what you play, and you can send them clips.")}</p>
          <form
            className="field-row"
            onSubmit={(e) => {
              e.preventDefault();
              run("reg", async () => setMe(await friendsRegister(name)));
            }}
          >
            <input className="input" maxLength={20} placeholder={t("Your name")} aria-label={t("Your name")} value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn-primary" disabled={!/^[A-Za-z0-9_]{3,20}$/.test(name) || busy === "reg"}>{t("Start")}</button>
          </form>
          <small>{t("3–20 letters, digits or _. No e-mail or password: your account lives on this PC.")}</small>
        </div>
      </section>
    );
  }

  const online = v?.friends.filter((f) => f.online) ?? [];
  const offline = v?.friends.filter((f) => !f.online) ?? [];
  return (
    <section className="settings friends">
      <h1>{t("Friends")}</h1>
      <div className="friends-grid">
        <div className="friends-col">
          <section className="set-card friends-me">
            <span className="friend-avatar big">{initial(me.name)}</span>
            <div>
              <b>{me.name}</b>
              <small>
                {t("Your code")}: <code>{me.code}</code>
              </small>
            </div>
            <button className="btn" onClick={() => navigator.clipboard.writeText(me.code).then(() => notify(t("Code copied"), "info"))}>{t("Copy")}</button>
          </section>

          <section className="set-card">
            <h2 className="field-label">{t("Add a friend")}</h2>
            <form
              className="field-row"
              onSubmit={(e) => {
                e.preventDefault();
                run("add", () => friendsRequest(who), t("Request sent")).then(() => setWho(""));
              }}
            >
              <input className="input" maxLength={20} placeholder={t("Their code or name")} aria-label={t("Their code or name")} value={who} onChange={(e) => setWho(e.target.value)} />
              <button className="btn-primary" disabled={!who.trim() || busy === "add"}>{t("Add")}</button>
            </form>
            {!!v?.incoming.length && (
              <>
                <h3 className="field-label">{t("Requests")}</h3>
                <ul className="friend-list">
                  {v.incoming.map((f) => (
                    <li key={f.id}>
                      <span className="friend-avatar">{initial(f.name)}</span>
                      <b>{f.name}</b>
                      <button className="btn-primary" onClick={() => run(f.id, () => friendsAccept(f.id))}>{t("Accept")}</button>
                      <button className="btn" onClick={() => run(f.id, () => friendsRemove(f.id))}>{t("Decline")}</button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {!!v?.outgoing.length && (
              <p className="field-help">
                {t("Waiting for")}: {v.outgoing.map((f) => f.name).join(", ")}
              </p>
            )}
          </section>

          <section className="set-card">
            <h2 className="field-label">
              {t("Friends")} {v && <i className="friends-count">{online.length} / {v.friends.length} {t("online")}</i>}
            </h2>
            {v && !v.friends.length && <p className="field-help">{t("No friends yet. Send them your code.")}</p>}
            <ul className="friend-list">
              {[...online, ...offline].map((f) => (
                <li key={f.id} className={f.online ? "on" : ""}>
                  <span className="friend-avatar">
                    {initial(f.name)}
                    <i className="friend-dot" />
                  </span>
                  <span className="friend-text">
                    <b>{f.name}</b>
                    <small>{f.online ? (f.playing ? t("Playing {game}", { game: f.playing }) : t("Online")) : t("Offline")}</small>
                  </span>
                  <button
                    className="link friend-remove"
                    onClick={async () => (await confirmDialog(t("Remove {name} from friends?", { name: f.name }))) && run(f.id, () => friendsRemove(f.id))}
                  >
                    {t("Remove")}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <section className="set-card friends-inbox">
          <h2 className="field-label">{t("Shared with you")}</h2>
          {!inbox.length && <p className="field-help">{t("Clips friends send you show up here for 7 days. Share yours from the Clips page.")}</p>}
          <ul className="shared-list">
            {inbox.map((c) => (
              <li key={c.id} className={c.seen ? "" : "new"}>
                <span className="shared-icon" aria-hidden>▶</span>
                <span className="friend-text">
                  <b title={c.name}>{c.name}</b>
                  <small>
                    {t("From {name}", { name: c.sender })} · {ago(c.created)} · {mb(c.size)} · {t("{n} days left", { n: daysLeft(c.expires) })}
                  </small>
                </span>
                <button
                  className="btn-primary"
                  disabled={busy === c.id}
                  onClick={() => run(c.id, () => sharedDownload(c.id, c.name, c.sender), t("Saved to your clips"))}
                >
                  {busy === c.id ? t("Downloading…") : t("Save")}
                </button>
                <button className="btn" aria-label={t("Delete")} onClick={() => run(c.id, () => sharedDelete(c.id))}>✕</button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </section>
  );
}
