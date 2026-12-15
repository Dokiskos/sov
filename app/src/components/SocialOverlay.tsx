import { useCallback, useEffect, useState } from "react";
import { chatsList, friendsList, friendsMe, friendsSetMuted, groupsList, listGames, onFriendsNews, overlayClose, type ChatSummary, type FriendMe, type FriendsView, type Game, type Group } from "../api";
import { useHotkeys } from "../hotkeys";
import { t } from "../i18n";
import { Chat, DmList, dmRows, readMuted, readNicks, type Target } from "./FriendsPage";
import { NowPlaying } from "./NowPlaying";
import { Toast, type Notify, type ToastMsg } from "./Toast";

const MUTED_KEY = "sov-muted-chats";

/** The in-game Social window (opened by its hotkey): the chat list, then one chat. Esc closes it. */
export function SocialOverlay() {
  const hk = useHotkeys();
  const [me, setMe] = useState<FriendMe | null | undefined>(undefined);
  const [v, setV] = useState<FriendsView | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [games, setGames] = useState<Game[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [muted, setMuted] = useState(readMuted);
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const notify = useCallback<Notify>((text, kind = "error") => setToast({ id: Date.now(), text: t(text), kind }), []);
  const theme = localStorage.getItem("sov-social-theme") || "default";

  const load = useCallback(() => {
    friendsList().then(setV).catch(() => {});
    chatsList().then(setChats).catch(() => {});
    groupsList().then(setGroups).catch(() => {});
  }, []);
  useEffect(() => {
    friendsMe().then(setMe).catch(() => setMe(null));
    listGames().then(setGames).catch(() => {});
    load();
    const timer = setInterval(load, 10000);
    const off = onFriendsNews(load);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && overlayClose();
    window.addEventListener("keydown", esc);
    return () => {
      clearInterval(timer);
      off.then((f) => f());
      window.removeEventListener("keydown", esc);
    };
  }, [load]);
  useEffect(() => {
    if (!toast) return;
    const x = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(x);
  }, [toast]);
  const toggleMute = (id: string) => {
    const next = muted.includes(id) ? muted.filter((x) => x !== id) : [...muted, id];
    setMuted(next);
    localStorage.setItem(MUTED_KEY, JSON.stringify(next));
    friendsSetMuted(next).catch(() => {});
  };

  const nicks = me?.id ? readNicks(me.id) : {};
  const nick = (f: { id: string; name: string }) => nicks[f.id] || f.name;
  const friends = v?.friends ?? [];
  const friend = friends.find((f) => f.id === open);
  const group = groups.find((g) => g.id === open);
  const target: Target | null = friend ? { kind: "dm", friend } : group ? { kind: "group", group } : null;

  return (
    <section className={`dc theme-${theme} social-ov`}>
      <header className="social-ov-head">
        {target ? (
          <button className="dc-link" onClick={() => (setOpen(null), load())}>
            ← {t("Chats")}
          </button>
        ) : (
          <b>{t("Social")}</b>
        )}
        <small>{hk.social}</small>
        <button className="dc-ico" aria-label={t("Close")} title={t("Close")} onClick={() => overlayClose()}>
          ✕
        </button>
      </header>
      {me === null ? (
        <p className="dc-empty">{t("Pick a name on the Social page first.")}</p>
      ) : !me ? (
        <span className="spinner" />
      ) : target ? (
        <Chat
          key={open!}
          me={me}
          target={target}
          nick={nick}
          games={games}
          friends={friends}
          notify={notify}
          muted={muted.includes(open!)}
          onMute={() => toggleMute(open!)}
          onRead={load}
          onLeave={() => (setOpen(null), load())}
          onChess={() => notify(t("Open SOV to play chess."), "info")}
          onProfile={() => {}}
        />
      ) : (
        <div className="social-ov-list">
          <DmList groups={groups} dms={dmRows(friends, chats)} open={open} muted={muted} nick={nick} onOpen={setOpen} empty={!!v && !friends.length} />
        </div>
      )}
      <NowPlaying />
      <Toast toast={toast} />
    </section>
  );
}
