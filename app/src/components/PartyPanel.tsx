import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { callStart, confirmDialog, lobbyNew, partyAct, type Friend, type FriendMe, type Game, type Group, type Party, type PartyAction, type PartyPrivacy, type PartyState } from "../api";
import { t } from "../i18n";
import { Avatar, LobbyCard } from "./FriendsPage";
import { WhatToPlay } from "./WhatToPlay";
import { PartyMinecraft } from "./minecraft/McSync";
import type { Notify } from "./Toast";
import "./party.css";

const POLL_MS = 3000;
export const PRIVACY: [PartyPrivacy, string, string][] = [
  ["friends", "Friends of members", "Anyone who is a friend of someone in the party can join with the code."],
  ["open", "Anyone with the code", "Anyone who has the code can join."],
  ["invite", "Invite only", "Only people the leader invites can join."],
];
const privacyName = (p: PartyPrivacy) => t(PRIVACY.find(([k]) => k === p)?.[1] ?? p);

/** The party as a group, so its chat is the ordinary group chat. */
export const partyGroup = (p: Party): Group => ({
  id: p.id,
  name: t("Party"),
  owner: p.you_leader,
  unread: 0,
  members: p.members.map(({ id, name, avatar }) => ({ id, name, avatar })),
  last: null,
});

/**
 * SOV Party: one lasting party with its own code, chat, voice and game lobby. It stays while its members
 * move between games; it ends only when the last one leaves or the leader breaks it up.
 */
export function PartyPanel({
  me,
  friends,
  games,
  notify,
  chat,
  onInvites,
  compact = false,
}: {
  me: FriendMe;
  friends: Friend[];
  games: Game[];
  notify: Notify;
  /** renders the party's chat; the page passes its own Chat with its own handlers */
  chat?: (group: Group, party: Party) => ReactNode;
  onInvites?: (n: number) => void;
  compact?: boolean;
}) {
  const [st, setSt] = useState<PartyState | null>(null);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [privacy, setPrivacy] = useState<PartyPrivacy>("friends");
  const [find, setFind] = useState("");
  const [picking, setPicking] = useState(false);
  const [gameQ, setGameQ] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [hidPoll, setHidPoll] = useState<string | null>(null);
  const epoch = useRef(0); // every action bumps it, so an older poll can't undo what the action showed
  const alive = useRef(true);
  const invitesCb = useRef(onInvites);
  invitesCb.current = onInvites;
  const show = useCallback((x: PartyState) => {
    const s = { party: x?.party ?? null, invites: x?.invites ?? [] };
    setSt(s);
    setLost(false);
    invitesCb.current?.(s.invites.length);
  }, []);

  useEffect(() => {
    alive.current = true;
    let reading = false;
    const read = () => {
      if (reading) return;
      reading = true;
      const mark = epoch.current;
      partyAct("")
        .then((x) => alive.current && epoch.current === mark && show(x))
        // the last state stays on screen; the notice says it may be old
        .catch(() => alive.current && epoch.current === mark && setLost(true))
        .finally(() => (reading = false));
    };
    read();
    const timer = setInterval(read, POLL_MS);
    return () => {
      alive.current = false;
      clearInterval(timer);
    };
  }, [show]);

  // a poll answer from "What should we play?" counts as an action: it wins over an older read
  const fromPoll = useCallback((x: PartyState) => {
    ++epoch.current;
    show(x);
  }, [show]);
  const reread = useCallback(() => {
    const mark = ++epoch.current;
    partyAct("")
      .then((x) => alive.current && epoch.current === mark && show(x))
      .catch(() => alive.current && epoch.current === mark && setLost(true));
  }, [show]);

  async function act(key: string, action: PartyAction, args: Parameters<typeof partyAct>[1] = {}, done?: string) {
    if (busy) return;
    const mark = ++epoch.current;
    setBusy(key);
    try {
      const x = await partyAct(action, args);
      if (alive.current && epoch.current === mark) show(x);
      if (done) notify(done, "info");
      return true;
    } catch (e) {
      notify(t(String(e)));
      return false;
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  if (!st)
    return (
      <div className={`dc-main party${compact ? " compact" : ""}`}>
        {lost ? <p className="dc-empty" role="alert">{t("Can't reach SOV's server. Trying again…")}</p> : <span className="spinner" role="status" aria-label={t("Loading")} />}
      </div>
    );

  const p = st.party;
  const reconnect = lost && <p className="party-lost" role="status">{t("Reconnecting… what you see may be a moment old.")}</p>;

  if (!p) {
    return (
      <div className={`dc-main party${compact ? " compact" : ""}`}>
        <header className="dc-bar">
          <span className="dc-title">🎉 {t("Party")}</span>
        </header>
        <div className="dc-list party-start">
          {reconnect}
          {!!st.invites.length && (
            <section aria-label={t("Party invites")}>
              <h3 className="dc-head">{t("Invites")} — {st.invites.length}</h3>
              <ul>
                {st.invites.map((i) => (
                  <li key={i.party} className="dc-row on party-invite">
                    <Avatar name={i.from.name} id={i.from.id} online />
                    <span className="dc-who">
                      <b>{t("{name} invited you", { name: i.from.name })}</b>
                      <small>{t("{n} in the party", { n: i.members })}</small>
                    </span>
                    <span className="dc-acts show">
                      <button className="btn-primary" disabled={!!busy} onClick={() => act("accept", "accept", { id: i.party }, t("You joined the party"))}>{t("Join")}</button>
                      <button className="btn" disabled={!!busy} onClick={() => act("decline", "decline", { id: i.party })}>{t("Decline")}</button>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="party-box">
            <h2>{t("Start a party")}</h2>
            <p>{t("A party stays together between games: one chat, one voice call and one game lobby for everyone in it.")}</p>
            <fieldset className="party-privacy">
              <legend>{t("Who can join with the code")}</legend>
              {PRIVACY.map(([k, label, hint]) => (
                <label key={k}>
                  <input type="radio" name="party-privacy" value={k} checked={privacy === k} onChange={() => setPrivacy(k)} />
                  <span>
                    <b>{t(label)}</b>
                    <small>{t(hint)}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            <button className="btn-primary" disabled={!!busy} onClick={() => act("create", "create", { privacy })}>
              {busy === "create" ? t("Starting…") : t("Start a party")}
            </button>
          </section>
          <section className="party-box">
            <h2>{t("Join a party")}</h2>
            <form
              className="dc-addbox"
              onSubmit={(e) => {
                e.preventDefault();
                act("join", "join", { code: code.trim() }, t("You joined the party")).then((ok) => ok && setCode(""));
              }}
            >
              <input maxLength={8} placeholder={t("Party code")} aria-label={t("Party code")} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
              <button className="dc-send" disabled={!/^[A-Za-z0-9]{8}$/.test(code.trim()) || !!busy}>{t("Join")}</button>
            </form>
          </section>
        </div>
      </div>
    );
  }

  const inParty = new Set(p.members.map((m) => m.id));
  const canInvite = p.you_leader || p.privacy !== "invite";
  const invitable = friends
    .filter((f) => !inParty.has(f.id) && `${f.name}`.toLowerCase().includes(find.trim().toLowerCase()))
    .sort((a, b) => Number(!!b.online) - Number(!!a.online))
    .slice(0, 8);
  const inVoice = p.members.find((m) => m.id === me.id)?.voice;
  const voiceLine = (v: NonNullable<Party["members"][number]["voice"]>) =>
    v.deafened ? `🎧 ${t("Sound is off")}` : v.muted ? `🔇 ${t("Muted")}` : v.speaking ? `🔊 ${t("Talking")}` : `🎙 ${t("In voice")}`;

  async function kick(id: string, name: string) {
    if (!(await confirmDialog(t("Remove {name} from the party? They can't rejoin with the code for 10 minutes.", { name })))) return;
    act("kick", "kick", { id }, t("{name} was removed", { name }));
  }
  async function lead(id: string, name: string) {
    if (!(await confirmDialog(t("Make {name} the party leader?", { name })))) return;
    act("leader", "leader", { id }, t("{name} leads the party now", { name }));
  }
  async function leave() {
    const last = p!.members.length === 1;
    if (!(await confirmDialog(last ? t("You're the last one here. Leaving ends the party.") : t("Leave the party?")))) return;
    act("leave", "leave");
  }
  async function disband() {
    if (!(await confirmDialog(t("End the party for everyone? Its chat goes too.")))) return;
    act("disband", "disband", {}, t("The party has ended"));
  }
  async function pick(game: Game) {
    setPicking(false);
    setBusy("lobby");
    try {
      await lobbyNew(p!.id, true, game.name);
      const x = await partyAct("");
      if (alive.current) show(x);
    } catch (e) {
      notify(t(String(e)));
    } finally {
      if (alive.current) setBusy(null);
    }
  }

  return (
    <div className={`dc-main party in${compact ? " compact" : ""}`}>
      <header className="dc-bar">
        <span className="dc-title">🎉 {t("Party")}</span>
        <small className="dc-status">
          {t("{n} of {max}", { n: p.members.length, max: p.max })} · {privacyName(p.privacy)}
        </small>
        <span className="party-code">
          <code aria-label={t("Party code")}>{p.code}</code>
          <button className="btn" onClick={() => navigator.clipboard.writeText(p.code).then(() => notify(t("Code copied"), "info"), () => notify(t("Couldn't copy")))}>{t("Copy")}</button>
        </span>
      </header>
      {reconnect}
      <div className="party-top">
        <section className="party-members" aria-label={t("Party members")}>
          <ul>
            {p.members.map((m) => (
              <li key={m.id} className={`party-member${m.voice?.speaking ? " talking" : ""}${m.online ? " on" : ""}`} aria-label={m.voice?.speaking ? t("{name} is talking", { name: m.name }) : undefined}>
                <Avatar name={m.name} online={m.online} status={m.status} id={m.id} pic={m.avatar} size={compact ? 30 : 36} />
                <span className="dc-who">
                  <b>
                    {m.leader && <span title={t("Party leader")} aria-label={t("Party leader")}>👑 </span>}
                    {m.id === me.id ? t("{name} (you)", { name: m.name }) : m.name}
                  </b>
                  <small>{m.voice ? voiceLine(m.voice) : !m.online ? t("Offline") : m.playing ? t("Playing {game}", { game: m.playing }) : t("Online")}</small>
                </span>
                {p.you_leader && m.id !== me.id && (
                  <span className="dc-acts show">
                    <button className="dc-link" disabled={!!busy} onClick={() => lead(m.id, m.name)}>{t("Make leader")}</button>
                    <button className="dc-link danger" disabled={!!busy} onClick={() => kick(m.id, m.name)}>{t("Remove")}</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section className="party-side">
          <div className="party-actions">
            <button
              className={`btn${p.call ? " btn-primary" : ""}`}
              disabled={!!inVoice}
              onClick={() => callStart(p.id, true).catch((e) => notify(t(String(e))))}
            >
              {inVoice ? `🎙 ${t("You're in voice")}` : p.call ? `🎙 ${t("Join voice ({n} in it)", { n: p.call.members })}` : `🎙 ${t("Start voice")}`}
            </button>
            {p.you_leader && (
              <button className="btn" disabled={!!busy} onClick={() => (setGameQ(""), setPicking(!picking))} aria-expanded={picking}>
                🕹 {t("Pick the game")}
              </button>
            )}
            <button className="btn" disabled={!!busy} onClick={leave}>{t("Leave party")}</button>
          </div>
          {picking && (
            <div className="dc-picker dc-lobby-pick party-pick">
              <input autoFocus maxLength={80} placeholder={t("Find a game")} aria-label={t("Find a game")} value={gameQ} onChange={(e) => setGameQ(e.target.value)} />
              {!games.length && <small>{t("No games in your library")}</small>}
              {games
                .filter((g) => g.name.toLowerCase().includes(gameQ.trim().toLowerCase()))
                .slice(0, 6)
                .map((g) => (
                  <button type="button" key={g.id} onClick={() => pick(g)}>
                    <span className="dc-pick-ico">🎮</span>
                    <span>{g.name}</span>
                  </button>
                ))}
            </div>
          )}
          {p.lobby ? (
            <LobbyCard key={p.lobby} id={p.lobby} games={games} notify={notify} />
          ) : (
            <small className="party-hint">{p.you_leader ? t("Pick the game and everyone gets a lobby with a ready button.") : t("The leader picks the game; a lobby with a ready button shows here.")}</small>
          )}
          {(() => {
            const poll = p.poll;
            // an open vote always shows; a result shows until it's closed here
            const open = choosing || (!!poll && (poll.status === "open" || (poll.status === "done" && hidPoll !== poll.id)));
            return (
              <div className="party-wtp">
                <button className="btn" aria-expanded={open} disabled={poll?.status === "open"} onClick={() => (open ? (setChoosing(false), setHidPoll(poll?.id ?? null)) : setChoosing(true))}>
                  🎲 {t("What should we play?")}
                </button>
                {open && <WhatToPlay party={p} notify={notify} onState={fromPoll} refresh={reread} />}
              </div>
            );
          })()}
          <PartyMinecraft party={p} notify={notify} onState={fromPoll} />
          {canInvite && (
            <details className="party-invite-box">
              <summary>{t("Invite friends")}</summary>
              <input className="dc-search" placeholder={t("Search")} aria-label={t("Search friends to invite")} value={find} onChange={(e) => setFind(e.target.value)} />
              {!invitable.length && <small>{friends.length ? t("No one else to invite.") : t("Add friends first, or share the party code.")}</small>}
              <ul>
                {invitable.map((f) => (
                  <li key={f.id}>
                    <Avatar name={f.name} online={f.online} status={f.status} id={f.id} pic={f.avatar} size={26} />
                    <span>{f.name}</span>
                    <button className="btn" disabled={!!busy || p.members.length >= p.max} onClick={() => act("invite-" + f.id, "invite", { id: f.id }, t("Invite sent to {name}", { name: f.name }))}>
                      {t("Invite")}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {p.you_leader && (
            <details className="party-settings">
              <summary>{t("Party settings")}</summary>
              <label>
                {t("Who can join with the code")}
                <select value={p.privacy} disabled={!!busy} onChange={(e) => act("privacy", "settings", { privacy: e.target.value as PartyPrivacy })}>
                  {PRIVACY.map(([k, label]) => (
                    <option key={k} value={k}>{t(label)}</option>
                  ))}
                </select>
              </label>
              <button className="btn" disabled={!!busy} onClick={() => act("code", "settings", { newCode: true }, t("The party has a new code; the old one stops working"))}>{t("New code")}</button>
              <button className="btn danger" disabled={!!busy} onClick={disband}>{t("End the party")}</button>
            </details>
          )}
        </section>
      </div>
      {chat && <div className="party-chat">{chat(partyGroup(p), p)}</div>}
    </div>
  );
}
