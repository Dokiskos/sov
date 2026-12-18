import { expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { FriendsPage } from "../components/FriendsPage";
import { chatSearch } from "../api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
// chatSearch is added to api.ts separately; mocked here so this file doesn't depend on its command name
vi.mock("../api", async (orig) => ({ ...(await orig<typeof import("../api")>()), chatSearch: vi.fn() }));

test("pick a name, accept a request, save a shared clip", async () => {
  let me: { name: string; code: string } | null = null;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "friends_me") return me;
    if (cmd === "friends_register") return (me = { name: (args as { name: string }).name, code: "ABCD2345" });
    if (cmd === "friends_list") return { friends: [{ id: "f".repeat(16), name: "Bob", online: true, playing: "Subnautica" }], incoming: [{ id: "a".repeat(16), name: "Cat" }], outgoing: [] };
    if (cmd === "chats_list") return [{ friend: "f".repeat(16), mine: false, kind: "text", body: "gg", created: 1, unread: 1 }];
    if (cmd === "chat_messages") return (args as { after: number }).after ? [] : [{ id: 1, mine: false, kind: "text", text: "gg wp", clip: null, created: 1, read: false }, { id: 2, mine: false, kind: "clip", text: null, clip: { id: "c".repeat(24), name: "Ace", size: 1048576, ready: true }, created: 2, read: false }];
    if (cmd === "groups_list") return [];
    if (cmd === "chat_state") return { reactions: [{ msg: 1, emoji: "🔥", count: 2, mine: false, names: ["Bob", "Cat"] }], typing: ["Bob"] };
    if (cmd === "friends_hosting") return null;
    if (cmd === "chess_new") return { id: "1".repeat(16) };
    if (cmd === "shared_inbox") return [{ id: "c".repeat(24), name: "Ace", size: 1048576, created: 1, expires: Date.now() / 1000 + 86400 * 3, seen: false, sender: "Bob" }];
    return undefined;
  });
  render(<FriendsPage notify={() => {}} />);
  fireEvent.change(await screen.findByRole("textbox", { name: "Your name" }), { target: { value: "Doki_1" } });
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  expect(await screen.findByText("#ABCD2345")).toBeInTheDocument();
  expect((await screen.findAllByText("Playing Subnautica")).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("tab", { name: /Pending/ }));
  fireEvent.click(screen.getByRole("button", { name: "Accept" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("friends_accept", { id: "a".repeat(16) }));
  fireEvent.click(screen.getByRole("tab", { name: /Clips/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("shared_download", { id: "c".repeat(24), name: "Ace", sender: "Bob", size: 1048576 }));
  // the chat: messages, the clip as a card, sending a message
  fireEvent.click(screen.getAllByRole("button", { name: /^Bob/ })[0]);
  expect(await screen.findByText("gg wp")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Watch" })).toBeInTheDocument();
  expect(await screen.findByText("Bob is typing…")).toBeInTheDocument();
  fireEvent.click(screen.getByTitle("Bob, Cat"));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_react", { scope: "d", chat: "f".repeat(16), msg: 1, emoji: "🔥" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Message @Bob" }), { target: { value: "nice" } });
  fireEvent.submit(screen.getByRole("textbox", { name: "Message @Bob" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("message_send", { to: "f".repeat(16), group: false, text: "nice", invite: undefined }));
  // a challenge to chess from the + menu
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  fireEvent.click(await screen.findByRole("button", { name: /Challenge to chess/ }));
  fireEvent.click(await screen.findByRole("button", { name: /1 \+ 1/ }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("chess_new", { clock: "1+1", friend: "f".repeat(16) }));
});

test("a failed sign-up shows the error, can be retried, and a double submit sends one request", async () => {
  vi.mocked(invoke).mockReset();
  let tries = 0;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "friends_me") return null;
    if (cmd === "friends_register") {
      if (++tries === 1) throw "SOV's server can't be reached";
      await new Promise((r) => setTimeout(r, 20));
      return { name: "Doki_1", code: "ABCD2345", id: "e".repeat(16) };
    }
    if (cmd === "friends_list") return { friends: [], incoming: [], outgoing: [] };
    if (cmd === "chats_list" || cmd === "groups_list" || cmd === "shared_inbox") return [];
    return undefined;
  });
  render(<FriendsPage notify={() => {}} />);
  const box = await screen.findByRole("textbox", { name: "Your name" });
  fireEvent.change(box, { target: { value: "Doki_1" } });
  fireEvent.submit(box);
  expect(await screen.findByRole("alert")).toHaveTextContent("SOV's server can't be reached");
  fireEvent.submit(box);
  fireEvent.submit(box);
  expect(await screen.findByText("#ABCD2345")).toBeInTheDocument();
  expect(vi.mocked(invoke).mock.calls.filter((c) => c[0] === "friends_register")).toHaveLength(2);
});

test("a pending sign-up shows a busy label and status, locks the name, then a rejection can be retried", async () => {
  vi.mocked(invoke).mockReset();
  let fail: (e: string) => void = () => {};
  let tries = 0;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "friends_me") return null;
    if (cmd === "friends_register") {
      if (++tries === 1) return new Promise((_, no) => (fail = no));
      return { name: "Doki_1", code: "ABCD2345", id: "e".repeat(16) };
    }
    if (cmd === "friends_list") return null; // a non-JSON reply arrives as null: the page must not crash
    if (cmd === "chats_list" || cmd === "groups_list" || cmd === "shared_inbox") return [];
    return undefined;
  });
  render(<FriendsPage notify={() => {}} />);
  const box = await screen.findByRole("textbox", { name: "Your name" });
  fireEvent.change(box, { target: { value: "Doki_1" } });
  fireEvent.submit(box);
  expect(await screen.findByRole("status")).toHaveTextContent("Contacting SOV's server…");
  expect(screen.getByRole("button", { name: "Starting…" })).toBeDisabled();
  expect(box).toHaveAttribute("readonly");
  fail("SOV's server took too long to answer. Try again in a moment.");
  expect(await screen.findByRole("alert")).toHaveTextContent("took too long");
  expect(screen.queryByRole("status")).toBeNull();
  expect(box).not.toHaveAttribute("readonly");
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  expect(await screen.findByText("#ABCD2345")).toBeInTheDocument();
});

test("status menu, replies, edits, pins, mentions and the unread line", async () => {
  vi.mocked(invoke).mockReset();
  const bob = "f".repeat(16);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "friends_me") return { name: "Doki", code: "ABCD2345", id: "e".repeat(16), status: "online", share_game: true, share_server: true };
    if (cmd === "friends_list") return { friends: [{ id: bob, name: "Bob", online: true, status: "dnd", custom_status: "ranked grind" }], incoming: [], outgoing: [] };
    if (cmd === "chats_list") return [];
    if (cmd === "groups_list") return [];
    if (cmd === "chat_state") return { reactions: [], typing: [] };
    if (cmd === "friends_hosting") return null;
    if (cmd === "shared_inbox") return [];
    if (cmd === "friends_leaderboard") return [];
    if (cmd === "chat_messages")
      return (args as { after: number }).after
        ? []
        : [
            { id: 1, mine: true, kind: "text", text: "who's up", clip: null, created: 1, read: true, pinned: true },
            { id: 2, mine: false, kind: "text", text: "me @Doki", clip: null, created: 2, read: false, edited: true, reply: { id: 1, name: "Doki", text: "who's up" } },
          ];
    return undefined;
  });
  render(<FriendsPage notify={() => {}} />);
  // a friend's own status shows instead of "Online"
  expect((await screen.findAllByText("ranked grind")).length).toBeGreaterThan(0);

  // my status: do not disturb, a custom status, hiding my game, a theme
  fireEvent.click(screen.getByRole("button", { name: "Set status" }));
  fireEvent.click(screen.getByRole("button", { name: /Do Not Disturb/ }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("friends_presence", expect.objectContaining({ status: "dnd" })));
  fireEvent.change(screen.getByRole("textbox", { name: "Custom status" }), { target: { value: "afk 5" } });
  fireEvent.submit(screen.getByRole("textbox", { name: "Custom status" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("friends_presence", expect.objectContaining({ customStatus: "afk 5" })));
  fireEvent.click(screen.getByRole("switch", { name: /Show what I'm playing/ }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("friends_presence", expect.objectContaining({ shareGame: false })));
  fireEvent.click(screen.getByRole("radio", { name: /Sunset/ }));
  expect(document.querySelector(".dc.theme-sunset")).not.toBeNull();

  // the chat: reply line, mention, edited mark, unread line, pins
  fireEvent.click(screen.getAllByRole("button", { name: /^Bob/ })[0]);
  expect(await screen.findByText("me")).toBeInTheDocument();
  expect(screen.getByText("@Doki", { selector: ".dc-mention.me" })).toBeInTheDocument();
  expect(screen.getByText("(edited)")).toBeInTheDocument();
  expect(screen.getAllByRole("separator").some((x) => x.textContent === "New messages")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Pinned messages" }));
  expect(screen.getAllByText("who's up").length).toBeGreaterThan(1);

  // reply to Bob's message, then send
  fireEvent.click(screen.getAllByRole("button", { name: "Reply" })[1]);
  expect(screen.getByText("Replying to")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "Message @Bob" }), { target: { value: "gg" } });
  fireEvent.submit(screen.getByRole("textbox", { name: "Message @Bob" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("message_send", expect.objectContaining({ text: "gg", replyTo: 2 })));

  // edit my message
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const box = screen.getByRole("textbox", { name: "Edit message" });
  fireEvent.change(box, { target: { value: "who's up for a game" } });
  fireEvent.submit(box);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_message", { action: "edit", scope: "d", chat: bob, msg: 1, text: "who's up for a game" }));

  // muting the chat tells the notifier
  fireEvent.click(screen.getByRole("button", { name: "Mute" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("friends_set_muted", { ids: [bob] }));

  // @ suggests people
  fireEvent.change(screen.getByRole("textbox", { name: "Message @Bob" }), { target: { value: "hey @B" } });
  fireEvent.click(await screen.findByRole("option", { name: /Bob/ }));
  expect(screen.getByRole("textbox", { name: "Message @Bob" })).toHaveValue("hey @Bob ");
});

test("nicknames, history search and GIF markers", async () => {
  vi.mocked(invoke).mockReset();
  vi.mocked(chatSearch).mockReset();
  localStorage.clear();
  const bob = "f".repeat(16);
  const me = "e".repeat(16);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "friends_me") return { name: "Doki", code: "ABCD2345", id: me };
    if (cmd === "friends_list") return { friends: [{ id: bob, name: "Bob", online: true }], incoming: [], outgoing: [] };
    if (cmd === "friends_profile") return { id: bob, name: "Bob", created: 1, friends_since: 1, week: [], all_time: [] };
    if (cmd === "chat_messages")
      return (args as { after: number }).after
        ? []
        : [
            { id: 1, mine: false, kind: "text", text: "[gif:gg]", clip: null, created: 1, read: true },
            { id: 2, mine: false, kind: "text", text: "[gif:evil] https://x.test/a.gif", clip: null, created: 2, read: true },
          ];
    if (cmd === "chats_list" || cmd === "groups_list" || cmd === "shared_inbox") return [];
    if (cmd === "chat_state") return { reactions: [], typing: [] };
    return undefined;
  });
  vi.mocked(chatSearch).mockImplementation(async (_to, _g, query) => [{ id: 2, sender: bob, text: `found ${query}`, created: 2 }]);
  render(<FriendsPage notify={() => {}} />);

  // a nickname set in the profile card shows in the sidebar; the handle stays
  fireEvent.click((await screen.findAllByRole("button", { name: /^Bob/ }))[0]);
  fireEvent.click(await screen.findByTitle("Profile"));
  fireEvent.change(await screen.findByRole("textbox", { name: "Nickname" }), { target: { value: "Bobby" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findAllByText("Bobby")).length).toBeGreaterThan(1);
  expect(screen.getByText(/@Bob ·/, { selector: ".dc-status" })).toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem(`sov-nicks-${me}`)!)).toEqual({ [bob]: "Bobby" });
  expect(screen.getByRole("textbox", { name: "Message @Bob" })).toBeInTheDocument();

  // only the exact whitelisted marker becomes an image
  expect(await screen.findByAltText("GIF: gg")).toHaveAttribute("src", "/reactions/gg.gif");
  expect(screen.getByText("[gif:evil] https://x.test/a.gif")).toBeInTheDocument();
  expect(document.querySelectorAll(".dc-msgs img.dc-gif")).toHaveLength(1);

  // sending a GIF from the + menu
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  fireEvent.click(await screen.findByRole("button", { name: /Send a GIF/ }));
  fireEvent.click(screen.getByRole("button", { name: "GIF: wow" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("message_send", expect.objectContaining({ text: "[gif:wow]" })));

  // search is debounced: typing fast makes one call, with the author labelled
  fireEvent.click(screen.getByRole("button", { name: "Search messages" }));
  const box = screen.getByRole("textbox", { name: "Search messages" });
  fireEvent.change(box, { target: { value: "f" } });
  fireEvent.change(box, { target: { value: "fo" } });
  fireEvent.change(box, { target: { value: "foo" } });
  expect(await screen.findByText("found foo")).toBeInTheDocument();
  expect(chatSearch).toHaveBeenCalledTimes(1);
  expect(chatSearch).toHaveBeenCalledWith(bob, false, "foo");
  expect(screen.getByText(/^Bobby ·/, { selector: ".dc-search small" })).toBeInTheDocument();
});

test("edit my bio and banner; a friend's badges; a game lobby starts the game", async () => {
  vi.mocked(invoke).mockReset();
  localStorage.clear();
  const bob = "b".repeat(16);
  const me = "a".repeat(16);
  let lobby = { id: "c".repeat(16), game: "Terraria", status: "open", host: { id: me, name: "Doki" }, members: [{ id: me, name: "Doki" }, { id: bob, name: "Bob" }], you_in: true, you_host: true, max: 10 };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = args as Record<string, unknown>;
    if (cmd === "friends_me") return { name: "Doki", code: "ABCD2345", id: me, bio: null, banner: null };
    if (cmd === "friends_list") return { friends: [{ id: bob, name: "Bob", online: true }], incoming: [], outgoing: [] };
    if (cmd === "friends_profile")
      return a.id === me
        ? { id: me, name: "Doki", created: 1, friends_since: null, week: [], all_time: [], bio: null, banner: null, badges: ["early"] }
        : { id: bob, name: "Bob", created: 1, friends_since: 1, week: [], all_time: [], bio: "builds castles", banner: "ocean", badges: ["early", "chess"] };
    if (cmd === "chat_messages") return a.after ? [] : [{ id: 1, mine: true, kind: "lobby", text: null, clip: null, lobby: lobby.id, created: 1, read: true }];
    if (cmd === "chats_list" || cmd === "groups_list" || cmd === "shared_inbox") return [];
    if (cmd === "chat_state") return { reactions: [], typing: [] };
    if (cmd === "lobby") {
      if (a.action === "start") lobby = { ...lobby, status: "started" };
      return lobby;
    }
    return undefined;
  });
  render(<FriendsPage notify={() => {}} games={[{ id: "steam:105600", name: "Terraria", source: "steam", art: {} } as never]} />);

  // my profile: from the status menu
  fireEvent.click(await screen.findByRole("button", { name: "Set status" }));
  fireEvent.click(screen.getByRole("button", { name: /Edit profile/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit profile" }));
  fireEvent.change(screen.getByRole("textbox", { name: "About me" }), { target: { value: "  mining  " } });
  fireEvent.click(screen.getByRole("radio", { name: "Sunset" }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("friends_presence", expect.objectContaining({ bio: "mining", banner: "sunset" })));
  expect(screen.getByText("mining")).toBeInTheDocument();
  expect(document.querySelector(".dc-profile-banner.banner-sunset")).toBeTruthy();
  expect(screen.getByText(/Early member/)).toBeInTheDocument();

  // a friend's card shows their bio, banner and badges
  fireEvent.click((await screen.findAllByRole("button", { name: /^Bob/ }))[0]);
  fireEvent.click(await screen.findByTitle("Profile"));
  expect(await screen.findByText("builds castles")).toBeInTheDocument();
  expect(screen.getByText(/Chess winner/)).toBeInTheDocument();
  expect(document.querySelector(".dc-profile-banner.banner-ocean")).toBeTruthy();

  // the lobby card: the host starts it and the game opens here
  const start = await screen.findByRole("button", { name: "Start" });
  expect(start).toBeEnabled();
  expect(screen.getByText("Doki, Bob")).toBeInTheDocument();
  fireEvent.click(start);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("launch_game", { id: "steam:105600" }));
  expect(await screen.findByRole("button", { name: "Play" })).toBeInTheDocument();
});

test("the sidebar's Party opens the party page, and an invite shows there", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "friends_me") return { name: "Doki", code: "ABCD2345", id: "a".repeat(16) };
    if (cmd === "friends_list") return { friends: [], incoming: [], outgoing: [] };
    if (cmd === "party") return { party: null, invites: [{ party: "d".repeat(16), from: { id: "b".repeat(16), name: "Bob" }, members: 3, created: 1 }] };
    if (cmd === "chats_list" || cmd === "groups_list" || cmd === "shared_inbox") return [];
    return undefined;
  });
  render(<FriendsPage notify={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: /^Party/ }));
  expect(await screen.findByText("Bob invited you")).toBeInTheDocument();
  expect(screen.getByText("3 in the party")).toBeInTheDocument();
  // the invite count shows on the sidebar button too
  expect(await screen.findByLabelText("Party invites: 1")).toBeInTheDocument();
});

test("a shared Minecraft profile shows as a card in the chat and can be sent from the plus menu", async () => {
  vi.mocked(invoke).mockReset();
  localStorage.clear();
  const bob = "b".repeat(16);
  const share = "5".repeat(16);
  const card = { id: share, owner: { id: bob, name: "Bob" }, name: "Create with friends", mc: "1.20.1", loader: "fabric", mods: 42, updated: 1 };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = args as Record<string, unknown>;
    if (cmd === "friends_me") return { name: "Doki", code: "ABCD2345", id: "a".repeat(16) };
    if (cmd === "friends_list") return { friends: [{ id: bob, name: "Bob", online: true }], incoming: [], outgoing: [] };
    if (cmd === "chat_messages") return a.after ? [] : [{ id: 1, mine: false, kind: "mcsync", text: null, clip: null, mcsync: share, created: 1, read: true }];
    if (cmd === "chats_list" || cmd === "groups_list" || cmd === "shared_inbox") return [];
    if (cmd === "chat_state") return { reactions: [], typing: [] };
    if (cmd === "mc_sync_card") return card;
    if (cmd === "mc_sync_shares") return [{ ...card, id: "6".repeat(16), name: "My pack", mine: true }];
    return undefined;
  });
  render(<FriendsPage notify={() => {}} />);
  fireEvent.click((await screen.findAllByRole("button", { name: /^Bob/ }))[0]);
  expect(await screen.findByText("Create with friends")).toBeInTheDocument();
  expect(screen.getByText(/42 mods/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  fireEvent.click(await screen.findByRole("button", { name: /Share a Minecraft profile/ }));
  fireEvent.click(await screen.findByRole("button", { name: /My pack/ }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("message_send", expect.objectContaining({ to: bob, group: false, mcsync: "6".repeat(16) })));
});
