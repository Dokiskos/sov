// Move marks (brilliant … blunder): how much of the mover's winning chance a move kept.
import { rootScores, VALUE, type Scored } from "./bot";
import { attacked, legalMoves, makeMove, type Move, type State } from "./rules";

export type Mark = "brilliant" | "great" | "best" | "excellent" | "good" | "inaccuracy" | "mistake" | "miss" | "blunder";
export const MARKS: Mark[] = ["brilliant", "great", "best", "excellent", "good", "inaccuracy", "mistake", "miss", "blunder"];

/** Winning chance in percent for a score in centipawns (the usual logistic curve). */
export function winPct(cp: number): number {
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

const same = (a: Move, b: Move) => a.from === b.from && a.to === b.to && a.promo === b.promo;

/** The moved piece (not a pawn) is left where the opponent wins material by taking it. */
export function isSacrifice(before: State, m: Move): boolean {
  if (m.piece === "p" || m.piece === "k") return false;
  const after = makeMove(before, m);
  const takers = legalMoves(after).filter((x) => x.to === m.to);
  if (!takers.length) return false;
  const cheapest = Math.min(...takers.map((x) => VALUE[x.piece]));
  const given = VALUE[m.piece] - (m.captured ? VALUE[m.captured] : 0);
  const defended = attacked(after, m.to, before.turn);
  return given > 100 && (!defended || cheapest < VALUE[m.piece]);
}

/**
 * Mark for move `m` from `before`. `scored`: every move's score (rootScores, exact), best first.
 * `prevWp`: the mover's winning chance after their own previous move, if known (finds misses).
 */
export function classify(before: State, m: Move, scored: Scored[], prevWp?: number): { mark: Mark; wp: number } {
  const best = scored[0];
  const played = scored.find((s) => same(s.m, m)) ?? best;
  const wpBest = winPct(best.v);
  const wp = winPct(played.v);
  const loss = wpBest - wp;
  if (loss <= 2) {
    if (wp >= 45 && isSacrifice(before, m)) return { mark: "brilliant", wp };
    // The only good move: every other one loses a lot.
    if (scored.length > 1 && wpBest - winPct(scored[1].v) >= 15 && same(best.m, m)) return { mark: "great", wp };
    return { mark: same(best.m, m) ? "best" : "excellent", wp };
  }
  if (loss <= 5) return { mark: "good", wp };
  // The opponent just gave something away and this move didn't take it, without losing ground either.
  if (prevWp !== undefined && wpBest - prevWp >= 15 && wp >= prevWp - 5) return { mark: "miss", wp };
  if (loss <= 10) return { mark: "inaccuracy", wp };
  if (loss <= 20) return { mark: "mistake", wp };
  return { mark: "blunder", wp };
}

/** Full analysis of one move (worker side): scores every move, then classifies. */
export function analyse(before: State, m: Move, prevWp?: number, ms = 1500) {
  const scored = rootScores(before, { depth: 4, ms, quiet: true, exact: true });
  return classify(before, m, scored, prevWp);
}
