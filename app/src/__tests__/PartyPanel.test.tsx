import { afterEach, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { PartyPanel } from "../components/PartyPanel";
import type { Party, PartyState } from "../api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(async () => true), open: vi.fn() }));

const me = { name: "Doki", code: "ABCD2345", id: "a".repeat(16) };
const bob = "b".repeat(16);
const cem = "c".repeat(16);
const pid = "d".repeat(16);
const friends = [
  { id: bob, name: "Bob", online: true },
  { id: cem, name: "Cem", online: false },
] as never[];
const member = (id: string, name: string, extra = {}) => ({ id, name, avatar: null, friend: true, leader: false, online: true, status: "online", playing: null, voice: null, ...extra });
const party = (over: Partial<Party> = {}): Party => ({
  id: pid,
  code: "PARTY123",
  privacy: "friends",
  leader: me.id,
  you: me.id,
  you_leader: true,
  max: 8,
  members: [member(me.id, "Doki", { leader: true }), member(bob, "Bob", { voice: { muted: false, deafened: false, speaking: true } })] as Party["members"],
  call: { id: "e".repeat(16), members: 1 },
  lobby: null,
  ...over,
});
afterEach(() => {
  vi.mocked(invoke).mockReset();
  vi.useRealTimers();
});

const serve = (state: () => PartyState, onAct?: (action: string, a: Record<string, unknown>) => PartyState | undefined) =>
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (cmd === "party") return a.action === "" ? state() : onAct?.(a.action as string, a) ?? state();
    if (cmd === "lobby_new") return { id: "f".repeat(16) };
    if (cmd === "lobby")
      return { id: "f".repeat(16), game: "Valheim", status: "open", host: { id: me.id, name: "Doki" }, members: [{ id: me.id, name: "Doki", ready: false }], ready: 0, you_ready: false, you_in: true, you_host: true, max: 8 };
    if (cmd === "group_messages" || cmd === "list_games") return [];
    return undefined;
  });

test("with no party: start one with the chosen privacy, join with a code, or take an invite", async () => {
  let st: PartyState = { party: null, invites: [{ party: pid, from: { id: bob, name: "Bob" }, members: 2, created: 1 }] };
  const counts: number[] = [];
  serve(() => st, (action, a) => {
    if (action === "accept") st = { party: party({ you_leader: false, leader: bob }), invites: [] };
    return undefined;
    void a;
  });
  render(<PartyPanel me={me} friends={friends} games={[]} notify={vi.fn()} onInvites={(n) => counts.push(n)} />);
  expect(await screen.findByText("Bob invited you")).toBeInTheDocument();
  expect(counts).toContain(1);

  fireEvent.click(screen.getByLabelText(/Invite only/));
  fireEvent.click(screen.getAllByRole("button", { name: "Start a party" })[0]);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("party", { action: "create", code: undefined, id: undefined, privacy: "invite", newCode: undefined }));

  // a code is 8 letters or digits, sent upper case
  const join = screen.getAllByRole("button", { name: "Join" }).slice(-1)[0];
  fireEvent.change(screen.getByLabelText("Party code"), { target: { value: "ab12" } });
  expect(join).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Party code"), { target: { value: "ab12cd34" } });
  fireEvent.click(join);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("party", expect.objectContaining({ action: "join", code: "AB12CD34" })));

  fireEvent.click(screen.getAllByRole("button", { name: "Join" })[0]);
  expect(await screen.findByText("Bob", { selector: "b" })).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledWith("party", expect.objectContaining({ action: "accept", id: pid }));
  // a member who doesn't lead sees no leader controls
  expect(screen.queryByRole("button", { name: "Make leader" })).toBeNull();
  expect(screen.queryByText("Party settings")).toBeNull();
  expect(screen.getByText(/The leader picks the game/)).toBeInTheDocument();
});

test("the leader sees who talks, moves the lead, removes someone, invites and changes the code", async () => {
  let st: PartyState = { party: party(), invites: [] };
  serve(() => st, (action) => {
    if (action === "leader") st = { party: party({ you_leader: false, leader: bob, members: [member(me.id, "Doki"), member(bob, "Bob", { leader: true })] as Party["members"] }), invites: [] };
    return undefined;
  });
  const notify = vi.fn();
  render(<PartyPanel me={me} friends={friends} games={[]} notify={notify} />);
  expect(await screen.findByText("PARTY123")).toBeInTheDocument();
  expect(screen.getByLabelText("Bob is talking")).toHaveClass("talking");
  expect(screen.getByRole("button", { name: /Join voice \(1 in it\)/ })).toBeInTheDocument();

  fireEvent.click(screen.getByText("Invite friends"));
  // Bob is already in; Cem is offline but can still be invited
  expect(screen.getAllByText("Cem")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Invite" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("party", expect.objectContaining({ action: "invite", id: cem })));

  fireEvent.click(screen.getByText("Party settings"));
  fireEvent.click(screen.getByRole("button", { name: "New code" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("party", expect.objectContaining({ action: "settings", newCode: true })));
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "open" } });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("party", expect.objectContaining({ action: "settings", privacy: "open" })));

  vi.mocked(ask).mockResolvedValueOnce(false);
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(ask).toHaveBeenCalled());
  expect(invoke).not.toHaveBeenCalledWith("party", expect.objectContaining({ action: "kick" }));

  fireEvent.click(screen.getByRole("button", { name: "Make leader" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("party", expect.objectContaining({ action: "leader", id: bob })));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Make leader" })).toBeNull());
  expect(notify).toHaveBeenCalledWith("Bob leads the party now", "info");
});

test("the leader picks the game for a party lobby; voice starts in the party", async () => {
  let st: PartyState = { party: party({ call: null }), invites: [] };
  serve(() => st);
  const games = [{ id: "g1", name: "Valheim", art: {} }] as never[];
  render(<PartyPanel me={me} friends={friends} games={games} notify={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /Start voice/ }));
  expect(invoke).toHaveBeenCalledWith("call_start", { scope: "g", chat: pid });
  fireEvent.click(screen.getByRole("button", { name: /Pick the game/ }));
  st = { party: party({ call: null, lobby: "f".repeat(16) }), invites: [] };
  fireEvent.click(screen.getByRole("button", { name: /Valheim/ }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("lobby_new", { scope: "g", chat: pid, game: "Valheim" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("lobby", { id: "f".repeat(16), action: "" }));
  // the lobby card with its ready button shows in the party
  expect(await screen.findByRole("button", { name: "I'm ready" })).toBeInTheDocument();
});

test("when the server can't be reached the last party stays, with a notice", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let fail = false;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd !== "party") return undefined;
    if (fail) throw "Can't reach SOV's server";
    return { party: party(), invites: [] };
  });
  render(<PartyPanel me={me} friends={friends} games={[]} notify={vi.fn()} chat={(g) => <p>chat of {g.name} with {g.members.length}</p>} />);
  expect(await screen.findByText("chat of Party with 2")).toBeInTheDocument();
  fail = true;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3100);
  });
  expect(await screen.findByText(/Reconnecting/)).toBeInTheDocument();
  expect(screen.getByText("PARTY123")).toBeInTheDocument();
  fail = false;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3100);
  });
  await waitFor(() => expect(screen.queryByText(/Reconnecting/)).toBeNull());
});

test("an open vote shows by itself; otherwise What should we play? opens on a press", async () => {
  let st: PartyState = { party: party(), invites: [] };
  serve(() => st);
  render(<PartyPanel me={me} friends={friends} games={[]} notify={vi.fn()} />);
  const btn = await screen.findByRole("button", { name: /What should we play\?/ });
  expect(btn).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(btn);
  expect(screen.getByRole("region", { name: "What should we play?" })).toBeInTheDocument();
  fireEvent.click(btn);
  expect(screen.queryByRole("region", { name: "What should we play?" })).toBeNull();

  st = {
    party: party({
      poll: { id: "p".repeat(16), kind: "vote", status: "open", winner: null, land: null, tie: false, ends: 0, left: 30, lobby: null, voted: 0, options: [{ key: "valheim", name: "Valheim", votes: 0, mine: false }, { key: "hades", name: "Hades", votes: 0, mine: false }] },
    }),
    invites: [],
  };
  await act(async () => void (await new Promise((r) => setTimeout(r, 3200))));
  expect(await screen.findByRole("region", { name: "Party vote" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /What should we play\?/ })).toBeDisabled();
}, 10000);
