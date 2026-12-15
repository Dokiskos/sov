import { expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { SocialOverlay } from "../components/SocialOverlay";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

test("the overlay lists chats, opens one, and Esc closes the window", async () => {
  const bob = "b".repeat(16);
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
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
  fireEvent.click(screen.getByRole("button", { name: /Chats/ }));
  expect(await screen.findByRole("button", { name: /Bob/ })).toBeInTheDocument();
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => expect(vi.mocked(invoke).mock.calls.some(([c]) => c === "overlay_close")).toBe(true));
});
