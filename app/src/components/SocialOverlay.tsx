import { listen } from "@tauri-apps/api/event";
import { useGamepad } from "../gamepad";
import { Wordmark } from "./TopBar";
import { OverlayClips } from "./OverlayClips";
import { useRef, useCallback, useEffect, useState } from "react";
import { miniBrowser, artSrc, mcProfiles, gameStatus, callFocus, chatsList, friendsList, friendsMe, friendsSetMuted, groupsList, listGames, onFriendsNews, overlayClose, type ChatSummary, type FriendMe, type FriendsView, type Game, type Group } from "../api";
import { useHotkeys } from "../hotkeys";
import { t } from "../i18n";
import { Chat, DmList, dmRows, readMuted, readNicks, type Target } from "./FriendsPage";
import { PartyPanel } from "./PartyPanel";
import { NowPlaying } from "./NowPlaying";
import { Toast, type Notify, type ToastMsg } from "./Toast";

const MUTED_KEY = "sov-muted-chats";

const tabs = ["social", "party", "clips", "music", "web"] as const;
type Tab = typeof tabs[number];
const labels = { social: "Social", party: "Party", clips: "Clips", music: "Music", web: "Web" };
const icons = {
  web: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2Q3 12 12 22Q21 12 12 2",
  social: "M21 11a9 9 0 0 1-12 8.5L3 21l1.5-6A9 9 0 1 1 21 11ZM8 11h.1M12 11h.1M16 11h.1",
  party: "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM2 20c.6-3 3-5 6-5s5.4 2 6 5M14.5 15.3c.5-.2 1-.3 1.5-.3 3 0 5.4 2 6 5",
  clips: "M3 9h18v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 9 2 5l18-3 1 4ZM8 4l3 3M14 3l3 3M10 13l5 2-5 3Z",
  music: "M9 18V5l12-2v13M9 18a3 3 0 1 1-3-3h3M21 16a3 3 0 1 1-3-3h3M9 9l12-2",
};
function initialTab(): Tab {
  const route = location.hash.split("/")[1];
  const tab = route === "resume" ? localStorage.getItem("sov-panel-tab") : route;
  return tab === "web" || tab === "music" || tab === "clips" || tab === "party" ? tab : "social";
}

type Call = { id: string; name: string; muted: boolean; sharing: boolean };
function CallStrip({ notify }: { notify: Notify }) {
  const [call, setCall] = useState<Call | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const bus = channel.current = new BroadcastChannel("sov-call");
    let timeout: number;
    bus.onmessage = ({ data }) => {
      if (!data?.name) return;
      setCall(data);
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => setCall(null), 3200);
    };
    bus.postMessage("status");
    const timer = setInterval(() => bus.postMessage("status"), 1200);
    return () => { clearInterval(timer); window.clearTimeout(timeout); bus.close(); };
  }, []);
  if (!call) return null;
  const send = (action: string) => channel.current?.postMessage({ id: call.id, action });
  return <div className="ov-call">
    <button title={t("Open call")} onClick={() => callFocus().catch(e => notify(String(e)))}>
      {call.sharing ? t("Sharing with {name}", { name: call.name }) : call.name} ↗
    </button>
    <button aria-pressed={call.muted} onClick={() => send("mute")}>{t(call.muted ? "Unmute mic" : "Mute mic")}</button>
    {call.sharing && <button className="ov-stop" onClick={() => send("stop")}>{t("Stop sharing")}</button>}
  </div>;
}

export function SocialOverlay() {
  const hk = useHotkeys();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [running, setRunning] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);
  useGamepad(useCallback(side => setTab(old => tabs[(tabs.indexOf(old) + (side === "games" ? tabs.length - 1 : 1)) % tabs.length]), []));
  useEffect(() => {
    localStorage.setItem("sov-panel-tab", tab);
    nav.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    const off = listen<Tab>("overlay-tab", ({ payload }) => {
      if (payload === tab) void overlayClose();
      else setTab(payload);
    });
    return () => void off.then(f => f());
  }, [tab]);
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
    gameStatus().then(s => setRunning(s?.running)).catch(() => {});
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

  const game = games.find(g => g.id === running);
  const [profile, setProfile] = useState("");
  useEffect(() => {
    if (!running || game) return;
    let live = true;
    mcProfiles().then(list => {
      const match = list.find(p => p.id === running);
      if (live && match) setProfile("Minecraft · " + match.name);
    }).catch(() => {});
    return () => { live = false; setProfile(""); };
  }, [running, game]);
  const hero = artSrc(game?.art?.hero ?? null);
  return (
    <section className={`dc theme-${theme} social-ov`}>
      <header className="ov-head">
        {hero && <img src={hero} alt="" />}
        <Wordmark />
        <strong>{game?.name || profile || t("In-game panel")}</strong>
        <button onClick={() => overlayClose()}><span>{t("Back to game")}</span> <kbd>Esc</kbd></button>
      </header>
      <CallStrip notify={notify} />
      <div className={`ov-body ov-${tab}`}>
        <nav ref={nav} aria-label={t("In-game panel")}>
          {tabs.map(key => <button key={key} aria-pressed={key === tab} onClick={() => setTab(key)}
            title={key === "social" ? hk.social : key === "music" ? hk.show : t(labels[key])}>
            <svg viewBox="0 0 24 24" aria-hidden><path d={icons[key]} /></svg>{t(labels[key])}
          </button>)}
        </nav>
        <div className="ov-chats" hidden={tab !== "social"}>
          {target ? <button className="ov-back" onClick={() => (setOpen(null), load())}>← {t("Chats")}</button>
            : <h3>{t("Chats")}</h3>}
          {me === null ? (
            <p className="dc-empty">{t("Pick a name on the Social page first.")}</p>
          ) : !me ? (
            <span className="spinner" />
          ) : target ? (
            <Chat
              key={open!}
              active={tab === "social"}
              onClips={() => setTab("clips")}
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
        </div>
        {tab === "party" && (
          <div className="ov-party">
            {me === null ? (
              <p className="dc-empty">{t("Pick a name on the Social page first.")}</p>
            ) : !me ? (
              <span className="spinner" />
            ) : (
              <PartyPanel
                compact
                me={me}
                friends={friends}
                games={games}
                notify={notify}
                chat={(g, p) => (
                  <Chat
                    key={g.id}
                    active
                    onClips={() => setTab("clips")}
                    me={me}
                    target={{ kind: "group", group: g }}
                    nick={nick}
                    games={games}
                    friends={friends}
                    notify={notify}
                    muted={muted.includes(g.id)}
                    onMute={() => toggleMute(g.id)}
                    onRead={() => {}}
                    onLeave={() => {}}
                    onChess={() => notify(t("Open SOV to play chess."), "info")}
                    onProfile={() => {}}
                    party={{ leader: p.you_leader }}
                  />
                )}
              />
            )}
          </div>
        )}
        <div className="ov-files" hidden={tab !== "clips"}>
          <OverlayClips active={tab === "clips"} target={target} friends={friends} groups={groups} nick={nick} notify={notify} />
        </div>
        {tab === "web" && <BrowserPanel notify={notify} />}
        <NowPlaying expanded={tab === "music"} />
      </div>
      <Toast toast={toast} />
    </section>
  );
}

function BrowserPanel({ notify }: { notify: Notify }) {
  const [value, setValue] = useState("");
  const open = (url: string) => miniBrowser(url).catch(() => notify(t("Could not open this HTTPS page.")));
  return <form className="ov-web" onSubmit={(e) => {
    e.preventDefault();
    const q = value.trim();
    if (!q) return;
    void open(/^https:\/\//i.test(q) ? q : /^[^ /]+\.[^ /]+/.test(q) ? "https://" + q : "https://duckduckgo.com/?q=" + encodeURIComponent(q));
  }}>
    <h3>{t("Mini browser")}</h3>
    <input className="input" maxLength={1800} aria-label={t("Search or enter an HTTPS address")} placeholder={t("Search or enter an HTTPS address")} value={value} onChange={e => setValue(e.target.value)} />
    <button className="btn-primary" disabled={!value.trim()}>{t("Open")}</button>
    <small>{t("Searches use DuckDuckGo. Pages open in a separate window above the game.")}</small>
    {["minecraft.wiki", "terraria.wiki.gg", "modrinth.com"].map(host => <button className="btn" type="button" key={host} onClick={() => open("https://" + host)}>{host} ↗</button>)}
  </form>;
}
