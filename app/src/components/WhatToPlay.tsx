import { useEffect, useRef, useState } from "react";
import { gamesShare, partyGames, partyPoll, type Party, type PartyGames, type PartyPoll, type PartyState } from "../api";
import { t } from "../i18n";
import type { Notify } from "./Toast";

const MAX_OPTIONS = 12;
const VOTE_SECONDS = [15, 30, 60];

/** Seconds left on a poll, counted down here from what the server said when it answered. */
function useLeft(poll: PartyPoll | null | undefined, onZero: () => void) {
  const [left, setLeft] = useState(0);
  const zero = useRef(onZero);
  zero.current = onZero;
  useEffect(() => {
    if (!poll || poll.status !== "open") return setLeft(0);
    const end = Date.now() + poll.left * 1000;
    let fired = false;
    const tick = () => {
      const s = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setLeft(s);
      // the server counts it on the next read: ask a moment after it ends
      if (!s && !fired) {
        fired = true;
        setTimeout(() => zero.current(), 400);
      }
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [poll?.id, poll?.status, poll?.left]); // eslint-disable-line react-hooks/exhaustive-deps
  return left;
}

/** The wheel: every screen turns to the same game, which the server picked when the leader spun it. */
export function Wheel({ poll }: { poll: PartyPoll }) {
  const n = poll.options.length;
  const at = Math.max(0, poll.options.findIndex((o) => o.key === (poll.winner ?? poll.land)));
  const seg = 360 / n;
  // the chosen slice's middle ends under the pointer at the top, after a few whole turns
  const target = 360 * 5 - (at * seg + seg / 2);
  const [turn, setTurn] = useState(poll.status === "open" ? 0 : target);
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  useEffect(() => {
    if (poll.status !== "open") return setTurn(target);
    const f = requestAnimationFrame(() => setTurn(target));
    return () => cancelAnimationFrame(f);
  }, [poll.id, poll.status, target]);
  const r = 90;
  const slice = (i: number) => {
    const a0 = ((i * seg - 90) * Math.PI) / 180;
    const a1 = (((i + 1) * seg - 90) * Math.PI) / 180;
    const large = seg > 180 ? 1 : 0;
    return `M100 100 L${100 + r * Math.cos(a0)} ${100 + r * Math.sin(a0)} A${r} ${r} 0 ${large} 1 ${100 + r * Math.cos(a1)} ${100 + r * Math.sin(a1)}Z`;
  };
  return (
    <div className="wtp-wheel" role="img" aria-label={poll.status === "open" ? t("The wheel is spinning") : t("The wheel stopped on {game}", { game: poll.options[at]?.name ?? "" })}>
      <svg viewBox="0 0 200 200" aria-hidden>
        <g style={{ transform: `rotate(${turn}deg)`, transformOrigin: "100px 100px", transition: reduce || poll.status !== "open" ? "none" : `transform ${Math.max(1, poll.left)}s cubic-bezier(0.15, 0.85, 0.25, 1)` }}>
          {poll.options.map((o, i) => {
            const mid = ((i + 0.5) * seg - 90) * (Math.PI / 180);
            return (
              <g key={o.key}>
                <path d={slice(i)} className={`wtp-slice s${i % 4}`} />
                <text x={100 + 58 * Math.cos(mid)} y={100 + 58 * Math.sin(mid)} transform={`rotate(${(i + 0.5) * seg} ${100 + 58 * Math.cos(mid)} ${100 + 58 * Math.sin(mid)})`} textAnchor="middle" dominantBaseline="middle">
                  {o.name.length > 14 ? o.name.slice(0, 13) + "…" : o.name}
                </text>
              </g>
            );
          })}
        </g>
        <path d="M92 2 L108 2 L100 18Z" className="wtp-pointer" />
      </svg>
    </div>
  );
}

/** The party's vote or wheel as it stands, and what came of it. */
function PollView({ party, onState, notify, refresh }: { party: Party; onState: (s: PartyState) => void; notify: Notify; refresh: () => void }) {
  const poll = party.poll!;
  const left = useLeft(poll, refresh);
  const [busy, setBusy] = useState(false);
  const run = (f: () => Promise<PartyState>) => {
    setBusy(true);
    f()
      .then(onState)
      .catch((e) => notify(t(String(e))))
      .finally(() => setBusy(false));
  };
  const winner = poll.options.find((o) => o.key === poll.winner);
  const most = Math.max(1, ...poll.options.map((o) => o.votes));
  return (
    <section className="wtp-poll" aria-label={poll.kind === "vote" ? t("Party vote") : t("Party wheel")}>
      {poll.kind === "wheel" && <Wheel poll={poll} />}
      {poll.status === "open" && poll.kind === "vote" && (
        <>
          <p className="wtp-count" aria-live="polite">
            {t("{s} s left", { s: left })} · {t("{n} of {m} voted", { n: poll.voted, m: party.members.length })}
          </p>
          <ul className="wtp-options">
            {poll.options.map((o) => (
              <li key={o.key}>
                <button className={`wtp-option${o.mine ? " mine" : ""}`} aria-pressed={o.mine} disabled={busy || !left} onClick={() => run(() => partyPoll("vote", { option: o.key }))}>
                  <span className="wtp-bar" style={{ width: `${(o.votes / most) * 100}%` }} aria-hidden />
                  <b>{o.name}</b>
                  <small>{t("{n} votes", { n: o.votes })}</small>
                </button>
              </li>
            ))}
          </ul>
          <small className="party-hint">{t("Tap a game to vote; tap another to change your vote. Most votes win, a tie is picked at random.")}</small>
        </>
      )}
      {poll.status === "open" && poll.kind === "wheel" && <p className="wtp-count" aria-live="polite">{t("Spinning…")}</p>}
      {poll.status === "open" && party.you_leader && (
        <button className="dc-link" disabled={busy} onClick={() => run(() => partyPoll("cancel"))}>
          {poll.kind === "vote" ? t("Stop the vote") : t("Stop the wheel")}
        </button>
      )}
      {poll.status === "done" && winner && (
        <div className="wtp-won" role="status">
          <b>🏆 {t("{game} it is!", { game: winner.name })}</b>
          {poll.tie && <small>{t("It was a tie, so it was picked at random.")}</small>}
          <small>{t("The lobby is open: press I'm ready. The game starts for everyone once all in the lobby are ready.")}</small>
        </div>
      )}
    </section>
  );
}

/**
 * "What should we play?": the games the party's sharers have in common, filters, and the leader's vote
 * or wheel. Sharing is opt-in; only game names go to the party.
 */
export function WhatToPlay({ party, notify, onState, refresh }: { party: Party; notify: Notify; onState: (s: PartyState) => void; refresh: () => void }) {
  const [g, setG] = useState<PartyGames | null>(null);
  const [failed, setFailed] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [everyone, setEveryone] = useState(false);
  const [mp, setMp] = useState(false);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [seconds, setSeconds] = useState(30);
  const [busy, setBusy] = useState(false);
  const synced = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const load = () =>
    partyGames()
      .then((x) => {
        if (!alive.current) return;
        setG(x);
        setFailed(false);
        // already sharing: send this PC's list again once, so new installs show up
        if (x.you_share && !synced.current) {
          synced.current = true;
          gamesShare(true).then(() => alive.current && partyGames().then((y) => alive.current && setG(y))).catch(() => {});
        }
      })
      .catch(() => alive.current && setFailed(true));
  const members = party.members.length;
  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [party.id, members]); // eslint-disable-line react-hooks/exhaustive-deps

  async function toggleShare(on: boolean) {
    setSharing(true);
    try {
      const r = await gamesShare(on);
      synced.current = true;
      notify(on ? t("Sharing {n} games with your party", { n: r.count }) : t("Your games aren't shared any more"), "info");
      await load();
    } catch (e) {
      notify(t(String(e)));
    } finally {
      if (alive.current) setSharing(false);
    }
  }
  async function start(kind: "vote" | "wheel") {
    setBusy(true);
    try {
      onState(await partyPoll("start", { kind, options: picked, seconds }));
      setPicked([]);
    } catch (e) {
      notify(t(String(e)));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  const poll = party.poll && party.poll.status !== "cancelled" ? party.poll : null;
  const shown = (g?.games ?? []).filter((x) => (!everyone || x.everyone) && (!mp || x.mp === true) && x.name.toLowerCase().includes(q.trim().toLowerCase()));
  const pick = (key: string) => setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : p.length >= MAX_OPTIONS ? p : [...p, key]));
  const open = poll?.status === "open";

  return (
    <section className="wtp" aria-label={t("What should we play?")}>
      {poll && <PollView party={party} onState={onState} notify={notify} refresh={refresh} />}
      {failed && !g && <p className="party-lost" role="status">{t("Couldn't load the party's games. Trying again…")}</p>}
      {g && (
        <>
          <label className="wtp-share">
            <input type="checkbox" checked={g.you_share} disabled={sharing} onChange={(e) => toggleShare(e.target.checked)} />
            <span>
              <b>{t("Share my installed games with my party")}</b>
              <small>{t("Only game names go to the party: no playtime, folders or store accounts. Turning it off removes the list from SOV's server.")}</small>
            </span>
          </label>
          {!!g.not_sharing.length && <small className="party-hint">{t("Not sharing: {names}", { names: g.not_sharing.join(", ") })}</small>}
          {!g.games.length ? (
            <p className="dc-empty">{g.you_share ? t("No shared games yet. Others in the party can share theirs too.") : t("Nobody in the party shares their games yet.")}</p>
          ) : (
            <>
              <div className="wtp-filters">
                <input className="dc-search" placeholder={t("Search")} aria-label={t("Search shared games")} value={q} onChange={(e) => setQ(e.target.value)} />
                <label>
                  <input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} /> {t("Everyone has it")}
                </label>
                <label>
                  <input type="checkbox" checked={mp} onChange={(e) => setMp(e.target.checked)} /> {t("Multiplayer")}
                </label>
              </div>
              <ul className="wtp-games">
                {shown.slice(0, 60).map((x) => (
                  <li key={x.key} className={x.everyone ? "all" : undefined}>
                    {party.you_leader && <input type="checkbox" aria-label={t("Add {game} to the choice", { game: x.name })} checked={picked.includes(x.key)} disabled={open || (!picked.includes(x.key) && picked.length >= MAX_OPTIONS)} onChange={() => pick(x.key)} />}
                    <span className="wtp-name" title={x.who.join(", ")}>
                      <b>{x.name}</b>
                      <small>
                        {x.everyone ? t("Everyone has it") : t("{n} of {m} have it", { n: x.count, m: g.members })}
                        {" · "}
                        {x.mp === true ? t("Multiplayer") : x.mp === false ? t("Single player") : t("Multiplayer not known")}
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
              {shown.length > 60 && <small className="party-hint">{t("{n} more; search to find them", { n: shown.length - 60 })}</small>}
              {party.you_leader ? (
                <div className="wtp-start">
                  <small>{t("{n} of {max} picked", { n: picked.length, max: MAX_OPTIONS })}</small>
                  <button className="btn" disabled={open || busy || shown.length < 2} onClick={() => setPicked(shown.slice(0, MAX_OPTIONS).map((x) => x.key))}>
                    {t("Pick the ones shown")}
                  </button>
                  <button className="btn" disabled={open || busy || picked.length < 2} onClick={() => start("wheel")}>
                    🎡 {t("Spin the wheel")}
                  </button>
                  <select aria-label={t("Vote length")} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} disabled={open || busy}>
                    {VOTE_SECONDS.map((s) => (
                      <option key={s} value={s}>
                        {t("{s} seconds", { s })}
                      </option>
                    ))}
                  </select>
                  <button className="btn-primary" disabled={open || busy || picked.length < 2} onClick={() => start("vote")}>
                    🗳 {t("Start a vote")}
                  </button>
                </div>
              ) : (
                <small className="party-hint">{t("The leader picks a few of these and starts a vote or spins the wheel.")}</small>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
