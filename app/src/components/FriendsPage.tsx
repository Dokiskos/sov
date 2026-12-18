import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  artSrc,
  chatMessages,
  chatMessage,
  chatSearch,
  chatReact,
  chatState,
  chatTyping,
  chatsList,
  EMOJIS,
  friendsLeaderboard,
  friendsProfile,
  chessGame,
  chessNew,
  clipShare,
  clipsList,
  confirmDialog,
  friendsAccept,
  friendsList,
  friendsMe,
  friendsRegister,
  friendsRemove,
  friendsRemoveAvatar,
  friendsDeleteAccount,
  friendsPresence,
  friendsSetMuted,
  friendsReport,
  friendsRequest,
  friendsHosting,
  friendsSetAvatar,
  groupCreate,
  groupLeave,
  groupMessages,
  groupsList,
  messageSend,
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
  type Group,
  type Invite,
  type BoardRow,
  type FriendProfile,
  type SharedClip,
  type Status,
  type Badge,
  type Banner,
  type Lobby,
  type ChatExtra,
  callStart,
  BANNERS,
  launchGame,
  lobbyAct,
  lobbyNew,
} from "../api";
import { LANG, t } from "../i18n";
import { playTime } from "../filter";
import { ClipViewer } from "./ClipViewer";
import { ChessPage, type OnlineChess } from "./ChessPage";
import { EmojiPicker, rememberEmoji } from "./EmojiPicker";
import { avatarUrl, prepareAvatar } from "../avatar";
import type { Notify } from "./Toast";
import "./chat-tools.css";
import "./profile-lobby.css";
import { PartyPanel } from "./PartyPanel";
import { titleKey } from "../titleKey";
import { McSyncCard, SharePicker } from "./minecraft/McSync";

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
/** Social themes: the page's own colours, kept on this PC. */
export const THEMES_SOCIAL = [
  ["default", "SOV"],
  ["midnight", "Midnight"],
  ["sunset", "Sunset"],
  ["forest", "Forest"],
  ["sakura", "Sakura"],
  ["ocean", "Ocean"],
  ["mono", "Mono"],
] as const;
type SocialTheme = (typeof THEMES_SOCIAL)[number][0];
const THEME_KEY = "sov-social-theme";
const MUTED_KEY = "sov-muted-chats";
export const readMuted = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(MUTED_KEY) ?? "[]");
  } catch {
    return [];
  }
};

// Local nicknames: per account, on this PC only. The real handle stays the identity everywhere else.
const nickKey = (account: string) => `sov-nicks-${account}`;
export const readNicks = (account: string): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(nickKey(account)) ?? "{}");
  } catch {
    return {};
  }
};
/** Whitelisted reaction GIFs, served from /reactions/{slug}.gif. Only the exact marker counts. */
export const GIFS = ["gg", "wow", "rip", "hype", "brb", "heart"] as const;
export const gifSlug = (s?: string | null) => GIFS.find((g) => s === `[gif:${g}]`);
const plain = (s: string) => (gifSlug(s) ? `🎞 ${t("GIF")}` : s);

const STATUS_LABEL: Record<Status | "offline", string> = { online: "Online", idle: "Idle", dnd: "Do Not Disturb", invisible: "Invisible", offline: "Offline" };
/** What a friend's row says under the name: their own status first, then the game. */
export function statusLine(f: Friend): string {
  if (!f.online) return t("Offline");
  if (f.custom_status) return f.custom_status;
  if (f.playing) return t("Playing {game}", { game: f.playing });
  return t(STATUS_LABEL[f.status ?? "online"]);
}

export function Avatar({ name, online, status, size = 36, id, pic }: { name: string; online?: boolean; status?: Status | "offline"; size?: number; id?: string; pic?: string | null }) {
  const st = status ?? (online === undefined ? undefined : online ? "online" : "offline");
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
      {st && <i className={`dc-dot s-${st}${st === "online" ? " on" : ""}`} title={t(STATUS_LABEL[st])} />}
    </span>
  );
}

/** Friends and direct messages: the conversations on the left, a chat or the friends list in the
 *  middle, who's playing on the right. Shared clips arrive in the chat. */
/** The party page in the sidebar (never a friend or group id: those are 16 hex digits). */
const PARTY = "party";

export function FriendsPage({ notify, games = [] }: { notify: Notify; games?: Game[] }) {
  const [me, setMe] = useState<FriendMe | null | undefined>(undefined);
  const [sureDelete, setSureDelete] = useState(false);
  const [name, setName] = useState("");
  const [v, setV] = useState<FriendsView | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [inbox, setInbox] = useState<SharedClip[]>([]);
  const [open, setOpen] = useState<string | null>(null); // a friend's or a group's chat, or the friends list
  const [groups, setGroups] = useState<Group[]>([]);
  const [partyInvites, setPartyInvites] = useState(0);
  const [making, setMaking] = useState(false);
  const [chess, setChess] = useState<(OnlineChess & { back: string }) | null>(null);
  const [profile, setProfile] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [picMenu, setPicMenu] = useState(false);
  const [statusMenu, setStatusMenu] = useState(false);
  // muted chats: no pop-ups for them; kept on this PC and told to the notifier
  const [muted, setMuted] = useState<string[]>(readMuted);
  useEffect(() => {
    localStorage.setItem(MUTED_KEY, JSON.stringify(muted));
    friendsSetMuted(muted).catch(() => {});
  }, [muted]);
  const toggleMute = (id: string) => setMuted((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  const [theme, setTheme] = useState<SocialTheme>(() => (localStorage.getItem(THEME_KEY) as SocialTheme) || "default");
  const presence = (p: Parameters<typeof friendsPresence>[0]) => {
    const before = me;
    if (me) setMe({ ...me, ...p });
    friendsPresence(p).catch((e) => (setMe(before), notify(t(String(e)))));
  };
  const [picBusy, setPicBusy] = useState(false);
  const [nicks, setNicks] = useState<Record<string, string>>({});
  useEffect(() => {
    setNicks(me?.id ? readNicks(me.id) : {});
  }, [me?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const nick = (f: { id: string; name: string }) => nicks[f.id] || f.name;
  const setNick = (fid: string, value: string) => {
    const next = { ...nicks };
    if (value.trim()) next[fid] = value.trim();
    else delete next[fid];
    setNicks(next);
    if (me?.id) localStorage.setItem(nickKey(me.id), JSON.stringify(next));
  };

  // one load at a time (the timer, news and actions all call it); a failure is toasted once until it works again
  const loading = useRef(false);
  const failed = useRef(false);
  const load = useCallback(() => {
    if (loading.current) return;
    loading.current = true;
    friendsList()
      // a reply that isn't the usual shape (e.g. a captive portal's page) must not break the lists
      .then((x) => ((failed.current = false), setV({ friends: x?.friends ?? [], incoming: x?.incoming ?? [], outgoing: x?.outgoing ?? [] })))
      .catch((e) => {
        if (!failed.current) notify(t(String(e)));
        failed.current = true;
      })
      .finally(() => (loading.current = false));
    chatsList().then((c) => setChats(c ?? [])).catch(() => {});
    groupsList().then((g) => setGroups(g ?? [])).catch(() => {});
    sharedInbox().then(setInbox).catch(() => {});
  }, [notify]);
  useEffect(() => {
    friendsMe().then(setMe).catch((e) => (setMe(null), notify(t(String(e)))));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const signedIn = !!me;
  useEffect(() => {
    if (!signedIn) return;
    load();
    const off = onFriendsNews((n) => (load(), typeof n?.party_invites === "number" && setPartyInvites(n.party_invites)));
    const timer = setInterval(load, 10000);
    return () => {
      clearInterval(timer);
      off.then((f) => f()).catch(() => {});
    };
  }, [signedIn, load]);

  // sign-up: one request at a time, and a failure stays on the form so it can be tried again
  const registering = useRef(false);
  const [regError, setRegError] = useState("");
  async function register() {
    if (registering.current || !/^[A-Za-z0-9_]{3,20}$/.test(name)) return;
    registering.current = true;
    setBusy("reg");
    setRegError("");
    try {
      setMe(await friendsRegister(name));
    } catch (e) {
      setRegError(t(e instanceof Error ? e.message : String(e)));
    } finally {
      registering.current = false;
      setBusy(null);
    }
  }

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

  if (me === undefined)
    return (
      <section className="settings friends">
        <h1>{t("Social")}</h1>
        <p role="status">{t("Loading your account…")}</p>
      </section>
    );
  if (!me) {
    return (
      <section className="settings friends">
        <h1>{t("Social")}</h1>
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
              register();
            }}
          >
            <input className="input" maxLength={20} placeholder={t("Your name")} aria-label={t("Your name")} value={name} readOnly={busy === "reg"} aria-busy={busy === "reg"} onChange={(e) => (setName(e.target.value), setRegError(""))} />
            <button className="btn-primary" disabled={!/^[A-Za-z0-9_]{3,20}$/.test(name) || busy === "reg"}>{busy === "reg" ? t("Starting…") : t("Start")}</button>
          </form>
          {busy === "reg" && <p role="status">{t("Contacting SOV's server…")}</p>}
          {regError && <p role="alert" className="friends-error">{regError}</p>}
          <small>{t("3–20 letters, digits or _. No e-mail or password: your account lives on this PC.")}</small>
        </div>
      </section>
    );
  }

  const friends = v?.friends ?? [];
  const byId = new Map(friends.map((f) => [f.id, f]));
  const dms = dmRows(friends, chats);
  const friend = open ? byId.get(open) ?? null : null;
  const group = open ? groups.find((g) => g.id === open) ?? null : null;
  const target = friend ? { kind: "dm" as const, friend } : group ? { kind: "group" as const, group } : null;
  async function openChess(id: string, opponent: string) {
    try {
      let v = await chessGame(id, "");
      if (v.status === "invited" && !v.invited_by_you) v = await chessGame(id, "accept");
      if (v.status === "invited") return notify(t("Waiting for {name} to accept", { name: opponent }), "info");
      setChess({ id, you: v.you, opponent, back: open ?? "" });
    } catch (e) {
      notify(t(String(e)));
    }
  }

  return (
    <section className={`dc theme-${theme}`}>
      <aside className="dc-dms">
        <button className={`dc-nav${!target ? " on" : ""}`} onClick={() => setOpen(null)}>
          <Ico d={ICON.friends} />
          <span>{t("Friends")}</span>
          {!!v?.incoming.length && <i className="dc-badge">{v.incoming.length}</i>}
        </button>
        <button className={`dc-nav${open === PARTY ? " on" : ""}`} onClick={() => setOpen(PARTY)}>
          <span className="dc-nav-emoji" aria-hidden>🎉</span>
          <span>{t("Party")}</span>
          {!!partyInvites && <i className="dc-badge" aria-label={t("Party invites: {n}", { n: partyInvites })}>{partyInvites}</i>}
        </button>
        <h3 className="dc-dm-head">
          {t("Direct Messages")}
          <button className="dc-newgroup" aria-label={t("New group")} title={t("New group")} onClick={() => setMaking(true)}>
            +
          </button>
        </h3>
        <DmList groups={groups} dms={dms} open={open} muted={muted} nick={nick} onOpen={setOpen} empty={!!v && !friends.length} />
        <div className="dc-me">
          <button className="dc-me-pic" aria-label={t("Profile picture")} title={t("Profile picture")} onClick={() => (setPicMenu(!picMenu), setSureDelete(false))}>
            <Avatar name={me.name} status={me.status ?? "online"} size={34} id={me.id} pic={me.avatar} />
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
              <button
                className="dc-pic-item danger"
                onClick={() => {
                  // asks twice: it can't be undone
                  if (!sureDelete) return setSureDelete(true);
                  friendsDeleteAccount()
                    .then(() => (setPicMenu(false), setMe(null), notify(t("Your account and everything on SOV's server is deleted"), "info")))
                    .catch((e) => notify(t(String(e))));
                }}
              >
                {sureDelete ? t("Click again: delete it all for good") : t("Delete my account")}
              </button>
            </div>
          )}
          <button className="dc-who dc-me-status" aria-label={t("Set status")} title={t("Set status")} onClick={() => (setStatusMenu(!statusMenu), setPicMenu(false))}>
            <b>{me.name}</b>
            <small>{me.custom_status || `#${me.code}`}</small>
          </button>
          {statusMenu && (
            <StatusMenu
              me={me}
              theme={theme}
              onTheme={(x) => (setTheme(x), localStorage.setItem(THEME_KEY, x))}
              onChange={presence}
              onProfile={() => (setStatusMenu(false), setProfile(me.id ?? null))}
              onClose={() => setStatusMenu(false)}
            />
          )}
          <button className="dc-ico" aria-label={t("Copy")} title={`${t("Copy your code")} #${me.code}`} onClick={() => navigator.clipboard.writeText(me.code).then(() => notify(t("Code copied"), "info"))}>
            <Ico d={ICON.copy} />
          </button>
        </div>
      </aside>

      {chess ? (
        <div className="dc-main dc-chess">
          <ChessPage key={chess.id} online={chess} onBack={() => (setChess(null), setOpen(chess.back || null))} />
        </div>
      ) : open === PARTY ? (
        <PartyPanel
          me={me}
          friends={friends}
          games={games}
          notify={notify}
          onInvites={setPartyInvites}
          chat={(g, p) => (
            <Chat key={g.id} me={me} target={{ kind: "group", group: g }} nick={nick} games={games} friends={friends} notify={notify} muted={muted.includes(g.id)} onMute={() => toggleMute(g.id)} onRead={() => {}} onLeave={() => {}} onChess={openChess} onProfile={setProfile} party={{ leader: p.you_leader }} />
          )}
        />
      ) : target ? (
        <Chat key={open!} me={me} target={target} nick={nick} games={games} friends={friends} notify={notify} muted={muted.includes(open!)} onMute={() => toggleMute(open!)} onRead={load} onLeave={() => (setOpen(null), load())} onChess={openChess} onProfile={setProfile} />
      ) : (
        <FriendsHome me={me} v={v} nick={nick} inbox={inbox} busy={busy} run={run} notify={notify} onChat={setOpen} onProfile={setProfile} />
      )}

      <aside className="dc-side">
        {profile ? (
          <ProfileCard key={profile} id={profile} mine={profile === me.id} onPresence={presence} nick={nicks[profile] ?? ""} onNick={(x) => setNick(profile, x)} games={games} notify={notify} onClose={() => setProfile(null)} onChat={(id) => (setProfile(null), setOpen(id))} />
        ) : (
          <>
            <h2>{t("Active Now")}</h2>
            <ActiveNow friends={friends} games={games} onChat={setOpen} notify={notify} />
          </>
        )}
      </aside>
      {making && <NewGroup friends={friends} notify={notify} onClose={() => setMaking(false)} onMade={(id) => (setMaking(false), load(), setOpen(id))} />}
    </section>
  );
}

/** My status, custom status, what friends may see, and the page's theme. */
function StatusMenu({ me, theme, onTheme, onChange, onProfile, onClose }: { me: FriendMe; theme: SocialTheme; onTheme: (t: SocialTheme) => void; onChange: (p: Parameters<typeof friendsPresence>[0]) => void; onProfile: () => void; onClose: () => void }) {
  const [custom, setCustom] = useState(me.custom_status ?? "");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && !(e.target as Element).closest?.(".dc-me-status") && onClose();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [onClose]);
  const saveCustom = () => custom.trim() !== (me.custom_status ?? "") && onChange({ custom_status: custom.trim() || null });
  const opts: [Status, string][] = [
    ["online", ""],
    ["idle", t("Shows you as away. SOV also does this after 10 minutes without mouse or keys.")],
    ["dnd", t("No message pop-ups. Friends see you're busy.")],
    ["invisible", t("You look offline, but can use everything.")],
  ];
  return (
    <div className="dc-status-menu" ref={box} role="dialog" aria-label={t("Set status")}>
      <button className="dc-status-opt dc-edit-profile" onClick={onProfile}>
        <span aria-hidden>✏️</span>
        <span>
          <b>{t("Edit profile")}</b>
          <small>{t("About me, banner and badges")}</small>
        </span>
      </button>
      <form
        className="dc-custom"
        onSubmit={(e) => {
          e.preventDefault();
          saveCustom();
        }}
      >
        <input maxLength={80} placeholder={t("What's on your mind?")} aria-label={t("Custom status")} value={custom} onChange={(e) => setCustom(e.target.value)} onBlur={saveCustom} />
        {custom && (
          <button type="button" className="dc-ico" aria-label={t("Clear status")} onClick={() => (setCustom(""), onChange({ custom_status: null }))}>
            ✕
          </button>
        )}
      </form>
      {opts.map(([s, sub]) => (
        <button key={s} className={`dc-status-opt${(me.status ?? "online") === s ? " on" : ""}`} onClick={() => onChange({ status: s })}>
          <i className={`dc-dot s-${s}`} aria-hidden />
          <span>
            <b>{t(STATUS_LABEL[s])}</b>
            {sub && <small>{sub}</small>}
          </span>
        </button>
      ))}
      <hr />
      <label className="dc-toggle">
        <span>
          <b>{t("Show what I'm playing")}</b>
          <small>{t("Friends see your game, and it counts on the weekly board.")}</small>
        </span>
        <input type="checkbox" role="switch" checked={me.share_game !== false} onChange={(e) => onChange({ share_game: e.target.checked })} />
      </label>
      <label className="dc-toggle">
        <span>
          <b>{t("Show servers I host")}</b>
          <small>{t("Friends can see and join a server you start.")}</small>
        </span>
        <input type="checkbox" role="switch" checked={me.share_server !== false} onChange={(e) => onChange({ share_server: e.target.checked })} />
      </label>
      <hr />
      <b className="dc-menu-h">{t("Theme")}</b>
      <div className="dc-themes" role="radiogroup" aria-label={t("Theme")}>
        {THEMES_SOCIAL.map(([k, label]) => (
          <button key={k} role="radio" aria-checked={theme === k} className={`dc-swatch theme-${k}${theme === k ? " on" : ""}`} title={label} onClick={() => onTheme(k)}>
            <i />
            <small>{label}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

function ActiveNow({ friends, games, onChat, notify }: { friends: Friend[]; games: Game[]; onChat: (id: string) => void; notify: Notify }) {
  const playing = friends.filter((f) => f.online && (f.playing || f.hosting));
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
        const game = f.playing ?? (f.hosting?.game === "terraria" ? "Terraria" : "Minecraft");
        const img = art.get(game.toLowerCase());
        return (
          <div key={f.id} className="dc-active" role="button" tabIndex={0} onClick={() => onChat(f.id)} onKeyDown={(e) => e.key === "Enter" && onChat(f.id)}>
            <span className="dc-active-art" style={img ? { backgroundImage: `url("${img}")` } : undefined} />
            <span className="dc-active-top">
              <Avatar name={f.name} online status={f.status} size={32} id={f.id} pic={f.avatar} />
              <span className="dc-who">
                <b>{f.name}</b>
                <small>{f.playing ? t("Playing {game}", { game: f.playing }) : t("Hosting a {game} server", { game })}</small>
              </span>
            </span>
            {f.hosting && (
              <button
                className="dc-join"
                onClick={(e) => {
                  e.stopPropagation();
                  join(f.hosting!, notify);
                }}
              >
                {t("Join {name}'s server", { name: f.name })}
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}

type Tab = "online" | "all" | "pending" | "clips" | "week" | "add";

function FriendsHome({
  me,
  v,
  nick,
  inbox,
  busy,
  run,
  notify,
  onChat,
  onProfile,
}: {
  me: FriendMe;
  v: FriendsView | null;
  nick: (f: Friend) => string;
  inbox: SharedClip[];
  busy: string | null;
  run: (key: string, f: () => Promise<unknown>, done?: string) => Promise<void>;
  notify: Notify;
  onChat: (id: string) => void;
  onProfile: (id: string) => void;
}) {
  const [tab, setTab] = useState<Tab>("online");
  const [board, setBoard] = useState<BoardRow[] | null>(null);
  useEffect(() => {
    if (tab === "week") friendsLeaderboard().then(setBoard).catch((e) => notify(t(String(e))));
  }, [tab, notify]);
  const [filter, setFilter] = useState("");
  const [who, setWho] = useState("");
  const online = v?.friends.filter((f) => f.online) ?? [];
  const pending = (v?.incoming.length ?? 0) + (v?.outgoing.length ?? 0);
  const fresh = inbox.filter((c) => !c.seen).length;
  const shown = (tab === "online" ? online : v?.friends ?? []).filter((f) => `${nick(f)} ${f.name}`.toLowerCase().includes(filter.trim().toLowerCase()));
  const tabs: [Exclude<Tab, "add">, string, number][] = [
    ["online", t("Online"), 0],
    ["all", t("All"), 0],
    ["pending", t("Pending"), v?.incoming.length ?? 0],
    ["clips", t("Clips"), fresh],
    ["week", t("This week"), 0],
  ];
  const row = (f: Friend, actions: React.ReactNode, sub?: string, onClick?: () => void) => (
    <li key={f.id} className={`dc-row${f.online ? " on" : ""}`} onClick={onClick}>
      <Avatar name={f.name} online={f.online} status={f.status} id={f.id} pic={f.avatar} />
      <span className="dc-who">
        <b title={nick(f) !== f.name ? f.name : undefined}>{nick(f)}</b>
        <small>{sub ?? statusLine(f)}</small>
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
          {tab === "week" && (
            <>
              <h3 className="dc-head">{t("Most played this week")}</h3>
              {board && !board.length && <p className="dc-empty">{t("Nobody has played yet this week. Play something through SOV!")}</p>}
              <ol className="dc-board">
                {board?.map((r, i) => (
                  <li key={r.id} className={r.me ? "me" : ""} onClick={() => onProfile(r.id)}>
                    <span className={`dc-rank r${i + 1}`}>{i + 1}</span>
                    <Avatar name={r.name} size={36} id={r.id} pic={r.avatar} />
                    <span className="dc-who">
                      <b>{r.me ? `${r.name} (${t("You")})` : r.name}</b>
                      <small>{r.top ? t("Mostly {game}", { game: r.top }) : ""}</small>
                    </span>
                    <span className="dc-hours">{playTime(r.seconds)}</span>
                    <span className="dc-bar-fill" style={{ width: `${(r.seconds / (board[0]?.seconds || 1)) * 100}%` }} />
                  </li>
                ))}
              </ol>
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

/** The main window offers profile selection. In the overlay, copy for the running game. */
function join(inv: Invite, notify: Notify) {
  if (inv.game === "minecraft" && !window.dispatchEvent(new CustomEvent("minecraft-invite", {
    detail: { address: inv.address, name: inv.name ?? "" }, cancelable: true,
  }))) return;
  navigator.clipboard
    .writeText(inv.address)
    .then(() =>
      notify(
        inv.game === "minecraft"
          ? t("Address copied: in Minecraft open Multiplayer → Direct Connection and paste it")
          : t("Address copied: in Terraria open Multiplayer → Join via IP and paste it"),
        "info",
      ),
    )
    .catch(() => notify(inv.address, "info"));
}

function InviteCard({ inv, mine, notify }: { inv: Invite; mine: boolean; notify: Notify }) {
  return (
    <div className="dc-embed dc-invite">
      <span className={`dc-game-badge ${inv.game}`} aria-hidden>{inv.game === "minecraft" ? "⛏" : "🌳"}</span>
      <span className="dc-embed-text">
        <small>{t(mine ? "You invited them to a server" : "Server invite")}</small>
        <b>{inv.name || (inv.game === "minecraft" ? "Minecraft" : "Terraria")}</b>
        <small className="dc-addr">{inv.address}</small>
      </span>
      {!mine && (
        <button className="dc-save" onClick={() => join(inv, notify)}>
          {t("Join")}
        </button>
      )}
    </div>
  );
}

export type Target = { kind: "dm"; friend: Friend } | { kind: "group"; group: Group };

/** Conversations first (newest), then friends without one yet. */
export const dmRows = (friends: Friend[], chats: ChatSummary[]) => {
  const byId = new Map(friends.map((f) => [f.id, f]));
  return [...chats.filter((c) => byId.has(c.friend)).map((c) => ({ f: byId.get(c.friend)!, c })), ...friends.filter((f) => !chats.some((c) => c.friend === f.id)).map((f) => ({ f, c: null as ChatSummary | null }))];
};
const preview = (c: ChatSummary) => (c.kind === "clip" ? `🎬 ${t("Clip")}` : c.kind === "invite" ? `🎮 ${t("Server invite")}` : c.kind === "chess" ? `♞ ${t("Chess")}` : c.kind === "lobby" ? `🎮 ${t("Game lobby")}` : c.kind === "mcsync" ? `⛏ ${t("Minecraft profile")}` : plain(c.body));

/** Groups, then conversations (newest first), then friends without one; on the Social page and in the overlay. */
export function DmList({ groups, dms, open, muted, nick, onOpen, empty }: { groups: Group[]; dms: { f: Friend; c: ChatSummary | null }[]; open: string | null; muted: string[]; nick: (f: Friend) => string; onOpen: (id: string) => void; empty: boolean }) {
  return (
    <ul className="dc-dm-list">
      {groups.map((g) => (
        <li key={g.id}>
          <button className={`dc-dm${open === g.id ? " on" : ""}${g.unread ? " unread" : ""}${muted.includes(g.id) ? " muted" : ""}`} onClick={() => onOpen(g.id)}>
            <span className="dc-group-ico" aria-hidden>#</span>
            <span className="dc-who">
              <b>{g.name}</b>
              <small>{g.last ? `${g.last.mine ? t("You") : g.last.sender_name}: ${g.last.kind === "text" ? plain(g.last.body) : g.last.kind === "clip" ? `🎬 ${t("Clip")}` : g.last.kind === "lobby" ? `🎮 ${t("Game lobby")}` : g.last.kind === "mcsync" ? `⛏ ${t("Minecraft profile")}` : `🎮 ${t("Server invite")}`}` : t("{n} members", { n: g.members.length })}</small>
            </span>
            {!!g.unread && <i className="dc-badge">{g.unread}</i>}
          </button>
        </li>
      ))}
      {dms.map(({ f, c }) => (
        <li key={f.id}>
          <button className={`dc-dm${open === f.id ? " on" : ""}${c?.unread ? " unread" : ""}${muted.includes(f.id) ? " muted" : ""}`} onClick={() => onOpen(f.id)}>
            <Avatar name={f.name} online={f.online} status={f.status} size={34} id={f.id} pic={f.avatar} />
            <span className="dc-who">
              <b title={nick(f) !== f.name ? f.name : undefined}>{nick(f)}</b>
              <small>{c ? (c.mine ? `${t("You")}: ` : "") + preview(c) : statusLine(f)}</small>
            </span>
            {!!c?.unread && <i className="dc-badge">{c.unread}</i>}
          </button>
        </li>
      ))}
      {empty && <li className="dc-dm-empty">{t("Add a friend to start chatting.")}</li>}
    </ul>
  );
}

/** One conversation (a friend or a group): messages grouped like Discord, clip / invite / chess cards, and the box. */
export function Chat({ active = true, onClips, me, target, nick, games, friends, notify, muted, onMute, onRead, onLeave, onChess, onProfile, party }: { active?: boolean; onClips?: () => void; party?: { leader: boolean }; me: FriendMe; target: Target; nick: (f: Friend) => string; games: Game[]; friends: Friend[]; notify: Notify; muted: boolean; onMute: () => void; onRead: () => void; onLeave: () => void; onChess: (id: string, opponent: string) => void; onProfile: (id: string) => void }) {
  const isGroup = target.kind === "group";
  const tid = isGroup ? target.group.id : target.friend.id;
  const title = isGroup ? target.group.name : nick(target.friend);
  const [msgs, setMsgs] = useState<ChatMessage[] | null>(null);
  const [text, setText] = useState("");
  const [watching, setWatching] = useState<ClipFile | null>(null);
  const [getting, setGetting] = useState<string | null>(null);
  const [menu, setMenu] = useState<"" | "plus" | "clips" | "gifs" | "lobby" | "clock" | "mcsync">("");
  const [lobbyQ, setLobbyQ] = useState("");
  // history search: debounced, and an answer that arrives after a newer query is dropped
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Awaited<ReturnType<typeof chatSearch>> | null>(null);
  const searchSeq = useRef(0);
  useEffect(() => {
    const seq = ++searchSeq.current;
    const query = q.trim();
    if (query.length < 2) return setHits(null);
    const timer = setTimeout(() => {
      chatSearch(tid, isGroup, query)
        .then((h) => seq === searchSeq.current && setHits(h))
        .catch((e) => seq === searchSeq.current && (setHits([]), notify(t(String(e)))));
    }, 300);
    return () => clearTimeout(timer);
  }, [q, tid]); // eslint-disable-line react-hooks/exhaustive-deps
  const [clips, setClips] = useState<ClipFile[]>([]);
  const [hosting, setHosting] = useState<Invite | null>(null);
  const [sending, setSending] = useState(false);
  const [extra, setExtra] = useState<ChatExtra>({ reactions: [], typing: [] });
  const scope = isGroup ? "g" : "d";
  const lastTyped = useRef(0);
  // the emoji picker: for the message box ("box") or to react to a message (its id)
  const [emojiFor, setEmojiFor] = useState<"box" | number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const react = (msg: number, e: string) => {
    rememberEmoji(e);
    chatReact(scope, tid, msg, e).then(() => pull()).catch((er) => notify(t(String(er))));
  };
  const last = useRef(0);
  const end = useRef<HTMLDivElement>(null);
  // Keep the latest message visible when the call or playback strip appears.
  const inPanel = !!onClips;
  useEffect(() => {
    const list = end.current?.parentElement;
    if (!inPanel || !list || typeof ResizeObserver === "undefined") return;
    let pinned = true;
    const remember = () => {
      if (list.clientHeight) pinned = list.scrollHeight - list.clientHeight - list.scrollTop < 12;
    };
    const observer = new ResizeObserver(() => {
      if (pinned && list.clientHeight) list.scrollTop = list.scrollHeight;
    });
    observer.observe(list);
    list.addEventListener("scroll", remember);
    return () => { observer.disconnect(); list.removeEventListener("scroll", remember); };
  }, [inPanel]);
  // Discord-style extras: replying to, editing, pinned list, the first unread, @ suggestions
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const [showPins, setShowPins] = useState(false);
  const [firstUnread, setFirstUnread] = useState<number | null>(null);
  useEffect(() => {
    if (!active || !onClips) return;
    const dismiss = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (watching) { if (!document.fullscreenElement) setWatching(null); }
      else if (emojiFor !== null) setEmojiFor(null);
      else if (menu) setMenu("");
      else if (searching) setSearching(false);
      else if (showPins) setShowPins(false);
      else if (editing) setEditing(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", dismiss, true);
    return () => window.removeEventListener("keydown", dismiss, true);
  }, [active, onClips, watching, emojiFor, menu, searching, showPins, editing]);
  const ticks = useRef(0);
  const people = isGroup ? target.group.members.filter((m) => m.id !== me.id).map((m) => m.name) : [target.friend.name];
  const mentionAt = /(^|\s)@([A-Za-z0-9_]{0,20})$/.exec(text.slice(0, input.current?.selectionStart ?? text.length));
  const suggestions = mentionAt ? people.filter((n) => n.toLowerCase().startsWith(mentionAt[2].toLowerCase())).slice(0, 6) : [];
  const fetchMsgs = (after: number) => (isGroup ? groupMessages(tid, after) : chatMessages(tid, after));

  /** New messages since the last one; every fifth time (or `all`) the whole page again, for edits, deletes and pins. */
  const pull = useCallback((all = false) => {
    chatState(scope, tid).then((x) => x && setExtra(x)).catch(() => {});
    const whole = all || ++ticks.current % 5 === 0;
    fetchMsgs(whole ? 0 : last.current)
      .then((m) => {
        if (whole) {
          last.current = m.length ? m[m.length - 1].id : 0;
          setMsgs(m);
          return;
        }
        if (!m.length) return;
        last.current = m[m.length - 1].id;
        setMsgs((old) => [...(old ?? []), ...m]);
        onRead();
      })
      .catch((e) => notify(t(String(e))));
  }, [tid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    chatState(scope, tid).then((x) => x && setExtra(x)).catch(() => {});
    fetchMsgs(0)
      .then((m) => {
        last.current = m.length ? m[m.length - 1].id : 0;
        // "new messages" starts at the first one I hadn't read
        const lastRead = isGroup ? target.group.last_read ?? 0 : null;
        setFirstUnread(m.find((x) => !x.mine && (lastRead === null ? x.read === false : x.id > lastRead))?.id ?? null);
        setMsgs(m);
        onRead();
      })
      .catch((e) => (setMsgs([]), notify(t(String(e)))));
  }, [tid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => pull(), 3000);
    return () => clearInterval(timer);
  }, [active, pull]);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [msgs?.length]);

  async function send(msg: { text?: string; invite?: Invite; mcsync?: string }) {
    try {
      await messageSend(tid, isGroup, { ...msg, reply_to: replyTo?.id });
      setReplyTo(null);
      pull();
    } catch (e) {
      notify(t(String(e)));
      throw e;
    }
  }
  async function act(action: "edit" | "delete" | "pin", m: ChatMessage, body?: string) {
    try {
      await chatMessage(action, scope, tid, m.id, body);
      pull(true);
    } catch (e) {
      notify(t(String(e)));
    }
  }
  /** The text with @mentions marked, mine stronger. */
  const withMentions = (s: string) =>
    s.split(/(@[A-Za-z0-9_]{3,20})/g).map((part, i) =>
      part.startsWith("@") && i % 2 ? (
        <span key={i} className={`dc-mention${part.slice(1).toLowerCase() === me.name.toLowerCase() ? " me" : ""}`}>
          {part}
        </span>
      ) : (
        part
      ),
    );
  const mentionsMe = (m: ChatMessage) => !m.mine && !!m.text && new RegExp(`(^|\\W)@${me.name}(\\W|$)`, "i").test(m.text);
  const pinned = msgs?.filter((m) => m.pinned) ?? [];
  function pickMention(name: string) {
    const el = input.current;
    const at = el?.selectionStart ?? text.length;
    const start = at - (mentionAt?.[2].length ?? 0);
    const next = `${text.slice(0, start)}${name} ${text.slice(at)}`;
    setText(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + name.length + 1, start + name.length + 1);
    });
  }

  async function sendText() {
    const body = text.trim();
    if (!body) return;
    setText("");
    await send({ text: body }).catch(() => setText(body));
  }

  async function watch(m: ChatMessage, from: string, save = false) {
    const c = m.clip!;
    setGetting(c.id);
    try {
      const path = await sharedDownload(c.id, c.name ?? "Clip", from, c.size ?? undefined);
      if (save) notify(t("Saved to your clips"), "info");
      else setWatching({ path, name: c.name ?? "Clip", size: c.size ?? 0, modified: m.created });
    } catch (e) {
      notify(t(String(e)));
    } finally {
      setGetting(null);
    }
  }

  async function shareClip(c: ClipFile) {
    setMenu("");
    setSending(true);
    try {
      await clipShare(c.path, isGroup ? [] : [tid], isGroup ? tid : undefined);
      pull();
    } catch (e) {
      notify(t(String(e)));
    } finally {
      setSending(false);
    }
  }

  async function openPlus() {
    if (menu) return setMenu("");
    setHosting(await friendsHosting().catch(() => null));
    setMenu("plus");
  }

  const nameOf = (m: ChatMessage) => (m.mine ? me.name : isGroup ? m.sender?.name ?? "?" : title);
  /** Who wrote a search hit: the API gives a handle or an id. */
  const authorOf = (s: string) => {
    if (s === me.id || s === me.name) return t("You");
    if (isGroup) return target.group.members.find((x) => x.id === s || x.name === s)?.name ?? s;
    return s === target.friend.id || s === target.friend.name ? title : s;
  };
  const avatarOf = (m: ChatMessage) => (m.mine ? { id: me.id, pic: me.avatar } : isGroup ? { id: m.sender?.id, pic: m.sender?.avatar } : { id: target.friend.id, pic: target.friend.avatar });

  return (
    <div className="dc-main dc-chat">
      <header className="dc-bar">
        {isGroup ? (
          <>
            <span className="dc-group-ico" aria-hidden>#</span>
            <span className="dc-title">{title}</span>
          </>
        ) : (
          <button className="dc-who-btn" onClick={() => onProfile(target.friend.id)} title={t("Profile")}>
            <Avatar name={title} online={target.friend.online} status={target.friend.status} size={28} id={target.friend.id} pic={target.friend.avatar} />
            <span className="dc-title">{title}</span>
          </button>
        )}
        <small className="dc-status">
          {isGroup
            ? t("{n} members", { n: target.group.members.length })
            : `${title !== target.friend.name ? `@${target.friend.name} · ` : ""}${statusLine(target.friend)}`}
        </small>
        <button
          className={`dc-ico dc-call-btn${extra.call ? " live" : ""}`}
          aria-label={extra.call ? t("Join the call") : t("Start a voice call")}
          title={extra.call ? t("Join the call ({n} in it)", { n: extra.call.members }) : t("Start a voice call")}
          onClick={() => callStart(tid, isGroup).catch((e) => notify(t(String(e))))}
        >
          📞
        </button>
        <button className={`dc-ico dc-search-btn${searching ? " on" : ""}`} aria-label={t("Search messages")} title={t("Search messages")} onClick={() => setSearching(!searching)}>
          🔍
        </button>
        {searching && (
          <div className="dc-pins dc-search">
            <input autoFocus maxLength={100} placeholder={t("Search this chat")} aria-label={t("Search messages")} value={q} onChange={(e) => setQ(e.target.value)} />
            {hits === null ? <small>{t("Type at least 2 letters.")}</small> : !hits.length && <small>{t("No messages found.")}</small>}
            {hits?.map((h) => (
              <div key={h.id} className="dc-pin">
                <small>
                  {authorOf(h.sender)} · {when(h.created)}
                </small>
                <p>{plain(h.text)}</p>
              </div>
            ))}
          </div>
        )}
        <button className={`dc-ico dc-mute-btn${muted ? " on" : ""}`} aria-label={muted ? t("Unmute") : t("Mute")} title={muted ? t("Unmute: show pop-ups again") : t("Mute: no pop-ups from this chat")} onClick={onMute}>
          {muted ? "🔕" : "🔔"}
        </button>
        <button className={`dc-ico dc-pins-btn${showPins ? " on" : ""}`} aria-label={t("Pinned messages")} title={t("Pinned messages")} onClick={() => setShowPins(!showPins)}>
          📌{!!pinned.length && <i>{pinned.length}</i>}
        </button>
        {showPins && (
          <div className="dc-pins">
            <b>{t("Pinned messages")}</b>
            {!pinned.length && <small>{t("Nothing pinned yet. Pin a message to keep it here.")}</small>}
            {pinned.map((m) => (
              <div key={m.id} className="dc-pin">
                <small>
                  {m.mine ? t("You") : nameOf(m)} · {when(m.created)}
                </small>
                <p>{plain(m.text ?? "") || (m.kind === "clip" ? `🎬 ${m.clip?.name ?? t("Clip")}` : m.kind === "invite" ? `🎮 ${t("Server invite")}` : m.kind === "lobby" ? `🎮 ${t("Game lobby")}` : m.kind === "mcsync" ? `⛏ ${t("Minecraft profile")}` : "♞")}</p>
                <button className="dc-link" onClick={() => act("pin", m)}>
                  {t("Unpin")}
                </button>
              </div>
            ))}
          </div>
        )}
        {party ? null : isGroup ? (
          <button
            className="dc-report"
            onClick={async () => (await confirmDialog(t("Leave {name}?", { name: title }))) && groupLeave(tid).then(onLeave).catch((e) => notify(t(String(e))))}
          >
            {t("Leave group")}
          </button>
        ) : (
          target.friend.avatar && (
            <button
              className="dc-report"
              onClick={async () => {
                if (!(await confirmDialog(t("Report {name}'s profile picture as inappropriate?", { name: title })))) return;
                friendsReport(tid).then(() => notify(t("Thanks, the picture was reported"), "info")).catch((e) => notify(t(String(e))));
              }}
            >
              {t("Report picture")}
            </button>
          )
        )}
      </header>
      <div className="dc-msgs">
        <div className="dc-welcome">
          {isGroup ? <span className="dc-group-ico big" aria-hidden>#</span> : <Avatar name={title} size={72} id={target.friend.id} pic={target.friend.avatar} />}
          <h2>{title}</h2>
          <p>
            {isGroup
              ? t("This is the start of {name}: {members}.", { name: title, members: target.group.members.map((m) => m.name).join(", ") })
              : t("This is the beginning of your direct message history with {name}.", { name: title })}
          </p>
        </div>
        {msgs?.map((m, i) => {
          const prev = msgs[i - 1];
          const head = !prev || nameOf(prev) !== nameOf(m) || m.created - prev.created > 300;
          const who = nameOf(m);
          const av = avatarOf(m);
          return (
            <Fragment key={m.id}>
            {m.id === firstUnread && (
              <div className="dc-new-line" role="separator">
                <span>{t("New messages")}</span>
              </div>
            )}
            {m.reply && (
              <div className="dc-reply-ref">
                <i aria-hidden />
                {m.reply.name ? (
                  <>
                    <b>@{m.reply.name}</b> <span>{m.reply.text === "clip" ? `🎬 ${t("Clip")}` : m.reply.text === "invite" ? `🎮 ${t("Server invite")}` : m.reply.text}</span>
                  </>
                ) : (
                  <span className="gone">{t("Original message was deleted")}</span>
                )}
              </div>
            )}
            <div className={`dc-msg${head || m.reply ? " head" : ""}${mentionsMe(m) ? " mention" : ""}${m.pinned ? " pinned" : ""}`}>
              {head || m.reply ? <Avatar name={who} size={38} id={av.id} pic={av.pic} /> : <span className="dc-time-side">{clock(m.created)}</span>}
              <div className="dc-msg-body">
                {(head || m.reply) && (
                  <div className="dc-msg-top">
                    <b>{m.mine ? t("You") : who}</b>
                    <small>{when(m.created)}</small>
                  </div>
                )}
                <span className="dc-react-bar" role="group" aria-label={t("React")}>
                  {EMOJIS.map((e) => (
                    <button key={e} aria-label={t("React {emoji}", { emoji: e })} onClick={() => react(m.id, e)}>
                      {e}
                    </button>
                  ))}
                  <button className="dc-react-more" aria-label={t("More reactions")} title={t("More reactions")} onClick={() => setEmojiFor(m.id)}>
                    +
                  </button>
                  <i className="dc-bar-sep" aria-hidden />
                  <button aria-label={t("Reply")} title={t("Reply")} onClick={() => (setReplyTo(m), input.current?.focus())}>
                    ↩
                  </button>
                  <button aria-label={m.pinned ? t("Unpin") : t("Pin")} title={m.pinned ? t("Unpin") : t("Pin")} onClick={() => act("pin", m)}>
                    📌
                  </button>
                  {m.mine && m.kind === "text" && (
                    <button aria-label={t("Edit")} title={t("Edit")} onClick={() => setEditing({ id: m.id, text: m.text ?? "" })}>
                      ✏️
                    </button>
                  )}
                  {m.mine && (
                    <button
                      aria-label={t("Delete")}
                      title={t("Delete")}
                      onClick={async () => (await confirmDialog(t("Delete this message? It can't be undone."))) && act("delete", m)}
                    >
                      🗑️
                    </button>
                  )}
                </span>
                {emojiFor === m.id && (
                  <EmojiPicker
                    className="for-react"
                    onClose={() => setEmojiFor(null)}
                    onPick={(e) => {
                      setEmojiFor(null);
                      react(m.id, e);
                    }}
                  />
                )}
                {m.kind === "text" &&
                  (editing?.id === m.id ? (
                    <form
                      className="dc-edit"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const body = editing.text.trim();
                        setEditing(null);
                        if (body && body !== m.text) act("edit", m, body);
                      }}
                    >
                      <input
                        autoFocus
                        maxLength={2000}
                        aria-label={t("Edit message")}
                        value={editing.text}
                        onChange={(e) => setEditing({ id: m.id, text: e.target.value })}
                        onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), setEditing(null))}
                      />
                      <small>{t("Enter to save · Esc to cancel")}</small>
                    </form>
                  ) : (
                    <p>
                      {gifSlug(m.text) ? <img className="dc-gif" src={`/reactions/${gifSlug(m.text)}.gif`} alt={`GIF: ${gifSlug(m.text)}`} loading="lazy" /> : withMentions(m.text ?? "")}
                      {m.edited && <small className="dc-edited"> {t("(edited)")}</small>}
                    </p>
                  ))}
                {m.kind === "invite" && m.invite && <InviteCard inv={m.invite} mine={m.mine} notify={notify} />}
                {m.kind === "mcsync" && m.mcsync && <McSyncCard id={m.mcsync} mine={m.mine} notify={notify} />}
                {m.kind === "lobby" && m.lobby && <LobbyCard id={m.lobby} games={games} notify={notify} />}
                {m.kind === "chess" && m.chess && (
                  <div className="dc-embed dc-chess-card">
                    <span className="dc-game-badge chess" aria-hidden>♞</span>
                    <span className="dc-embed-text">
                      <small>{t("Chess")}</small>
                      <b>{m.mine ? t("You challenged {name}", { name: title }) : t("{name} challenged you", { name: who })}</b>
                    </span>
                    <button className="dc-save" onClick={() => onChess(m.chess!, isGroup ? who : target.friend.name)}>
                      {m.mine ? t("Open") : t("Play")}
                    </button>
                  </div>
                )}
                {m.kind === "clip" && (
                  <div className={`dc-embed${m.clip?.ready ? "" : " gone"}`}>
                    <button className="dc-embed-play" disabled={!m.clip?.ready || getting === m.clip?.id} onClick={() => watch(m, m.mine ? t("You") : who)} aria-label={t("Watch")}>
                      {getting === m.clip?.id ? <span className="spinner" /> : <Ico d={ICON.play} />}
                    </button>
                    <span className="dc-embed-text">
                      <small>{t("Clip")}</small>
                      <b title={m.clip?.name ?? ""}>{m.clip?.name ?? t("Clip")}</b>
                      <small>{m.clip?.ready ? `${mb(m.clip.size ?? 0)} · ${t("{n} days left", { n: daysLeft(m.created + 7 * 86400) })}` : t("This clip has expired")}</small>
                    </span>
                    {m.clip?.ready && !m.mine && (
                      <button className="dc-ico" aria-label={t("Save")} title={t("Save to your clips")} disabled={getting === m.clip.id} onClick={() => watch(m, who, true)}>
                        <Ico d={ICON.save} />
                      </button>
                    )}
                  </div>
                )}
                {extra.reactions.some((r) => r.msg === m.id) && (
                  <span className="dc-reactions">
                    {extra.reactions
                      .filter((r) => r.msg === m.id)
                      .map((r) => (
                        <button key={r.emoji} className={r.mine ? "mine" : ""} title={r.names.join(", ")} onClick={() => chatReact(scope, tid, m.id, r.emoji).then(() => pull()).catch(() => {})}>
                          {r.emoji} <b>{r.count}</b>
                        </button>
                      ))}
                  </span>
                )}
              </div>
            </div>
            </Fragment>
          );
        })}
        <div ref={end} />
      </div>
      <form
        className="dc-compose"
        onSubmit={(e) => {
          e.preventDefault();
          sendText();
        }}
      >
        <button type="button" className="dc-plus" aria-label={t("More")} title={t("More")} disabled={sending} onClick={openPlus}>
          {sending ? <span className="spinner" /> : <Ico d="M12 5v14M5 12h14" />}
        </button>
        {menu === "plus" && (
          <div className="dc-picker">
            <button type="button" onClick={onClips ? () => { setMenu(""); onClips(); } : () => clipsList().then((c) => (setClips(c.slice(0, 12)), setMenu("clips"))).catch((e) => notify(t(String(e))))}>
              <Ico d={ICON.clip} />
              <span>{t("Send a clip")}</span>
            </button>
            <button type="button" onClick={() => setMenu("gifs")}>
              <span className="dc-pick-ico">🎞</span>
              <span>{t("Send a GIF")}</span>
            </button>
            {/* in a party only the leader picks the game */}
            {(!party || party.leader) && (
              <button type="button" onClick={() => (setLobbyQ(""), setMenu("lobby"))}>
                <span className="dc-pick-ico">🕹</span>
                <span>{t("Start a game lobby")}</span>
              </button>
            )}
            <button type="button" disabled={!hosting} onClick={() => (setMenu(""), hosting && send({ invite: hosting }).catch(() => {}))}>
              <span className="dc-pick-ico">🎮</span>
              <span>{hosting ? t("Invite to my {game} server", { game: hosting.game === "minecraft" ? "Minecraft" : "Terraria" }) : t("Start a server to invite friends")}</span>
            </button>
            <button type="button" onClick={() => setMenu("mcsync")}>
              <span className="dc-pick-ico">⛏</span>
              <span>{t("Share a Minecraft profile")}</span>
            </button>
            {!isGroup && <button type="button" onClick={() => setMenu("clock")}>
              <span className="dc-pick-ico">♞</span>{t("Challenge to chess")}
            </button>}
          </div>
        )}
        {menu === "mcsync" && <SharePicker notify={notify} onPick={(id) => (setMenu(""), send({ mcsync: id }).catch(() => {}))} />}
        {menu === "clock" && (
          <div className="dc-picker dc-plus">
            {[["1+1", "1 + 1"], ["5", t("5 min")], ["none", t("Unlimited")]].map(([clock, label]) =>
              <button key={clock} type="button" onClick={() => {
                setMenu("");
                chessNew(tid, clock).then(() => pull()).catch((e) => notify(t(String(e))));
              }}>♞ {label}</button>)}
          </div>
        )}
        {menu === "lobby" && (
          <div className="dc-picker dc-lobby-pick">
            <b>{t("Start a game lobby")}</b>
            <input autoFocus maxLength={80} placeholder={t("Find a game")} aria-label={t("Find a game")} value={lobbyQ} onChange={(e) => setLobbyQ(e.target.value)} />
            {!games.length && <small>{t("No games in your library")}</small>}
            {games
              .filter((g) => g.name.toLowerCase().includes(lobbyQ.trim().toLowerCase()))
              .slice(0, 8)
              .map((g) => (
                <button type="button" key={g.id} onClick={() => (setMenu(""), lobbyNew(tid, isGroup, g.name).then(() => pull()).catch((e) => notify(t(String(e)))))}>
                  <span className="dc-pick-ico">🎮</span>
                  <span>{g.name}</span>
                </button>
              ))}
          </div>
        )}
        {menu === "gifs" && (
          <div className="dc-picker dc-gifs">
            <b>{t("Send a GIF")}</b>
            <div className="dc-gif-grid">
              {GIFS.map((g) => (
                <button type="button" key={g} aria-label={`GIF: ${g}`} title={g} onClick={() => (setMenu(""), send({ text: `[gif:${g}]` }).catch(() => {}))}>
                  <img src={`/reactions/${g}.gif`} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          </div>
        )}
        {menu === "clips" && (
          <div className="dc-picker">
            <b>{t("Send a clip")}</b>
            {!clips.length && <small>{t("No clips yet")}</small>}
            {clips.map((c) => (
              <button type="button" key={c.path} onClick={() => shareClip(c)}>
                <Ico d={ICON.clip} />
                <span>{c.name}</span>
                <small>{mb(c.size)}</small>
              </button>
            ))}
          </div>
        )}
        {replyTo && (
          <div className="dc-replying">
            <span>
              {t("Replying to")} <b>{replyTo.mine ? t("You") : nameOf(replyTo)}</b>
            </span>
            <button type="button" className="dc-ico" aria-label={t("Cancel reply")} onClick={() => setReplyTo(null)}>
              ✕
            </button>
          </div>
        )}
        {!!suggestions.length && (
          <div className="dc-picker dc-suggest" role="listbox" aria-label={t("Mention")}>
            {suggestions.map((n) => (
              <button type="button" role="option" aria-selected={false} key={n} onClick={() => pickMention(n)}>
                <Avatar name={n} size={22} />
                <span>{n}</span>
              </button>
            ))}
          </div>
        )}
        {!!extra.typing.length && (
          <span className="dc-typing" role="status">
            <i />
            <i />
            <i />
            {extra.typing.length === 1 ? t("{name} is typing…", { name: extra.typing[0] }) : t("{names} are typing…", { names: extra.typing.join(", ") })}
          </span>
        )}
        <input
          ref={input}
          maxLength={2000}
          placeholder={t(isGroup ? "Message #{name}" : "Message @{name}", { name: isGroup ? title : target.friend.name })}
          aria-label={t(isGroup ? "Message #{name}" : "Message @{name}", { name: isGroup ? title : target.friend.name })}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            // tell the others at most every 3 s
            if (e.target.value && Date.now() - lastTyped.current > 3000) {
              lastTyped.current = Date.now();
              chatTyping(scope, tid).catch(() => {});
            }
          }}
        />
        <button type="button" className="dc-plus" aria-label={t("Emoji")} title={t("Emoji")} onClick={() => setEmojiFor(emojiFor === "box" ? null : "box")}>
          <span className="dc-emoji-ico">😊</span>
        </button>
        {emojiFor === "box" && (
          <EmojiPicker
            className="for-box"
            onClose={() => setEmojiFor(null)}
            onPick={(e) => {
              // in at the cursor, which stays after it
              const el = input.current;
              const at = el?.selectionStart ?? text.length;
              const next = text.slice(0, at) + e + text.slice(el?.selectionEnd ?? at);
              setText(next);
              requestAnimationFrame(() => {
                el?.focus();
                el?.setSelectionRange(at + e.length, at + e.length);
              });
            }}
          />
        )}
        <button className="dc-sendbtn" aria-label={t("Send")} disabled={!text.trim()}>
          <Ico d={ICON.send} />
        </button>
      </form>
      {watching && <ClipViewer clip={watching} index={0} count={1} meta={title} onNav={() => {}} onClose={() => setWatching(null)} />}
      {friends.length === 0 && null}
    </div>
  );
}

/** Picks friends and a name for a new group chat. */
function NewGroup({ friends, notify, onClose, onMade }: { friends: Friend[]; notify: Notify; onClose: () => void; onMade: (id: string) => void }) {
  const [name, setName] = useState("");
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // on <body>: inside the page its entrance animation would clip it
  return createPortal(
    <div className="mc-backdrop share-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mc-modal share" role="dialog" aria-modal="true" aria-label={t("New group")}>
        <h2>{t("New group")}</h2>
        <input className="input" maxLength={40} placeholder={t("Group name")} aria-label={t("Group name")} value={name} onChange={(e) => setName(e.target.value)} />
        {!friends.length && <p className="field-help">{t("No friends yet. Send them your code.")}</p>}
        <ul className="share-friends">
          {friends.map((f) => (
            <li key={f.id}>
              <label className={pick.has(f.id) ? "on" : ""}>
                <input
                  type="checkbox"
                  checked={pick.has(f.id)}
                  onChange={(e) => {
                    const n = new Set(pick);
                    if (e.target.checked) n.add(f.id);
                    else n.delete(f.id);
                    setPick(n);
                  }}
                />
                <Avatar name={f.name} size={30} id={f.id} pic={f.avatar} />
                <b>{f.name}</b>
              </label>
            </li>
          ))}
        </ul>
        <small className="field-help">{t("Up to 9 friends.")}</small>
        <div className="field-row">
          <button className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button
            className="btn-primary"
            disabled={!name.trim() || !pick.size || pick.size > 9 || busy}
            onClick={async () => {
              setBusy(true);
              try {
                onMade((await groupCreate(name.trim(), [...pick])).id);
              } catch (e) {
                notify(t(String(e)));
                setBusy(false);
              }
            }}
          >
            {t("Create")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const BANNER_LABEL: Record<Banner, string> = { sunset: "Sunset", ocean: "Ocean", forest: "Forest", sakura: "Sakura", midnight: "Midnight", gold: "Gold", ember: "Ember" };
/** icon, name, how it's earned */
const BADGES: Record<Badge, [string, string, string]> = {
  early: ["🌱", "Early member", "Joined SOV in 2026"],
  social: ["🤝", "Social", "Has 5 or more friends"],
  chess: ["♞", "Chess winner", "Beat a friend at chess"],
  player: ["🎮", "10 hours played", "Played 10 hours or more"],
  explorer: ["🧭", "Explorer", "Played 5 different games for 30 minutes or more"],
  marathon: ["🏅", "Marathoner", "Played 50 hours or more"],
};
const HOUR_BADGES: Badge[] = ["player", "marathon"];

/** A game lobby posted in a chat: friends join, the host starts it, and SOV opens the game for everyone in it who has it. */
export function LobbyCard({ id, games, notify }: { id: string; games: Game[]; notify: Notify }) {
  const [l, setL] = useState<Lobby | null>(null);
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const wasOpen = useRef(false);
  const alive = useRef(true);
  const epoch = useRef(0); // bumped by every action and id change: older responses are stale and dropped
  const acting = useRef(false);
  const polling = useRef(true); // stops only on a terminal state (gone, started, closed), never on a transient error
  const mine = useRef(games);
  mine.current = games;
  // the name as written, else the same game under its other store's name ("Valheim™" here, "Valheim" there)
  const find = (game: string) => {
    const exact = mine.current.find((g) => g.name.toLowerCase() === game.toLowerCase());
    if (exact) return exact;
    const key = titleKey(game);
    return key ? mine.current.find((g) => titleKey(g.name) === key) : undefined;
  };
  const play = (x: Lobby) => {
    const g = find(x.game);
    if (!g) return notify(t("You don't have {game} in your library", { game: x.game }));
    launchGame(g.id).catch((e) => notify(t(String(e))));
  };
  const show = (x: Lobby) => {
    // started while this card was on screen: open the game (otherwise the card offers Play)
    if (x.status === "started" && wasOpen.current && x.you_in) play(x);
    wasOpen.current = x.status === "open";
    polling.current = x.status === "open";
    setReconnecting(false);
    setL(x);
  };
  const showRef = useRef(show);
  showRef.current = show;
  const end = () => {
    wasOpen.current = false;
    polling.current = false;
    setReconnecting(false);
    setGone(true);
  };
  const endRef = useRef(end);
  endRef.current = end;
  useEffect(() => {
    alive.current = true;
    epoch.current++;
    let live = true;
    acting.current = false;
    polling.current = true;
    wasOpen.current = false;
    setL(null);
    setGone(false);
    setBusy(false);
    setReconnecting(false);
    let reading = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      timer = undefined;
      if (!live || !polling.current) return;
      // one read at a time, never while an action is in flight; retry transient failures on the normal interval
      if (reading || acting.current) return schedule();
      reading = true;
      const mark = epoch.current;
      lobbyAct(id, "")
        .then(
          (x) => alive.current && epoch.current === mark && showRef.current(x),
          (e) => {
            if (!alive.current || epoch.current !== mark) return;
            if (String(e).includes("No such lobby")) endRef.current();
            else setReconnecting(true); // keep the current lobby on screen
          },
        )
        .finally(() => {
          reading = false;
          if (live && polling.current) schedule();
        });
    };
    const schedule = () => {
      if (!timer) timer = setTimeout(tick, 4000);
    };
    tick();
    return () => {
      live = false;
      alive.current = false;
      if (timer) clearTimeout(timer);
    };
  }, [id]);
  const act = (a: "join" | "leave" | "start" | "close" | "ready" | "unready") => {
    const mark = ++epoch.current; // any read already in flight is now stale
    acting.current = true;
    setBusy(true);
    lobbyAct(id, a)
      .then((x) => alive.current && epoch.current === mark && show(x))
      .catch((e) => {
        if (!alive.current || epoch.current !== mark) return;
        if (String(e).includes("No such lobby")) end();
        else notify(t(String(e)));
      })
      .finally(() => {
        if (!alive.current || epoch.current !== mark) return;
        acting.current = false;
        setBusy(false);
      });
  };
  const g = l && find(l.game);
  const art = g ? artSrc(g.art.card ?? g.art.hero) : null;
  return (
    <div className={`dc-embed dc-lobby${l ? ` ${l.status}` : ""}${gone ? " gone" : ""}`}>
      <span className="dc-game-badge lobby" style={art ? { backgroundImage: `url("${art}")` } : undefined} aria-hidden>
        {art ? "" : "🎮"}
      </span>
      <span className="dc-embed-text">
        {gone ? (
          <>
            <small>{t("Game lobby")}</small>
            <b>{t("This lobby has ended")}</b>
          </>
        ) : !l ? (
          <>
            <span className="spinner" />
            {reconnecting && <small className="dc-lobby-reconnect" role="status">{t("Reconnecting…")}</small>}
          </>
        ) : (
          <>
            <small>{l.status === "open" ? t("Game lobby · {n}/{max}", { n: l.members.length, max: l.max }) : l.status === "started" ? t("Started") : t("Closed")}</small>
            <b>{l.game}</b>
            <small className="dc-lobby-who">{l.members.map((m) => (m.ready ? `${m.name} ✓` : m.name)).join(", ")}</small>
            {l.status === "open" && l.ready !== undefined && (
              <small className="dc-lobby-ready" aria-live="polite">
                {t("{n}/{max} ready", { n: l.ready, max: l.members.length })}
              </small>
            )}
            {reconnecting && l.status === "open" && <small className="dc-lobby-reconnect" role="status">{t("Reconnecting…")}</small>}
          </>
        )}
      </span>
      {l && !gone && (
        <span className="dc-lobby-acts">
          {l.status === "open" && !l.you_in && (
            <button className="dc-save" disabled={busy} onClick={() => act("join")}>
              {t("Join")}
            </button>
          )}
          {l.status === "open" && l.you_in && l.ready !== undefined && (
            <button className={l.you_ready ? "dc-save" : "dc-link"} aria-pressed={!!l.you_ready} disabled={busy} onClick={() => act(l.you_ready ? "unready" : "ready")}>
              {t(l.you_ready ? "Ready ✓" : "I'm ready")}
            </button>
          )}
          {l.status === "open" && l.you_in && !l.you_host && (
            <button className="dc-link" disabled={busy} onClick={() => act("leave")}>
              {t("Leave")}
            </button>
          )}
          {l.status === "open" && l.you_host && (
            <>
              <button className="dc-save" disabled={busy || l.members.length < 2} title={l.members.length < 2 ? t("Wait for a friend to join") : undefined} onClick={() => act("start")}>
                {t("Start")}
              </button>
              <button className="dc-link" disabled={busy} onClick={() => act("close")}>
                {t("Close")}
              </button>
            </>
          )}
          {l.status === "started" && l.you_in && (
            <button className="dc-save" onClick={() => play(l)}>
              {t("Play")}
            </button>
          )}
        </span>
      )}
    </div>
  );
}

/** A friend's (or my) card: picture, how long you've been friends, this week's and all-time top games. */
function ProfileCard({ id, mine, onPresence, nick, onNick, games, notify, onClose, onChat }: { id: string; mine: boolean; onPresence: (p: Parameters<typeof friendsPresence>[0]) => void; nick: string; onNick: (v: string) => void; games: Game[]; notify: Notify; onClose: () => void; onChat: (id: string) => void }) {
  const [p, setP] = useState<FriendProfile | null>(null);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    friendsProfile(id).then(setP).catch((e) => notify(t(String(e))));
  }, [id, notify]);
  const art = useMemo(() => new Map(games.map((g) => [g.name.toLowerCase(), artSrc(g.art.hero ?? g.art.card)])), [games]);
  const banner = p?.week[0] ?? p?.all_time[0];
  const img = banner ? art.get(banner.game.toLowerCase()) : null;
  const list = (rows: { game: string; seconds: number }[]) => (
    <ul className="dc-pgames">
      {rows.map((r) => (
        <li key={r.game}>
          <span className="dc-pgame-art" style={art.get(r.game.toLowerCase()) ? { backgroundImage: `url("${art.get(r.game.toLowerCase())}")` } : undefined} />
          <b>{r.game}</b>
          <small>{playTime(r.seconds)}</small>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="dc-profile">
      <div className={`dc-profile-banner${p?.banner ? ` banner-${p.banner}` : ""}`} style={img && !p?.banner ? { backgroundImage: `url("${img}")` } : undefined}>
        <button className="dc-ico" aria-label={t("Close")} onClick={onClose}>
          <Ico d={ICON.x} />
        </button>
      </div>
      {p && (
        <>
          <div className="dc-profile-head">
            <Avatar name={p.name} size={76} id={p.id} pic={p.avatar} />
            <h2>{nick || p.name}</h2>
            {nick && <small>@{p.name}</small>}
            {!!p.badges?.filter((b) => BADGES[b]).length && (
              <div className="dc-badges">
                {p.badges
                  .filter((b) => BADGES[b])
                  .map((b) => (
                    <span key={b} className="dc-badge-chip" title={t(BADGES[b][2])}>
                      {BADGES[b][0]} {t(BADGES[b][1])}
                    </span>
                  ))}
              </div>
            )}
            {mine && !!p.progress?.filter((g) => BADGES[g.id]).length && (
              <ul className="dc-badge-goals" aria-label={t("Badge goals")}>
                {(p.progress ?? [])
                  .filter((g) => BADGES[g.id])
                  .map((g) => {
                    const h = HOUR_BADGES.includes(g.id);
                    const [have, goal] = h ? [Math.floor(g.have / 3600), g.goal / 3600] : [g.have, g.goal];
                    return (
                      <li key={g.id} title={t(BADGES[g.id][2])}>
                        <span>
                          {BADGES[g.id][0]} {t(BADGES[g.id][1])}
                        </span>
                        <progress max={goal} value={Math.min(have, goal)} aria-label={t(BADGES[g.id][1])} />
                        <small>{t("{have} / {goal}", { have, goal })}</small>
                      </li>
                    );
                  })}
              </ul>
            )}
            <small>{p.friends_since ? t("Friends since {date}", { date: new Date(p.friends_since * 1000).toLocaleDateString(loc, { dateStyle: "medium" }) }) : t("On SOV since {date}", { date: new Date(p.created * 1000).toLocaleDateString(loc, { dateStyle: "medium" }) })}</small>
          </div>
          {p.bio && <p className="dc-bio">{p.bio}</p>}
          {mine && !editing && (
            <button className="dc-save wide" onClick={() => setEditing(true)}>
              {t("Edit profile")}
            </button>
          )}
          {mine && editing && (
            <form
              className="dc-profile-edit"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const bio = String(f.get("bio") ?? "").trim() || null;
                const banner = (String(f.get("banner") ?? "") || null) as Banner | null;
                onPresence({ bio, banner });
                setP({ ...p, bio, banner });
                setEditing(false);
              }}
            >
              <textarea name="bio" rows={3} maxLength={190} defaultValue={p.bio ?? ""} placeholder={t("A few words about you")} aria-label={t("About me")} />
              <b className="dc-menu-h">{t("Banner")}</b>
              <div className="dc-banners" role="radiogroup" aria-label={t("Banner")}>
                {(["", ...BANNERS] as const).map((k) => (
                  <label key={k} className={`dc-banner-pick${k ? ` banner-${k}` : ""}`}>
                    <input type="radio" name="banner" value={k} defaultChecked={(p.banner ?? "") === k} />
                    <i />
                    <small>{t(k ? BANNER_LABEL[k] : "Top game")}</small>
                  </label>
                ))}
              </div>
              <span className="dc-row-btns">
                <button className="dc-save">{t("Save")}</button>
                <button type="button" className="dc-link" onClick={() => setEditing(false)}>
                  {t("Cancel")}
                </button>
              </span>
            </form>
          )}
          {p.friends_since && (
            <form
              className="dc-nick"
              onSubmit={(e) => {
                e.preventDefault();
                onNick(new FormData(e.currentTarget).get("nick") as string);
              }}
            >
              <input name="nick" key={nick} maxLength={24} defaultValue={nick} placeholder={t("Nickname (only you see it)")} aria-label={t("Nickname")} />
              <button className="dc-save">{t("Save")}</button>
            </form>
          )}
          <h3 className="dc-head">{t("This week")}</h3>
          {p.week.length ? list(p.week) : <p className="dc-empty small">{t("Nothing played this week")}</p>}
          <h3 className="dc-head">{t("All time")}</h3>
          {p.all_time.length ? list(p.all_time) : <p className="dc-empty small">{t("No play time yet")}</p>}
          {p.friends_since && (
            <button className="dc-save wide" onClick={() => onChat(p.id)}>
              {t("Message")}
            </button>
          )}
        </>
      )}
    </div>
  );
}
