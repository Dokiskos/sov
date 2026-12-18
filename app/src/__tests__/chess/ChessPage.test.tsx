import { expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { accuracy, ChessPage, fmtClock, newGame, play, tally } from "../../components/ChessPage";
import { legalMoves, san } from "../../chess/rules";

vi.mock("@tauri-apps/api/core", async (orig) => ({ ...(await orig<typeof import("@tauri-apps/api/core")>()), invoke: vi.fn(async () => undefined) }));

test("player_moves_and_the_bot_answers", { timeout: 10000 }, async () => {
  localStorage.setItem("sovereign-chess", JSON.stringify({ level: "easy", color: "w", clock: "none" }));
  render(<ChessPage />);
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  fireEvent.click(screen.getByRole("button", { name: "e2 white pawn" }));
  fireEvent.click(screen.getByRole("button", { name: "e4" }));
  expect(screen.getByRole("button", { name: "e4 white pawn" })).toBeInTheDocument();
  const moves = screen.getByRole("list", { name: "Moves" });
  expect(moves.textContent).toContain("e4");
  // The bot (black) replies; its move fills the second column.
  await screen.findByText((_, el) => el?.tagName === "LI" && !!el.children[1]?.textContent?.trim(), {}, { timeout: 4000 });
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

test("tally_counts_marks_per_side", () => {
  const g = { ...newGame({ level: "easy", color: "b", clock: "none" }), marks: ["best", "blunder", null, "best"] as const };
  const t = tally({ ...g, marks: [...g.marks] });
  // You are Black: plies 1 and 3 are yours.
  expect(t.best).toEqual([1, 1]);
  expect(t.blunder).toEqual([1, 0]);
});

test("stepping_back_shows_the_earlier_position", async () => {
  localStorage.setItem("sovereign-chess", JSON.stringify({ level: "easy", color: "w", clock: "none" }));
  render(<ChessPage />);
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  fireEvent.click(screen.getByRole("button", { name: "e2 white pawn" }));
  fireEvent.click(screen.getByRole("button", { name: "e4" }));
  fireEvent.click(screen.getByRole("button", { name: "First move" }));
  expect(screen.getByRole("button", { name: "e2 white pawn" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Last move" }));
  expect(screen.getByRole("button", { name: "e4 white pawn" })).toBeInTheDocument();
});

test("accuracy_averages_each_side", () => {
  const g = { ...newGame({ level: "easy", color: "w", clock: "none" }), acc: [100, 50, 80, null] };
  expect(accuracy(g)).toEqual([90, 50]);
});

test("rematch_swaps_colours_and_keeps_the_rest", () => {
  localStorage.setItem("sovereign-chess", JSON.stringify({ level: "easy", color: "w", clock: "none" }));
  render(<ChessPage />);
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  fireEvent.click(screen.getByRole("button", { name: "Resign" }));
  fireEvent.click(screen.getByRole("button", { name: "Rematch" }));
  // Now Black: the board is turned, so a8 is at the bottom right and White's pawns are at the top.
  expect(screen.getByRole("button", { name: "Resign" })).toBeInTheDocument();
  expect(screen.getAllByRole("button").find((b) => /white pawn|black pawn|^[a-h][1-8]/.test(b.getAttribute("aria-label") ?? ""))?.getAttribute("aria-label")).toMatch(/^h1/);
  expect(JSON.parse(localStorage.getItem("sovereign-chess")!).color).toBe("w"); // the saved choice stays
});

test("taken pieces and the material lead", async () => {
  const { taken } = await import("../../components/ChessPage");
  const { parseFen } = await import("../../chess/rules");
  // White has taken a knight and a pawn, Black a pawn: White is 3 up.
  const b = parseFen("rnbqkb1r/ppp1pppp/8/8/8/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1").board;
  expect(taken(b, "w")).toEqual({ kinds: ["n", "p"], lead: 3 });
  expect(taken(b, "b")).toEqual({ kinds: ["p"], lead: 0 });
});

test("online: my move goes to the server, the friend's comes back onto the board", async () => {
  const { invoke } = await import("@tauri-apps/api/core");
  let moves: string[] = [];
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = args as { action?: string; uci?: string };
    if (cmd === "chess_game" && a.action === "move") moves = [...moves, a.uci!, "e7e5"];
    if (cmd === "chess_game") return { id: "g", white: { id: "1", name: "Me" }, black: { id: "2", name: "Bob" }, clock: "1+1", time: { w: 61000, b: 60000 }, you: "w", moves, status: "playing", result: null, invited_by_you: true };
    return undefined;
  });
  render(<ChessPage online={{ id: "1".repeat(16), you: "w", opponent: "Bob" }} />);
  expect(screen.getByText("vs Bob")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "e2 white pawn" }));
  fireEvent.click(screen.getByRole("button", { name: "e4" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("chess_game", { id: "1".repeat(16), action: "move", ply: 0, uci: "e2e4" }));
  expect(await screen.findByRole("button", { name: "e5 black pawn" }, { timeout: 4000 })).toBeInTheDocument();
  expect(document.querySelectorAll(".chess-clock")).toHaveLength(2);
  expect(document.querySelector(".mk")).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("chess_engine_ready");
});
