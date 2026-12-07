import { expect, test, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { ServerPanel } from "../../components/minecraft/ServerPanel";
import { profile } from "./fixtures";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));

const settings = { level: "world", difficulty: "normal", gamemode: "survival", pvp: true };
const off = { running: false, starting: false, address: null, log: [], eula: false, busy: false, settings, playit: true };

beforeEach(() => vi.mocked(invoke).mockReset());

test("start_needs_the_eula_ticked_and_sends_it", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "mc_server_status" ? off : cmd === "mc_worlds" ? [{ folder: "Home", last_played: 1, size: 1, backups: [] }] : undefined,
  );
  render(<ServerPanel profile={profile({ loader: "fabric" })} notify={() => {}} />);
  fireEvent.change(await screen.findByRole("combobox", { name: "World" }), { target: { value: "Home" } });
  const start = await screen.findByRole("button", { name: "Start server" });
  expect(start).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(start);
  expect(invoke).toHaveBeenCalledWith("mc_server_start", { id: profile().id, accept: true, settings: { ...settings, level: "Home" }, world: "Home" });
});

test("running_server_shows_the_address", async () => {
  const on = { ...off, running: true, eula: true, address: "bright-fox.gl.joinmc.link", log: ["Done (3.1s)!"] };
  vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "mc_server_status" ? on : cmd === "mc_worlds" ? [] : undefined));
  render(<ServerPanel profile={profile({ loader: "fabric" })} notify={() => {}} />);
  expect(await screen.findByText("bright-fox.gl.joinmc.link")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Stop server" })).toBeInTheDocument();
});

test("forge_profiles_have_no_server", () => {
  render(<ServerPanel profile={profile({ loader: "forge" })} notify={() => {}} />);
  expect(screen.queryByRole("button", { name: "Start server" })).toBeNull();
});

test("link_playit_before_the_first_start", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "mc_server_status" ? { ...off, playit: false } : cmd === "mc_worlds" ? [] : undefined));
  render(<ServerPanel profile={profile({ loader: "fabric" })} notify={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Link playit.gg" }));
  expect(invoke).toHaveBeenCalledWith("playit_link");
  expect(screen.queryByRole("button", { name: "Start server" })).toBeNull();
});
