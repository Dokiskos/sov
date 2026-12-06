import { useEffect, useMemo, useRef, useState } from "react";
import { bestMove, botDelay, type Level } from "../chess/bot";
import {
  inCheck,
  legalMoves,
  makeMove,
  parseFen,
  positionKey,
  result,
  san,
  sqName,
  START,
  toFen,
  type Color,
  type Kind,
  type Move,
  type Result,
  type State,
} from "../chess/rules";
import { t } from "../i18n";

export type Clock = "1+1" | "5" | "none";
const CLOCKS: Record<Clock, { base: number; inc: number } | null> = {
  "1+1": { base: 60_000, inc: 1_000 },
  "5": { base: 300_000, inc: 0 },
  none: null,
};
const GLYPH: Record<Kind, string> = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
const NAME: Record<Kind, string> = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };
const LEVELS: Level[] = ["easy", "medium", "hard"];
const LEVEL_LABEL: Record<Level, string> = { easy: "Easy", medium: "Medium", hard: "Hard" };
const SETUP_KEY = "sovereign-chess";

interface Setup {
  level: Level;
  color: Color | "random";
  clock: Clock;
}

export interface Game {
  st: State;
  seen: string[];
  moves: string[];
  last: Move | null;
  over: Result;
  you: Color;
  level: Level;
  clock: Clock;
  time: { w: number; b: number };
}

export function newGame(s: Setup, rng = Math.random): Game {
  const st = parseFen(START);
  const base = CLOCKS[s.clock]?.base ?? 0;
  return {
    st,
    seen: [positionKey(st)],
    moves: [],
    last: null,
    over: { over: false },
    you: s.color === "random" ? (rng() < 0.5 ? "w" : "b") : s.color,
    level: s.level,
    clock: s.clock,
    time: { w: base, b: base },
  };
}

/** Plays `m` for the side to move: notation, repetition record, increment, end of game. */
export function play(g: Game, m: Move): Game {
  const label = san(g.st, m);
  const st = makeMove(g.st, m);
  const seen = [...g.seen, positionKey(st)];
  const inc = CLOCKS[g.clock]?.inc ?? 0;
  const time = { ...g.time, [g.st.turn]: g.time[g.st.turn] + inc };
  return { ...g, st, seen, moves: [...g.moves, label], last: m, over: result(st, seen), time };
}

/** The bot thinks in a worker; where workers don't exist (tests) it thinks here instead. */
function think(st: State, level: Level, ms: number): Promise<Move | null> {
  if (typeof Worker === "undefined") return new Promise((r) => setTimeout(() => r(bestMove(st, level, Math.random, ms)), 0));
  return new Promise((resolve) => {
    const w = new Worker(new URL("../chess/bot.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<Move | null>) => {
      resolve(e.data);
      w.terminate();
    };
    w.onerror = () => {
      resolve(bestMove(st, level, Math.random, ms));
      w.terminate();
    };
    w.postMessage({ fen: toFen(st), level, ms });
  });
}

function loadSetup(): Setup {
  try {
    return { level: "medium", color: "w", clock: "5", ...JSON.parse(localStorage.getItem(SETUP_KEY) ?? "{}") };
  } catch {
    return { level: "medium", color: "w", clock: "5" };
  }
}

export function fmtClock(ms: number) {
  const s = Math.max(0, ms) / 1000;
  if (s < 10) return s.toFixed(1);
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

function outcome(r: Result, you: Color): string {
  if (!r.over) return "";
  if (r.winner === null) {
    const why = { stalemate: "stalemate", fifty: "fifty-move rule", repetition: "threefold repetition", material: "insufficient material" } as Record<string, string>;
    return t("Draw: {why}", { why: t(why[r.reason] ?? r.reason) });
  }
  const won = r.winner === you;
  if (r.reason === "checkmate") return won ? t("Checkmate. You win") : t("Checkmate. You lose");
  if (r.reason === "time") return won ? t("Time's up. You win") : t("Time's up. You lose");
  return t("You resigned");
}

export function ChessPage() {
  const [setup, setSetup] = useState<Setup>(loadSetup);
  const [g, setG] = useState<Game | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [promo, setPromo] = useState<Move[] | null>(null);
  const tick = useRef(0);

  const legal = useMemo(() => (g ? legalMoves(g.st) : []), [g?.st]); // eslint-disable-line react-hooks/exhaustive-deps
  const yourTurn = !!g && !g.over.over && g.st.turn === g.you;

  function start() {
    try {
      localStorage.setItem(SETUP_KEY, JSON.stringify(setup));
    } catch {
      // storage blocked: the choices just reset next time
    }
    setSel(null);
    setPromo(null);
    setG(newGame(setup));
  }

  // The bot's turn.
  useEffect(() => {
    if (!g || g.over.over || g.st.turn === g.you) return;
    const at = g.st;
    const left = CLOCKS[g.clock] ? g.time[at.turn] : Infinity;
    const began = Date.now();
    let live = true;
    think(at, g.level, Math.max(150, left / 30)).then((m) => {
      // Thinks like a person would: a pause that includes the search time already spent.
      setTimeout(() => {
        if (live && m) setG((cur) => (cur && cur.st === at && !cur.over.over ? play(cur, m) : cur));
      }, Math.max(0, botDelay(g.level, left) - (Date.now() - began)));
    });
    return () => {
      live = false;
    };
  }, [g?.st]); // eslint-disable-line react-hooks/exhaustive-deps

  // Clocks run from White's first move.
  const running = !!g && !!CLOCKS[g.clock] && !g.over.over && g.moves.length > 0;
  useEffect(() => {
    if (!running) return;
    tick.current = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const dt = now - tick.current;
      tick.current = now;
      setG((cur) => {
        if (!cur || cur.over.over) return cur;
        const side = cur.st.turn;
        const left = cur.time[side] - dt;
        const time = { ...cur.time, [side]: Math.max(0, left) };
        const over: Result = left <= 0 ? { over: true, winner: side === "w" ? "b" : "w", reason: "time" } : cur.over;
        return { ...cur, time, over };
      });
    }, 100);
    return () => clearInterval(id);
  }, [running]);

  function click(sq: number) {
    if (!g || !yourTurn) return;
    if (sel !== null) {
      const ms = legal.filter((m) => m.from === sel && m.to === sq);
      if (ms.length > 1) return setPromo(ms);
      if (ms.length === 1) {
        setG(play(g, ms[0]));
        setSel(null);
        return;
      }
    }
    setSel(g.st.board[sq]?.c === g.you && sq !== sel ? sq : null);
  }

  if (!g) {
    const pick = <K extends keyof Setup>(k: K, v: Setup[K]) => setSetup((s) => ({ ...s, [k]: v }));
    return (
      <section className="settings chess">
        <h1>{t("Chess")}</h1>
        <section className="set-card chess-setup">
          <label className="toggle">
            <span>{t("Bot")}</span>
            <select className="input" value={setup.level} onChange={(e) => pick("level", e.target.value as Level)}>
              {LEVELS.map((l) => (
                <option key={l} value={l}>{t(LEVEL_LABEL[l])}</option>
              ))}
            </select>
          </label>
          <label className="toggle">
            <span>{t("Color")}</span>
            <select className="input" value={setup.color} onChange={(e) => pick("color", e.target.value as Setup["color"])}>
              <option value="w">{t("White")}</option>
              <option value="b">{t("Black")}</option>
              <option value="random">{t("Random")}</option>
            </select>
          </label>
          <label className="toggle">
            <span>{t("Time")}</span>
            <select className="input" value={setup.clock} onChange={(e) => pick("clock", e.target.value as Clock)}>
              <option value="1+1">1 + 1</option>
              <option value="5">{t("5 min")}</option>
              <option value="none">{t("Unlimited")}</option>
            </select>
          </label>
          <div className="field-row">
            <button className="btn-primary" onClick={start}>{t("Play")}</button>
          </div>
        </section>
      </section>
    );
  }

  const flip = g.you === "b";
  const order = Array.from({ length: 64 }, (_, i) => {
    const r = flip ? Math.floor(i / 8) : 7 - Math.floor(i / 8);
    const f = flip ? 7 - (i % 8) : i % 8;
    return r * 8 + f;
  });
  const targets = new Set(sel === null ? [] : legal.filter((m) => m.from === sel).map((m) => m.to));
  const checked = !g.over.over || g.over.reason === "checkmate" ? kingInCheck(g) : -1;
  const bot = g.you === "w" ? "b" : "w";
  const timed = !!CLOCKS[g.clock];
  const status = g.over.over ? outcome(g.over, g.you) : "";

  return (
    <section className="settings chess">
      <h1>{t("Chess")}</h1>
      <div className="chess-play">
        <div className="chess-board" role="grid" aria-label={t("Board")}>
          {order.map((sq) => {
            const p = g.st.board[sq];
            const light = ((sq & 7) + (sq >> 3)) % 2 === 1;
            const cls = [
              "sq",
              light ? "light" : "dark",
              sq === sel && "sel",
              g.last && (sq === g.last.from || sq === g.last.to) && "last",
              targets.has(sq) && (p ? "capture" : "target"),
              sq === checked && "check",
            ]
              .filter(Boolean)
              .join(" ");
            return (
              <button
                key={sq}
                className={cls}
                aria-label={p ? `${sqName(sq)} ${t(p.c === "w" ? "white" : "black")} ${t(NAME[p.k])}` : sqName(sq)}
                onClick={() => click(sq)}
              >
                {p && <span className={`pc ${p.c}`}>{GLYPH[p.k]}</span>}
              </button>
            );
          })}
          {promo && (
            <div className="chess-promo" role="dialog" aria-label={t("Promote to")}>
              {(["q", "r", "b", "n"] as Kind[]).map((k) => (
                <button
                  key={k}
                  aria-label={t(NAME[k])}
                  onClick={() => {
                    setG(play(g, promo.find((m) => m.promo === k)!));
                    setPromo(null);
                    setSel(null);
                  }}
                >
                  <span className={`pc ${g.you}`}>{GLYPH[k]}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <aside className="chess-side">
          <div className={`chess-player${g.st.turn === bot && !g.over.over ? " on" : ""}`}>
            <span>{t("Bot")} · {t(LEVEL_LABEL[g.level])}</span>
            {timed && <b className="chess-clock">{fmtClock(g.time[bot])}</b>}
          </div>
          <ol className="chess-moves" aria-label={t("Moves")}>
            {g.moves
              .filter((_, i) => i % 2 === 0)
              .map((w, i) => (
                <li key={i}>
                  <span>{w}</span>
                  <span>{g.moves[i * 2 + 1] ?? ""}</span>
                </li>
              ))}
          </ol>
          <div className={`chess-player${yourTurn ? " on" : ""}`}>
            <span>{t("You")}</span>
            {timed && <b className="chess-clock">{fmtClock(g.time[g.you])}</b>}
          </div>
          {status && <p className="chess-result" role="status">{status}</p>}
          <div className="field-row">
            {g.over.over ? (
              <button className="btn-primary" onClick={() => setG(null)}>{t("New game")}</button>
            ) : (
              <button className="btn" onClick={() => setG({ ...g, over: { over: true, winner: bot, reason: "resign" } })}>
                {t("Resign")}
              </button>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}

function kingInCheck(g: Game): number {
  return inCheck(g.st) ? g.st.board.findIndex((p) => p?.c === g.st.turn && p.k === "k") : -1;
}
