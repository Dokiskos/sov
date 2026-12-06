import { expect, test } from "vitest";
import { analyse, classify, isSacrifice, winPct } from "../../chess/analysis";
import { legalMoves, parseFen, san } from "../../chess/rules";

const move = (fen: string, name: string) => {
  const s = parseFen(fen);
  return { s, m: legalMoves(s).find((m) => san(s, m) === name)! };
};

test("win_chance_curve", () => {
  expect(winPct(0)).toBe(50);
  expect(winPct(100000)).toBeCloseTo(100);
  expect(winPct(300)).toBeGreaterThan(70);
});

test("mate_in_one_is_best_or_great", () => {
  const { s, m } = move("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", "Ra8#");
  expect(["best", "great"]).toContain(analyse(s, m).mark);
});

test("hanging_the_queen_is_a_blunder", () => {
  const { s, m } = move("4k3/p7/1n6/8/8/8/8/1Q2K3 w - - 0 1", "Qxb6");
  expect(analyse(s, m).mark).toBe("blunder");
});

test("a_rook_left_to_a_pawn_is_a_sacrifice", () => {
  const { s, m } = move("4k3/8/2p5/8/8/8/8/3RK3 w - - 0 1", "Rd5");
  expect(isSacrifice(s, m)).toBe(true);
  const quiet = move("4k3/8/2p5/8/8/8/8/3RK3 w - - 0 1", "Rd2");
  expect(isSacrifice(quiet.s, quiet.m)).toBe(false);
});

test("thresholds", () => {
  const { s, m } = move("4k3/8/8/8/8/8/8/3RK3 w - - 0 1", "Rd2");
  const other = legalMoves(s).find((x) => san(s, x) === "Rd8+")!;
  const scored = (v: number) => [{ m: other, v: 0 }, { m, v }];
  expect(classify(s, m, scored(-10)).mark).toBe("excellent");
  expect(classify(s, m, scored(-40)).mark).toBe("good");
  expect(classify(s, m, scored(-80)).mark).toBe("inaccuracy");
  expect(classify(s, m, scored(-180)).mark).toBe("mistake");
  expect(classify(s, m, scored(-600)).mark).toBe("blunder");
  // Opponent had just blundered (we were at 50%, now the best move gives ~85%), and we let it pass.
  expect(classify(s, m, [{ m: other, v: 500 }, { m, v: 0 }], 50).mark).toBe("miss");
});
