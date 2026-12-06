import { expect, test } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ChessPage, fmtClock, newGame, play } from "../../components/ChessPage";
import { legalMoves, san } from "../../chess/rules";

test("player_moves_and_the_bot_answers", async () => {
  localStorage.setItem("sovereign-chess", JSON.stringify({ level: "easy", color: "w", clock: "none" }));
  render(<ChessPage />);
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  fireEvent.click(screen.getByRole("button", { name: "e2 white pawn" }));
  fireEvent.click(screen.getByRole("button", { name: "e4" }));
  expect(screen.getByRole("button", { name: "e4 white pawn" })).toBeInTheDocument();
  const moves = screen.getByRole("list", { name: "Moves" });
  expect(moves.textContent).toContain("e4");
  // The bot (black) replies; its move fills the second column.
  await screen.findByText((_, el) => el?.tagName === "LI" && /^e4\S+$/.test(el.textContent ?? ""), {}, { timeout: 3000 });
});

test("increment_is_added_after_a_move", () => {
  const g = newGame({ level: "easy", color: "w", clock: "1+1" });
  const m = legalMoves(g.st).find((m) => san(g.st, m) === "e4")!;
  expect(play(g, m).time.w).toBe(61_000);
});

test("clock_format", () => {
  expect(fmtClock(300_000)).toBe("5:00");
  expect(fmtClock(65_400)).toBe("1:05");
  expect(fmtClock(9_450)).toBe("9.4");
});
