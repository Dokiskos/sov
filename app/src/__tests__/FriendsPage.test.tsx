import { expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { FriendsPage } from "../components/FriendsPage";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

test("pick a name, accept a request, save a shared clip", async () => {
  let me: { name: string; code: string } | null = null;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "friends_me") return me;
    if (cmd === "friends_register") return (me = { name: (args as { name: string }).name, code: "ABCD2345" });
    if (cmd === "friends_list") return { friends: [{ id: "f".repeat(16), name: "Bob", online: true, playing: "Subnautica" }], incoming: [{ id: "a".repeat(16), name: "Cat" }], outgoing: [] };
    if (cmd === "shared_inbox") return [{ id: "c".repeat(24), name: "Ace", size: 1048576, created: 1, expires: Date.now() / 1000 + 86400 * 3, seen: false, sender: "Bob" }];
    return undefined;
  });
  render(<FriendsPage notify={() => {}} />);
  fireEvent.change(await screen.findByRole("textbox", { name: "Your name" }), { target: { value: "Doki_1" } });
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  expect(await screen.findByText("#ABCD2345")).toBeInTheDocument();
  expect(await screen.findByText("Playing Subnautica")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: /Pending/ }));
  fireEvent.click(screen.getByRole("button", { name: "Accept" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("friends_accept", { id: "a".repeat(16) }));
  fireEvent.click(screen.getByRole("tab", { name: /Clips/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("shared_download", { id: "c".repeat(24), name: "Ace", sender: "Bob" }));
});
