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
  type Friend,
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
  const [tab, setTab] = useState<"online" | "all" | "pending" | "clips" | "add">("online");
  const [filter, setFilter] = useState("");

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
  const pending = (v?.incoming.length ?? 0) + (v?.outgoing.length ?? 0);
  const fresh = inbox.filter((c) => !c.seen).length;
  const shown = (tab === "online" ? online : v?.friends ?? []).filter((f) => f.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const playing = online.filter((f) => f.playing);
  const tabs: ["online" | "all" | "pending" | "clips", string, number][] = [
    ["online", t("Online"), 0],
    ["all", t("All"), 0],
    ["pending", t("Pending"), v?.incoming.length ?? 0],
    ["clips", t("Clips"), fresh],
  ];
  const row = (f: Friend, actions: React.ReactNode, sub?: string) => (
    <li key={f.id} className={`dc-row${f.online ? " on" : ""}`}>
      <Avatar name={f.name} online={f.online} />
      <span className="dc-who">
        <b>{f.name}</b>
        <small>{sub ?? (f.online ? (f.playing ? t("Playing {game}", { game: f.playing }) : t("Online")) : t("Offline"))}</small>
      </span>
      <span className="dc-acts">{actions}</span>
    </li>
  );

  return (
    <section className="dc">
      <div className="dc-main">
        <header className="dc-bar">
          <span className="dc-title">
            <svg viewBox="0 0 24 24" aria-hidden><circle cx="9" cy="8.5" r="3.5" /><path d="M3 19.5c.7-3.2 3.1-5 6-5s5.3 1.8 6 5M15.5 5.3a3.4 3.4 0 0 1 0 6.4M17.5 14.8c1.7.7 2.9 2.3 3.4 4.7" /></svg>
            {t("Friends")}
          </span>
          <span className="dc-sep" />
          <div className="dc-tabs" role="tablist">
            {tabs.map(([k, label, badge]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={`dc-tab${tab === k ? " on" : ""}`} onClick={() => setTab(k)}>
                {label}
                {badge > 0 && <i className="dc-badge">{badge}</i>}
              </button>
            ))}
            <button role="tab" aria-selected={tab === "add"} className={`dc-tab dc-add${tab === "add" ? " on" : ""}`} onClick={() => setTab("add")}>
              {t("Add Friend")}
            </button>
          </div>
        </header>

        {tab === "add" ? (
          <div className="dc-addpage">
            <h2>{t("Add Friend")}</h2>
            <p>{t("You can add friends with their SOV name or code.")}</p>
            <form
              className="dc-addbox"
              onSubmit={(e) => {
                e.preventDefault();
                run("add", () => friendsRequest(who), t("Request sent")).then(() => setWho(""));
              }}
            >
              <input maxLength={20} placeholder={t("Their code or name")} aria-label={t("Their code or name")} value={who} onChange={(e) => setWho(e.target.value)} />
              <button className="dc-send" disabled={!who.trim() || busy === "add"}>{t("Send Friend Request")}</button>
            </form>
            <p className="dc-mycode">
              {t("Your code")}: <code>{me.code}</code>{" "}
              <button className="link" onClick={() => navigator.clipboard.writeText(me.code).then(() => notify(t("Code copied"), "info"))}>{t("Copy")}</button>
            </p>
          </div>
        ) : (
          <div className="dc-list">
            {tab !== "clips" && tab !== "pending" && (
              <input className="dc-search" placeholder={t("Search")} aria-label={t("Search")} value={filter} onChange={(e) => setFilter(e.target.value)} />
            )}
            {(tab === "online" || tab === "all") && (
              <>
                <h3 className="dc-head">
                  {tab === "online" ? t("Online") : t("All friends")} — {shown.length}
                </h3>
                {v && !shown.length && <p className="dc-empty">{tab === "online" ? t("No one's around right now.") : t("No friends yet. Send them your code.")}</p>}
                <ul>
                  {shown.map((f) =>
                    row(
                      f,
                      <button
                        className="dc-ico danger"
                        aria-label={t("Remove {name} from friends?", { name: f.name })}
                        title={t("Remove")}
                        onClick={async () => (await confirmDialog(t("Remove {name} from friends?", { name: f.name }))) && run(f.id, () => friendsRemove(f.id))}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
                      </button>,
                    ),
                  )}
                </ul>
              </>
            )}
            {tab === "pending" && (
              <>
                <h3 className="dc-head">{t("Pending")} — {pending}</h3>
                {!pending && <p className="dc-empty">{t("There are no pending friend requests.")}</p>}
                <ul>
                  {v?.incoming.map((f) =>
                    row(
                      f,
                      <>
                        <button className="dc-ico ok" aria-label={t("Accept")} title={t("Accept")} onClick={() => run(f.id, () => friendsAccept(f.id))}>
                          <svg viewBox="0 0 24 24" aria-hidden><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                        </button>
                        <button className="dc-ico danger" aria-label={t("Decline")} title={t("Decline")} onClick={() => run(f.id, () => friendsRemove(f.id))}>
                          <svg viewBox="0 0 24 24" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
                        </button>
                      </>,
                      t("Incoming Friend Request"),
                    ),
                  )}
                  {v?.outgoing.map((f) =>
                    row(
                      f,
                      <button className="dc-ico danger" aria-label={t("Cancel")} title={t("Cancel")} onClick={() => run(f.id, () => friendsRemove(f.id))}>
                        <svg viewBox="0 0 24 24" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
                      </button>,
                      t("Outgoing Friend Request"),
                    ),
                  )}
                </ul>
              </>
            )}
            {tab === "clips" && (
              <>
                <h3 className="dc-head">{t("Shared with you")} — {inbox.length}</h3>
                {!inbox.length && <p className="dc-empty">{t("Clips friends send you show up here for 7 days. Share yours from the Clips page.")}</p>}
                <ul>
                  {inbox.map((c) => (
                    <li key={c.id} className={`dc-row dc-clip${c.seen ? "" : " new"}`}>
                      <Avatar name={c.sender} />
                      <span className="dc-who">
                        <b title={c.name}>{c.name}</b>
                        <small>
                          {t("From {name}", { name: c.sender })} · {ago(c.created)} · {mb(c.size)} · {t("{n} days left", { n: daysLeft(c.expires) })}
                        </small>
                      </span>
                      <span className="dc-acts show">
                        <button className="dc-save" disabled={busy === c.id} onClick={() => run(c.id, () => sharedDownload(c.id, c.name, c.sender), t("Saved to your clips"))}>
                          {busy === c.id ? t("Downloading…") : t("Save")}
                        </button>
                        <button className="dc-ico danger" aria-label={t("Delete")} title={t("Delete")} onClick={() => run(c.id, () => sharedDelete(c.id))}>
                          <svg viewBox="0 0 24 24" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>

      <aside className="dc-side">
        <div className="dc-me">
          <Avatar name={me.name} online />
          <span className="dc-who">
            <b>{me.name}</b>
            <small>#{me.code}</small>
          </span>
          <button className="dc-ico" aria-label={t("Copy")} title={t("Copy")} onClick={() => navigator.clipboard.writeText(me.code).then(() => notify(t("Code copied"), "info"))}>
            <svg viewBox="0 0 24 24" aria-hidden><path d="M8 8h11v12H8zM5 16V4h11" /></svg>
          </button>
        </div>
        <h2>{t("Active Now")}</h2>
        {!playing.length ? (
          <div className="dc-quiet">
            <b>{t("It's quiet for now...")}</b>
            <small>{t("When a friend starts playing, you'll see it here.")}</small>
          </div>
        ) : (
          playing.map((f) => (
            <div key={f.id} className="dc-active">
              <div className="dc-active-top">
                <Avatar name={f.name} online />
                <span className="dc-who">
                  <b>{f.name}</b>
                  <small>{f.playing}</small>
                </span>
              </div>
              <div className="dc-active-game">
                <span className="dc-game-ico" aria-hidden>🎮</span>
                <span>
                  <b>{f.playing}</b>
                  <small>{t("Playing now")}</small>
                </span>
              </div>
            </div>
          ))
        )}
      </aside>
    </section>
  );
}

const COLORS = ["#5865f2", "#3ba55c", "#faa61a", "#ed4245", "#eb459e", "#9b59b6", "#1abc9c", "#e67e22"];
/** A round avatar in a colour of its own (from the name), with a status dot. */
function Avatar({ name, online }: { name: string; online?: boolean }) {
  const c = COLORS[[...name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % COLORS.length];
  return (
    <span className="dc-av" style={{ background: c }} aria-hidden>
      {initial(name)}
      {online !== undefined && <i className={`dc-dot${online ? " on" : ""}`} />}
    </span>
  );
}
