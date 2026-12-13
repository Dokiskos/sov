import { expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { TerrariaPanel } from "../../components/minecraft/TerrariaPanel";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const view = (over = {}) => ({
  installed: true, running: false, address: null, address_error: null, log: [], worlds: [], playit: true, dpi_tool: null,
  settings: { world: "World", size: 2, difficulty: 0, password: "", max_players: 8 }, ...over,
});

test("offers the download first", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "tr_status" ? view({ installed: false }) : undefined));
  render(<TerrariaPanel notify={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Download the Terraria server" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("tr_install"));
});

test("starts with the world set up in the panel", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "tr_status" ? view() : undefined));
  render(<TerrariaPanel notify={() => {}} />);
  fireEvent.change(await screen.findByRole("combobox", { name: "World name" }), { target: { value: "Doki" } });
  fireEvent.click(screen.getByRole("button", { name: "Start server" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("tr_start", { settings: { world: "Doki", size: 2, difficulty: 0, password: "", max_players: 8 } }));
});
