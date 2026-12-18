import { expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { SocialOverlay } from "../components/SocialOverlay";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (path: string) => path }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

test("the overlay lists chats, opens one, and Esc closes the window", async () => {
  const bob = "b".repeat(16);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "clips_list") return [{ name: "Finale", path: "game.mp4", modified: 12, size: 1234 }];
    if (cmd === "friends_me") return { name: "Doki", code: "ABCD2345", id: "a".repeat(16) };
    if (cmd === "friends_list") return { friends: [{ id: bob, name: "Bob", online: true }], incoming: [], outgoing: [] };
    if (cmd === "chats_list") return [{ friend: bob, mine: false, kind: "text", body: "gg", created: 1, unread: 1 }];
    if (cmd === "chat_messages") return (args as { after: number }).after ? [] : [{ id: 1, mine: false, kind: "text", text: "gg wp", clip: null, created: 1, read: true }];
    if (cmd === "chat_state") return { reactions: [], typing: [] };
    if (cmd === "media_now") return { title: "Track A", artist: "Artist", playing: true, app: "Spotify", cover: null };
    if (cmd === "groups_list" || cmd === "list_games" || cmd === "shared_inbox") return [];
    return undefined;
  });
  render(<SocialOverlay />);
  fireEvent.click(await screen.findByRole("button", { name: /Bob/ }));
  expect(await screen.findByText("gg wp")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Message @Bob" })).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("media_control", { action: "toggle" }));
  expect(screen.getByText("gg wp")).toBeInTheDocument();
  const draft = screen.getByRole("textbox", { name: "Message @Bob" });
  fireEvent.change(draft, { target: { value: "hold on" } });
  fireEvent.click(screen.getByRole("button", { name: "Clips" }));
  fireEvent.click(await screen.findByText("Finale"));
  expect(screen.getByRole("combobox")).toHaveValue("d:" + bob);
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  const preview = document.querySelector("video")!;
  Object.defineProperty(preview, "duration", { value: 75 });
  fireEvent.loadedMetadata(preview);
  expect(screen.getByText(/1:15/)).toBeInTheDocument();
  expect(invoke).not.toHaveBeenCalledWith("clip_share", expect.anything());
  vi.mocked(invoke).mockRejectedValueOnce(new Error("Offline"));
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const retry = await screen.findByRole("button", { name: "Retry" });
  expect(screen.getByRole("combobox")).toHaveValue("d:" + bob);
  fireEvent.click(retry);
  expect(await screen.findByText("Clip sent")).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledWith("clip_share", { path: "game.mp4", to: [bob], group: undefined });
  fireEvent.click(await screen.findByText("Finale"));
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "overlay_close")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Web" }));
  fireEvent.change(screen.getByLabelText("Search or enter an HTTPS address"), {target:{value:"craft & build"}});
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  expect(invoke).toHaveBeenCalledWith("mini_browser", {url:"https://duckduckgo.com/?q=craft%20%26%20build"});
  fireEvent.click(screen.getByRole("button", { name: "Music" }));
  expect(screen.getByText("Spotify")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Social" }));
  expect(screen.getByRole("textbox", { name: "Message @Bob" })).toHaveValue("hold on");
  fireEvent.click(screen.getByRole("button", { name: /Chats/ }));
  expect(await screen.findByRole("button", { name: /Bob/ })).toBeInTheDocument();
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => expect(vi.mocked(invoke).mock.calls.some(([c]) => c === "overlay_close")).toBe(true));
});

test("the in-game panel opens the party with its chat", async () => {
  const pid = "d".repeat(16);
  const me = { name: "Doki", code: "ABCD2345", id: "a".repeat(16) };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "friends_me") return me;
    if (cmd === "friends_list") return { friends: [], incoming: [], outgoing: [] };
    if (cmd === "party" && (args as { action: string }).action === "")
      return {
        party: { id: pid, code: "PARTY123", privacy: "friends", leader: me.id, you: me.id, you_leader: true, max: 8, members: [{ id: me.id, name: "Doki", avatar: null, friend: true, leader: true, online: true, status: "online", playing: null, voice: null }], call: null, lobby: null },
        invites: [],
      };
    if (cmd === "group_messages") return [{ id: 1, mine: true, kind: "text", text: "party time", clip: null, created: 1, read: true }];
    if (cmd === "chat_state") return { reactions: [], typing: [] };
    if (cmd === "media_now") return null;
    if (cmd === "groups_list" || cmd === "list_games" || cmd === "shared_inbox" || cmd === "chats_list" || cmd === "clips_list") return [];
    return undefined;
  });
  render(<SocialOverlay />);
  fireEvent.click(await screen.findByRole("button", { name: "Party" }));
  expect(await screen.findByText("PARTY123")).toBeInTheDocument();
  expect(await screen.findByText("party time")).toBeInTheDocument();
  // the party's chat has no "Leave group": leaving is the party's own button
  expect(screen.queryByRole("button", { name: "Leave group" })).toBeNull();
  expect(screen.getByRole("button", { name: "Leave party" })).toBeInTheDocument();
});
