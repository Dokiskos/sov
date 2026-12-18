import { beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { size, WorldsPanel } from "../../components/minecraft/WorldsPanel";
import { profile } from "./fixtures";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn() }));

const worlds = [{ folder: "Home", last_played: 1796500000, size: 5 * 1024 * 1024, backups: [{ file: "Home-1796400000.zip", time: 1796400000, size: 1024 }] }];

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "mc_worlds" ? worlds : undefined));
});

test("back_up_a_world", async () => {
  render(<WorldsPanel profile={profile()} running={false} notify={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Back up" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("mc_world_backup", { id: profile().id, folder: "Home" }));
});

test("restore_asks_first", async () => {
  vi.mocked(ask).mockResolvedValue(false);
  render(<WorldsPanel profile={profile()} running={false} notify={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Restore" }));
  await waitFor(() => expect(ask).toHaveBeenCalled());
  expect(invoke).not.toHaveBeenCalledWith("mc_world_restore", expect.anything());
});

test("no_restore_while_the_game_runs", async () => {
  render(<WorldsPanel profile={profile()} running={true} notify={() => {}} />);
  expect(await screen.findByRole("button", { name: "Restore" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Back up" })).toBeDisabled();
});

test("shows the world icon, or a fallback without one", async () => {
  const icon = "data:image/png;base64,iVBORw0KGgo=";
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "mc_worlds" ? [{ ...worlds[0], icon }, { ...worlds[0], folder: "Bare", icon: null, backups: [] }] : undefined,
  );
  const { container } = render(<WorldsPanel profile={profile()} running={false} notify={() => {}} />);
  await screen.findByText("Bare");
  expect(container.querySelectorAll("img.mc-world-icon")).toHaveLength(1);
  expect(container.querySelector("img.mc-world-icon")).toHaveAttribute("src", icon);
  expect(container.querySelectorAll(".mc-world-icon-fallback")).toHaveLength(1);
});

test("auto backup is opt-in per profile and saved", async () => {
  localStorage.removeItem(`mc-auto-backup:${profile().id}`);
  render(<WorldsPanel profile={profile()} running={false} notify={() => {}} />);
  const box = await screen.findByRole("checkbox", { name: /Back up changed worlds before launching/ });
  expect(box).not.toBeChecked();
  expect(box).toHaveAccessibleDescription(/Your own backups are never deleted/);
  fireEvent.click(box);
  expect(localStorage.getItem(`mc-auto-backup:${profile().id}`)).toBe("1");
  fireEvent.click(box);
  expect(localStorage.getItem(`mc-auto-backup:${profile().id}`)).toBeNull();
});

test("an automatic backup is tagged and restores from the auto folder", async () => {
  vi.mocked(ask).mockResolvedValue(true);
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "mc_worlds" ? [{ ...worlds[0], backups: [{ file: "Home-1796400000.zip", time: 1796400000, size: 1024, auto: true }] }] : undefined,
  );
  render(<WorldsPanel profile={profile()} running={false} notify={() => {}} />);
  expect(await screen.findByText("Auto")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Restore" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("mc_world_restore", { id: profile().id, folder: "Home", file: "Home-1796400000.zip", auto: true }),
  );
});

test("sizes", () => {
  expect(size(5 * 1024 * 1024)).toBe("5.0 MB");
  expect(size(3 * 1024 ** 3)).toBe("3.0 GB");
});
