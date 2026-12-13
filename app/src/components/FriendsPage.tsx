import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  artSrc,
  chatMessages,
  chatSend,
  chatsList,
  clipShare,
  clipsList,
  confirmDialog,
  friendsAccept,
  friendsList,
  friendsMe,
  friendsRegister,
  friendsRemove,
  friendsRemoveAvatar,
  friendsReport,
  friendsRequest,
  friendsSetAvatar,
  onFriendsNews,
  sharedDelete,
  sharedDownload,
  sharedInbox,
  type ChatMessage,
  type ChatSummary,
  type ClipFile,
  type Friend,
  type FriendMe,
  type FriendsView,
  type Game,
  type SharedClip,
} from "../api";
import { LANG, t } from "../i18n";
import { ClipViewer } from "./ClipViewer";
import { avatarUrl, prepareAvatar } from "../avatar";
import type { Notify } from "./Toast";

const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;
const daysLeft = (exp: number) => Math.max(0, Math.ceil((exp - Date.now() / 1000) / 86400));
const loc = LANG === "tr" ? "tr-TR" : "en-US";
const when = (s: number) => {
  const d = new Date(s * 1000);
  const today = new Date().toDateString() === d.toDateString();
  return today ? `${t("Today at")} ${d.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" })}` : d.toLocaleString(loc, { dateStyle: "short", timeStyle: "short" });
};
const clock = (s: number) => new Date(s * 1000).toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" });
const ICON = {
  x: "M6 6l12 12M18 6 6 18",
  ok: "M5 12.5l4.5 4.5L19 7.5",
  chat: "M4 5h16v11H9l-5 4z",
  friends: "M9 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 19.5c.7-3.2 3.1-5 6-5s5.3 1.8 6 5M15.5 5.3a3.4 3.4 0 0 1 0 6.4M17.5 14.8c1.7.7 2.9 2.3 3.4 4.7",
  copy: "M8 8h11v12H8zM5 16V4h11",
  clip: "M4 6h12v12H4zM16 10l5-3v10l-5-3",
  play: "M8 5.5v13l10.5-6.5z",
  send: "M4 12 20 4l-6 16-3-7z",
  save: "M12 4v11M7 10l5 5 5-5M5 20h14",
};
const Ico = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden>
    <path d={d} />
  </svg>
);

const COLORS = ["#5865f2", "#3ba55c", "#faa61a", "#ed4245", "#eb459e", "#9b59b6", "#1abc9c", "#e67e22"];
/** A round avatar in a colour of its own (from the name), with a status dot. */
function Avatar({ name, online, size = 36, id, pic }: { name: string; online?: boolean; size?: number; id?: string; pic?: string | null }) {
  const c = COLORS[[...name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % COLORS.length];
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (id && pic) avatarUrl(id, pic).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [id, pic]);
  return (
    <span className="dc-av" style={{ background: `linear-gradient(135deg, ${c}, color-mix(in srgb, ${c} 55%, #000))`, width: size, height: size, fontSize: size * 0.42 }} aria-hidden>
      {url ? <img src={url} alt="" /> : (name[0]?.toUpperCase() ?? "?")}
      {online !== undefined && <i className={`dc-dot${online ? " on" : ""}`} />}
    </span>
  );
}

/** Friends and direct messages: the conversations on the left, a chat or the friends list in the
 *  middle, who's playing on the right. Shared clips arrive in the chat. */
export function FriendsPage({ notify, games = [] }: { notify: Notify; games?: Game[] }) {
  const [me, setMe] = useState<FriendMe | null | undefined>(undefined);
  const [name, setName] = useState("");
  const [v, setV] = useState<FriendsView | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [inbox, setInbox] = useState<SharedClip[]>([]);
  const [open, setOpen] = useState<string | null>(null); // a friend's chat, or the friends list
  const [busy, setBusy] = useState<string | null>(null);
  const [picMenu, setPicMenu] = useState(false);
  const [picBusy, setPicBusy] = useState(false);

  const load = useCallback(() => {
    friendsList().then(setV).catch((e) => notify(t(String(e))));
    chatsList().then((c) => setChats(c ?? [])).catch(() => {});
    sharedInbox().then(setInbox).catch(() => {});
  }, [notify]);
  useEffect(() => {
    friendsMe().then(setMe).catch(() => setMe(null));
  }, []);
  useEffect(() => {
    if (!me) return;
    load();
    const off = onFriendsNews(() => load());
    const timer = setInterval(load, 10000);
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

  const friends = v?.friends ?? [];
  const byId = new Map(friends.map((f) => [f.id, f]));
  // conversations first (newest), then friends without one yet
  const dms = [...chats.filter((c) => byId.has(c.friend)).map((c) => ({ f: byId.get(c.friend)!, c })), ...friends.filter((f) => !chats.some((c) => c.friend === f.id)).map((f) => ({ f, c: null as ChatSummary | null }))];
  const friend = open ? byId.get(open) ?? null : null;
  const preview = (c: ChatSummary) => (c.kind === "clip" ? `🎬 ${t("Clip")}` : c.body);

  return (
    <section className="dc">
      <aside className="dc-dms">
        <button className={`dc-nav${!friend ? " on" : ""}`} onClick={() => setOpen(null)}>
          <Ico d={ICON.friends} />
          <span>{t("Friends")}</span>
          {!!v?.incoming.length && <i className="dc-badge">{v.incoming.length}</i>}
        </button>
        <h3 className="dc-dm-head">{t("Direct Messages")}</h3>
        <ul className="dc-dm-list">
          {dms.map(({ f, c }) => (
            <li key={f.id}>
              <button className={`dc-dm${open === f.id ? " on" : ""}${c?.unread ? " unread" : ""}`} onClick={() => setOpen(f.id)}>
                <Avatar name={f.name} online={f.online} size={34} id={f.id} pic={f.avatar} />
                <span className="dc-who">
                  <b>{f.name}</b>
                  <small>{c ? (c.mine ? `${t("You")}: ` : "") + preview(c) : f.online && f.playing ? t("Playing {game}", { game: f.playing }) : t(f.online ? "Online" : "Offline")}</small>
                </span>
                {!!c?.unread && <i className="dc-badge">{c.unread}</i>}
              </button>
            </li>
          ))}
          {v && !friends.length && <li className="dc-dm-empty">{t("Add a friend to start chatting.")}</li>}
        </ul>
        <div className="dc-me">
          <button className="dc-me-pic" aria-label={t("Profile picture")} title={t("Profile picture")} onClick={() => setPicMenu(!picMenu)}>
            <Avatar name={me.name} online size={34} id={me.id} pic={me.avatar} />
            {picBusy && <span className="spinner" />}
          </button>
          {picMenu && (
            <div className="dc-pic-menu">
              {me.avatar_blocked ? (
                <small>{t("Your pictures were removed after reports three times; you can't set a new one")}</small>
              ) : (
                <label className="dc-pic-item">
                  {t("Change picture")}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    hidden
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      setPicMenu(false);
                      setPicBusy(true);
                      try {
                        const v = await friendsSetAvatar(await prepareAvatar(file));
                        setMe({ ...me, avatar: v });
                        notify(t("Profile picture updated"), "info");
                      } catch (err) {
                        notify(t(err instanceof Error ? err.message : String(err)));
                      } finally {
                        setPicBusy(false);
                      }
                    }}
                  />
                </label>
              )}
              {me.avatar && (
                <button className="dc-pic-item" onClick={() => (setPicMenu(false), friendsRemoveAvatar().then(() => setMe({ ...me, avatar: null })).catch((e) => notify(t(String(e)))))}>
                  {t("Remove picture")}
                </button>
              )}
              <small>{t("Only your friends see it. It's checked on this PC first. A friend who reports it stops seeing it; it comes down only if several do.")}</small>
            </div>
          )}
          <span className="dc-who">
            <b>{me.name}</b>
            <small>#{me.code}</small>
          </span>
          <button className="dc-ico" aria-label={t("Copy")} title={t("Copy your code")} onClick={() => navigator.clipboard.writeText(me.code).then(() => notify(t("Code copied"), "info"))}>
            <Ico d={ICON.copy} />
          </button>
        </div>
      </aside>

      {friend ? (
        <Chat key={friend.id} me={me} friend={friend} notify={notify} onRead={load} />
      ) : (
        <FriendsHome me={me} v={v} inbox={inbox} busy={busy} run={run} notify={notify} onChat={setOpen} />
      )}

      <aside className="dc-side">
        <h2>{t("Active Now")}</h2>
        <ActiveNow friends={friends} games={games} onChat={setOpen} />
      </aside>
    </section>
  );
}

function ActiveNow({ friends, games, onChat }: { friends: Friend[]; games: Game[]; onChat: (id: string) => void }) {
  const playing = friends.filter((f) => f.online && f.playing);
  const art = useMemo(() => new Map(games.map((g) => [g.name.toLowerCase(), artSrc(g.art.hero ?? g.art.card)])), [games]);
  if (!playing.length)
    return (
      <div className="dc-quiet">
        <b>{t("It's quiet for now...")}</b>
        <small>{t("When a friend starts playing, you'll see it here.")}</small>
      </div>
    );
  return (
    <>
      {playing.map((f) => {
        const img = art.get(f.playing!.toLowerCase());
        return (
          <button key={f.id} className="dc-active" onClick={() => onChat(f.id)}>
            <span className="dc-active-art" style={img ? { backgroundImage: `url("${img}")` } : undefined} />
            <span className="dc-active-top">
              <Avatar name={f.name} online size={32} id={f.id} pic={f.avatar} />
              <span className="dc-who">
                <b>{f.name}</b>
                <small>{t("Playing {game}", { game: f.playing! })}</small>
              </span>
            </span>
          </button>
        );
      })}
    </>
  );
}

type Tab = "online" | "all" | "pending" | "clips" | "add";

function FriendsHome({
  me,
  v,
  inbox,
  busy,
  run,
  notify,
  onChat,
}: {
  me: FriendMe;
  v: FriendsView | null;
  inbox: SharedClip[];
  busy: string | null;
  run: (key: string, f: () => Promise<unknown>, done?: string) => Promise<void>;
  notify: Notify;
  onChat: (id: string) => void;
}) {
  const [tab, setTab] = useState<Tab>("online");
  const [filter, setFilter] = useState("");
  const [who, setWho] = useState("");
  const online = v?.friends.filter((f) => f.online) ?? [];
  const pending = (v?.incoming.length ?? 0) + (v?.outgoing.length ?? 0);
  const fresh = inbox.filter((c) => !c.seen).length;
  const shown = (tab === "online" ? online : v?.friends ?? []).filter((f) => f.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const tabs: [Exclude<Tab, "add">, string, number][] = [
    ["online", t("Online"), 0],
    ["all", t("All"), 0],
    ["pending", t("Pending"), v?.incoming.length ?? 0],
    ["clips", t("Clips"), fresh],
  ];
  const row = (f: Friend, actions: React.ReactNode, sub?: string, onClick?: () => void) => (
    <li key={f.id} className={`dc-row${f.online ? " on" : ""}`} onClick={onClick}>
      <Avatar name={f.name} online={f.online} id={f.id} pic={f.avatar} />
      <span className="dc-who">
        <b>{f.name}</b>
        <small>{sub ?? (f.online ? (f.playing ? t("Playing {game}", { game: f.playing }) : t("Online")) : t("Offline"))}</small>
      </span>
      <span className="dc-acts" onClick={(e) => e.stopPropagation()}>
        {actions}
      </span>
    </li>
  );
  const x = <Ico d={ICON.x} />;

  return (
    <div className="dc-main">
      <header className="dc-bar">
        <span className="dc-title">
          <Ico d={ICON.friends} />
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
          <div className="dc-mycode">
            <span>{t("Your code")}</span>
            <code>{me.code}</code>
            <button className="btn" onClick={() => navigator.clipboard.writeText(me.code).then(() => notify(t("Code copied"), "info"))}>{t("Copy")}</button>
          </div>
        </div>
      ) : (
        <div className="dc-list">
          {(tab === "online" || tab === "all") && (
            <>
              <input className="dc-search" placeholder={t("Search")} aria-label={t("Search")} value={filter} onChange={(e) => setFilter(e.target.value)} />
              <h3 className="dc-head">
                {tab === "online" ? t("Online") : t("All friends")} — {shown.length}
              </h3>
              {v && !shown.length && <p className="dc-empty">{tab === "online" ? t("No one's around right now.") : t("No friends yet. Send them your code.")}</p>}
              <ul>
                {shown.map((f) =>
                  row(
                    f,
                    <>
                      <button className="dc-ico" aria-label={t("Message {name}", { name: f.name })} title={t("Message")} onClick={() => onChat(f.id)}>
                        <Ico d={ICON.chat} />
                      </button>
                      <button
                        className="dc-ico danger"
                        aria-label={t("Remove {name} from friends?", { name: f.name })}
                        title={t("Remove")}
                        onClick={async () => (await confirmDialog(t("Remove {name} from friends?", { name: f.name }))) && run(f.id, () => friendsRemove(f.id))}
                      >
                        {x}
                      </button>
                    </>,
                    undefined,
                    () => onChat(f.id),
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
                        <Ico d={ICON.ok} />
                      </button>
                      <button className="dc-ico danger" aria-label={t("Decline")} title={t("Decline")} onClick={() => run(f.id, () => friendsRemove(f.id))}>
                        {x}
                      </button>
                    </>,
                    t("Incoming Friend Request"),
                  ),
                )}
                {v?.outgoing.map((f) =>
                  row(
                    f,
                    <button className="dc-ico danger" aria-label={t("Cancel")} title={t("Cancel")} onClick={() => run(f.id, () => friendsRemove(f.id))}>
                      {x}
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
                        {t("From {name}", { name: c.sender })} · {when(c.created)} · {mb(c.size)} · {t("{n} days left", { n: daysLeft(c.expires) })}
                      </small>
                    </span>
                    <span className="dc-acts show">
                      <button className="dc-save" disabled={busy === c.id} onClick={() => run(c.id, () => sharedDownload(c.id, c.name, c.sender, c.size), t("Saved to your clips"))}>
                        {busy === c.id ? t("Downloading…") : t("Save")}
                      </button>
                      <button className="dc-ico danger" aria-label={t("Delete")} title={t("Delete")} onClick={() => run(c.id, () => sharedDelete(c.id))}>
                        {x}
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
  );
}

/** One conversation: messages (grouped like Discord), clips as cards, and the message box. */
function Chat({ me, friend, notify, onRead }: { me: FriendMe; friend: Friend; notify: Notify; onRead: () => void }) {
  const [msgs, setMsgs] = useState<ChatMessage[] | null>(null);
  const [text, setText] = useState("");
  const [watching, setWatching] = useState<ClipFile | null>(null);
  const [getting, setGetting] = useState<string | null>(null);
  const [picker, setPicker] = useState<ClipFile[] | null>(null);
  const [sending, setSending] = useState(false);
  const last = useRef(0);
  const end = useRef<HTMLDivElement>(null);

  const pull = useCallback(() => {
    chatMessages(friend.id, last.current)
      .then((m) => {
        if (!m.length) return;
        last.current = m[m.length - 1].id;
        setMsgs((old) => [...(old ?? []), ...m]);
        onRead();
      })
      .catch((e) => notify(t(String(e))));
  }, [friend.id, notify, onRead]);
  useEffect(() => {
    chatMessages(friend.id, 0)
      .then((m) => {
        last.current = m.length ? m[m.length - 1].id : 0;
        setMsgs(m);
        onRead();
      })
      .catch((e) => (setMsgs([]), notify(t(String(e)))));
    const timer = setInterval(pull, 3000);
    return () => clearInterval(timer);
  }, [friend.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [msgs?.length]);

  async function send() {
    const body = text.trim();
    if (!body) return;
    setText("");
    try {
      await chatSend(friend.id, body);
      pull();
    } catch (e) {
      setText(body);
      notify(t(String(e)));
    }
  }

  async function watch(m: ChatMessage, save = false) {
    const c = m.clip!;
    setGetting(c.id);
    try {
      const path = await sharedDownload(c.id, c.name ?? "Clip", m.mine ? t("You") : friend.name, c.size ?? undefined);
      if (save) notify(t("Saved to your clips"), "info");
      else setWatching({ path, name: c.name ?? "Clip", size: c.size ?? 0, modified: m.created });
    } catch (e) {
      notify(t(String(e)));
    } finally {
      setGetting(null);
    }
  }

  async function share(c: ClipFile) {
    setPicker(null);
    setSending(true);
    try {
      await clipShare(c.path, [friend.id]);
      pull();
    } catch (e) {
      notify(t(String(e)));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="dc-main dc-chat">
      <header className="dc-bar">
        <Avatar name={friend.name} online={friend.online} size={28} id={friend.id} pic={friend.avatar} />
        <span className="dc-title">{friend.name}</span>
        <small className="dc-status">{friend.online ? (friend.playing ? t("Playing {game}", { game: friend.playing }) : t("Online")) : t("Offline")}</small>
        {friend.avatar && (
          <button
            className="dc-report"
            onClick={async () => {
              if (!(await confirmDialog(t("Report {name}'s profile picture as inappropriate?", { name: friend.name })))) return;
              friendsReport(friend.id).then(() => notify(t("Thanks, the picture was reported"), "info")).catch((e) => notify(t(String(e))));
            }}
          >
            {t("Report picture")}
          </button>
        )}
      </header>
      <div className="dc-msgs">
        <div className="dc-welcome">
          <Avatar name={friend.name} size={72} id={friend.id} pic={friend.avatar} />
          <h2>{friend.name}</h2>
          <p>{t("This is the beginning of your direct message history with {name}.", { name: friend.name })}</p>
        </div>
        {msgs?.map((m, i) => {
          const prev = msgs[i - 1];
          const head = !prev || prev.mine !== m.mine || m.created - prev.created > 300;
          const who = m.mine ? t("You") : friend.name;
          return (
            <div key={m.id} className={`dc-msg${head ? " head" : ""}`}>
              {head ? <Avatar name={m.mine ? me.name : friend.name} size={38} id={m.mine ? me.id : friend.id} pic={m.mine ? me.avatar : friend.avatar} /> : <span className="dc-time-side">{clock(m.created)}</span>}
              <div className="dc-msg-body">
                {head && (
                  <div className="dc-msg-top">
                    <b>{who}</b>
                    <small>{when(m.created)}</small>
                  </div>
                )}
                {m.kind === "text" ? (
                  <p>{m.text}</p>
                ) : (
                  <div className={`dc-embed${m.clip?.ready ? "" : " gone"}`}>
                    <button className="dc-embed-play" disabled={!m.clip?.ready || getting === m.clip?.id} onClick={() => watch(m)} aria-label={t("Watch")}>
                      {getting === m.clip?.id ? <span className="spinner" /> : <Ico d={ICON.play} />}
                    </button>
                    <span className="dc-embed-text">
                      <small>{t("Clip")}</small>
                      <b title={m.clip?.name ?? ""}>{m.clip?.name ?? t("Clip")}</b>
                      <small>{m.clip?.ready ? `${mb(m.clip.size ?? 0)} · ${t("{n} days left", { n: daysLeft(m.created + 7 * 86400) })}` : t("This clip has expired")}</small>
                    </span>
                    {m.clip?.ready && !m.mine && (
                      <button className="dc-ico" aria-label={t("Save")} title={t("Save to your clips")} disabled={getting === m.clip.id} onClick={() => watch(m, true)}>
                        <Ico d={ICON.save} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <form
        className="dc-compose"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <button
          type="button"
          className="dc-plus"
          aria-label={t("Send a clip")}
          title={t("Send a clip")}
          disabled={sending}
          onClick={() => (picker ? setPicker(null) : clipsList().then((c) => setPicker(c.slice(0, 12))).catch((e) => notify(t(String(e)))))}
        >
          {sending ? <span className="spinner" /> : <Ico d={ICON.clip} />}
        </button>
        {picker && (
          <div className="dc-picker">
            <b>{t("Send a clip")}</b>
            {!picker.length && <small>{t("No clips yet")}</small>}
            {picker.map((c) => (
              <button type="button" key={c.path} onClick={() => share(c)}>
                <Ico d={ICON.clip} />
                <span>{c.name}</span>
                <small>{mb(c.size)}</small>
              </button>
            ))}
          </div>
        )}
        <input maxLength={2000} placeholder={t("Message @{name}", { name: friend.name })} aria-label={t("Message @{name}", { name: friend.name })} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="dc-sendbtn" aria-label={t("Send")} disabled={!text.trim()}>
          <Ico d={ICON.send} />
        </button>
      </form>
      {watching && (
        <ClipViewer clip={watching} index={0} count={1} meta={friend.name} onNav={() => {}} onClose={() => setWatching(null)} />
      )}
    </div>
  );
}
