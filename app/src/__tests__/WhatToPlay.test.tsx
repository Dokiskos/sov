import { afterEach, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { WhatToPlay, Wheel } from "../components/WhatToPlay";
import type { Party, PartyGames, PartyPoll, PartyState } from "../api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));

const me = "a".repeat(16);
const bob = "b".repeat(16);
const member = (id: string, name: string) => ({ id, name, avatar: null, friend: true, leader: id === me, online: true, status: "online", playing: null, voice: null });
const party = (over: Partial<Party> = {}): Party => ({
  id: "d".repeat(16),
  code: "PARTY123",
  privacy: "friends",
  leader: me,
  you: me,
  you_leader: true,
  max: 8,
  members: [member(me, "Doki"), member(bob, "Bob")] as Party["members"],
  call: null,
  lobby: null,
  poll: null,
  ...over,
});
const games = (over: Partial<PartyGames> = {}): PartyGames => ({
  members: 2,
  sharing: ["Doki", "Bob"],
  not_sharing: [],
  you_share: true,
  games: [
    { key: "valheim", name: "Valheim", count: 2, who: ["Doki", "Bob"], everyone: true, mp: true },
    { key: "stardew valley", name: "Stardew Valley", count: 2, who: ["Doki", "Bob"], everyone: true, mp: true },
    { key: "hades", name: "Hades", count: 1, who: ["Doki"], everyone: false, mp: false },
    { key: "terraria", name: "Terraria", count: 1, who: ["Bob"], everyone: false, mp: null },
  ],
  ...over,
});
const poll = (over: Partial<PartyPoll> = {}): PartyPoll => ({
  id: "p".repeat(16),
  kind: "vote",
  status: "open",
  winner: null,
  land: null,
  tie: false,
  ends: 0,
  left: 30,
  lobby: null,
  voted: 0,
  options: [
    { key: "valheim", name: "Valheim", votes: 0, mine: false },
    { key: "hades", name: "Hades", votes: 0, mine: false },
  ],
  ...over,
});

afterEach(() => {
  vi.mocked(invoke).mockReset();
  vi.useRealTimers();
});

const serve = (g: () => PartyGames, onPoll?: (a: Record<string, unknown>) => PartyState) =>
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (cmd === "party_games") return g();
    if (cmd === "games_share") return { sharing: a.share, count: a.share ? 3 : 0 };
    if (cmd === "party_poll") return onPoll?.(a) ?? { party: party(), invites: [] };
    return undefined;
  });

test("sharing is opt-in, and turning it off says so", async () => {
  let g = games({ you_share: false, sharing: ["Bob"], not_sharing: ["Doki"], games: [] });
  serve(() => g);
  const notify = vi.fn();
  render(<WhatToPlay party={party()} notify={notify} onState={vi.fn()} refresh={vi.fn()} />);
  const box = await screen.findByRole("checkbox", { name: /Share my installed games/ });
  expect(box).not.toBeChecked();
  expect(screen.getByText("Not sharing: Doki")).toBeInTheDocument();
  expect(screen.getByText("Nobody in the party shares their games yet.")).toBeInTheDocument();
  // not sharing: nothing is sent on its own
  expect(invoke).not.toHaveBeenCalledWith("games_share", expect.anything());

  g = games();
  fireEvent.click(box);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("games_share", { share: true }));
  await waitFor(() => expect(notify).toHaveBeenCalledWith("Sharing 3 games with your party", "info"));
  expect(await screen.findByText("Valheim")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("checkbox", { name: /Share my installed games/ }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("games_share", { share: false }));
  expect(notify).toHaveBeenCalledWith("Your games aren't shared any more", "info");
});

test("someone who already shares sends this PC's list again once", async () => {
  serve(() => games());
  render(<WhatToPlay party={party()} notify={vi.fn()} onState={vi.fn()} refresh={vi.fn()} />);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("games_share", { share: true }));
  await screen.findByText("Valheim");
  await act(async () => {});
  expect(vi.mocked(invoke).mock.calls.filter(([c]) => c === "games_share")).toHaveLength(1);
});

test("filters show who has what, and the leader starts a vote with the picked games", async () => {
  const sent: Record<string, unknown>[] = [];
  const onState = vi.fn();
  serve(games, (a) => (sent.push(a), { party: party({ poll: poll() }), invites: [] }));
  render(<WhatToPlay party={party()} notify={vi.fn()} onState={onState} refresh={vi.fn()} />);
  await screen.findByText("Valheim");
  expect(screen.getByText("Terraria").parentElement).toHaveTextContent("1 of 2 have it · Multiplayer not known");
  expect(screen.getByText("Hades").parentElement).toHaveTextContent("Single player");

  fireEvent.click(screen.getByRole("checkbox", { name: "Everyone has it" }));
  expect(screen.queryByText("Hades")).toBeNull();
  expect(screen.getByText("Stardew Valley")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "Everyone has it" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Multiplayer" }));
  expect(screen.queryByText("Terraria")).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "Multiplayer" }));
  fireEvent.change(screen.getByLabelText("Search shared games"), { target: { value: "her" } });
  expect(screen.queryByText("Valheim")).toBeNull();
  fireEvent.change(screen.getByLabelText("Search shared games"), { target: { value: "" } });

  const start = screen.getByRole("button", { name: /Start a vote/ });
  expect(start).toBeDisabled(); // two games at least
  fireEvent.click(screen.getByRole("checkbox", { name: "Add Valheim to the choice" }));
  expect(start).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: "Add Hades to the choice" }));
  expect(screen.getByText("2 of 12 picked")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Vote length"), { target: { value: "15" } });
  fireEvent.click(start);
  await waitFor(() => expect(sent).toEqual([{ action: "start", kind: "vote", options: ["valheim", "hades"], seconds: 15, option: undefined }]));
  expect(onState).toHaveBeenCalledWith({ party: party({ poll: poll() }), invites: [] });
});

test("a member who doesn't lead can't pick or start anything", async () => {
  serve(games);
  render(<WhatToPlay party={party({ you_leader: false, leader: bob })} notify={vi.fn()} onState={vi.fn()} refresh={vi.fn()} />);
  await screen.findByText("Valheim");
  expect(screen.queryByRole("checkbox", { name: /to the choice/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /Start a vote/ })).toBeNull();
  expect(screen.getByText(/The leader picks a few of these/)).toBeInTheDocument();
});

test("a vote counts down, takes a vote, lets the leader stop it, and reads the result again at the end", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const sent: Record<string, unknown>[] = [];
  const onState = vi.fn();
  const refresh = vi.fn();
  serve(games, (a) => (sent.push(a), { party: party(), invites: [] }));
  const p = party({ poll: poll({ left: 3, voted: 1, options: [{ key: "valheim", name: "Valheim", votes: 1, mine: true }, { key: "hades", name: "Hades", votes: 0, mine: false }] }) });
  render(<WhatToPlay party={p} notify={vi.fn()} onState={onState} refresh={refresh} />);
  const vote = screen.getByRole("region", { name: "Party vote" });
  expect(within(vote).getByText(/3 s left/)).toHaveTextContent("3 s left · 1 of 2 voted");
  expect(within(vote).getByRole("button", { name: /Valheim/ })).toHaveAttribute("aria-pressed", "true");

  fireEvent.click(within(vote).getByRole("button", { name: /Hades/ }));
  await waitFor(() => expect(sent[0]).toEqual({ action: "vote", kind: undefined, options: undefined, seconds: undefined, option: "hades" }));
  fireEvent.click(within(vote).getByRole("button", { name: "Stop the vote" }));
  await waitFor(() => expect(sent[1]).toMatchObject({ action: "cancel" }));

  await act(async () => void vi.advanceTimersByTime(3600));
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(within(vote).getByRole("button", { name: /Hades/ })).toBeDisabled();
});

test("the result names the winner, a tie, and what happens next", () => {
  serve(games);
  const done = poll({ status: "done", winner: "hades", tie: true, left: 0, options: [{ key: "valheim", name: "Valheim", votes: 1, mine: false }, { key: "hades", name: "Hades", votes: 1, mine: true }] });
  render(<WhatToPlay party={party({ poll: done })} notify={vi.fn()} onState={vi.fn()} refresh={vi.fn()} />);
  const won = screen.getByRole("status");
  expect(won).toHaveTextContent("🏆 Hades it is!");
  expect(won).toHaveTextContent("It was a tie, so it was picked at random.");
  expect(won).toHaveTextContent(/The game starts for everyone once all in the lobby are ready/);
});

test("every screen's wheel stops on the game the server picked", () => {
  const options = ["A", "B", "C", "D"].map((n) => ({ key: n.toLowerCase(), name: n, votes: 0, mine: false }));
  const { container, rerender } = render(<Wheel poll={poll({ kind: "wheel", status: "done", winner: "c", options })} />);
  const turn = () => Number((container.querySelector("svg > g") as SVGGElement).style.transform.match(/rotate\((-?[\d.]+)deg\)/)![1]);
  // slice C is the third of four (90° each): its middle, 225°, ends under the pointer at the top
  expect((turn() + 225) % 360).toBe(0);
  expect(screen.getByRole("img")).toHaveAccessibleName("The wheel stopped on C");
  rerender(<Wheel poll={poll({ kind: "wheel", status: "done", winner: "a", options })} />);
  expect((turn() + 45) % 360).toBe(0);
});
