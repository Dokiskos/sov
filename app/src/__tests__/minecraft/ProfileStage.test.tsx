import { expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ProfileStage } from "../../components/minecraft/ProfileStage";
import { profile } from "./fixtures";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));

const noop = () => {};
const handlers = { onPlay: noop, onMods: noop, onSettings: noop, onOpenFolder: noop, onUndo: noop, onDelete: noop };

test("play_disabled_while_installing", () => {
  render(<ProfileStage profile={profile({ installing: true, launcher_version_id: null })} running={false} {...handlers} />);
  expect(screen.getByRole("button", { name: /Kuruluyor/ })).toBeDisabled();
});

test("play is disabled while the game is open, modpack tag shown", () => {
  render(<ProfileStage profile={profile({ from_modpack: "Create" })} running {...handlers} />);
  expect(screen.getByRole("button", { name: "Oyun açık" })).toBeDisabled();
  expect(screen.getByText("MODPACK")).toBeInTheDocument();
});

test("ready profile plays", () => {
  const onPlay = vi.fn();
  render(<ProfileStage profile={profile()} running={false} {...handlers} onPlay={onPlay} />);
  screen.getByRole("button", { name: "OYNA" }).click();
  expect(onPlay).toHaveBeenCalled();
});
