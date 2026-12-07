import { expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { profileArt, ProfileStage } from "../../components/minecraft/ProfileStage";
import { profile } from "./fixtures";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));

const noop = () => {};
const handlers = { onPlay: noop, onMods: noop, onSettings: noop, onServer: noop, onWorlds: noop, onOpenFolder: noop, onUndo: noop, onDelete: noop };

test("play_disabled_while_installing", () => {
  render(<ProfileStage profile={profile({ installing: true, launcher_version_id: null })} running={false} {...handlers} />);
  expect(screen.getByRole("button", { name: /Installing/ })).toBeDisabled();
});

test("play is disabled while the game is open, modpack tag shown", () => {
  render(<ProfileStage profile={profile({ from_modpack: "Create" })} running {...handlers} />);
  expect(screen.getByRole("button", { name: "Game running" })).toBeDisabled();
  expect(screen.getByText("MODPACK")).toBeInTheDocument();
});

test("undo is disabled while the game is open", () => {
  render(<ProfileStage profile={profile()} running {...handlers} />);
  fireEvent.click(screen.getByRole("button", { name: "More options" }));
  expect(screen.getByRole("menuitem", { name: "Undo last change" })).toBeDisabled();
});

test("ready profile plays", () => {
  const onPlay = vi.fn();
  render(<ProfileStage profile={profile()} running={false} {...handlers} onPlay={onPlay} />);
  screen.getByRole("button", { name: "PLAY" }).click();
  expect(onPlay).toHaveBeenCalled();
});

test("own_art_is_stable_per_profile_and_the_users_picture_wins", () => {
  const a = profile({ id: "pmxa1", kind: "custom", art: null });
  expect(profileArt(a)).toMatch(/scene-/);
  expect(profileArt(a)).toBe(profileArt({ ...a }));
  expect(profileArt(profile({ kind: "doki_client", art: null }))).toMatch(/sovereign/);
  expect(profileArt(profile({ kind: "custom", art: "C:/me.png", art_src: "C:/me.png" }))).toContain("me.png");
});
