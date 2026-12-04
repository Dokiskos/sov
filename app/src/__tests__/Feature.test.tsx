import { expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Feature } from "../components/Feature";
import type { Game } from "../api";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));

const game: Game = {
  id: "steam:1030300",
  name: "Hollow Knight: Silksong",
  source: "steam",
  install_dir: "C:/SteamLibrary/steamapps/common/Hollow Knight Silksong",
  launch: { kind: "uri", uri: "steam://rungameid/1030300" },
  art: { hero: "C:/art/hero.jpg", logo: null, card: null, accent: "#cf0807" },
};

test("Feature shows OYNA and Klasörü aç", () => {
  const onPlay = vi.fn(async () => {});
  const onOpenFolder = vi.fn();
  render(<Feature game={game} onPlay={onPlay} onOpenFolder={onOpenFolder} onChangeArt={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "OYNA" }));
  expect(onPlay).toHaveBeenCalledWith(game);
  fireEvent.click(screen.getByRole("button", { name: "Klasörü aç" }));
  expect(onOpenFolder).toHaveBeenCalledWith(game);
  expect(screen.getByText("Steam")).toBeInTheDocument();
});

test("Feature paints OYNA in the game's accent with readable text", () => {
  render(<Feature game={game} onPlay={async () => {}} onOpenFolder={() => {}} onChangeArt={() => {}} />);
  const play = screen.getByRole("button", { name: "OYNA" });
  expect(play.closest(".feature")).toHaveStyle({ "--accent": "#cf0807", "--accent-ink": "#fff" });
});

test("Feature menu offers the art overrides", () => {
  const onChangeArt = vi.fn();
  render(<Feature game={game} onPlay={async () => {}} onOpenFolder={() => {}} onChangeArt={onChangeArt} />);
  fireEvent.click(screen.getByRole("button", { name: "Diğer seçenekler" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Logoyu değiştir" }));
  expect(onChangeArt).toHaveBeenCalledWith(game, "logo");
});

test("Feature menu takes focus, cycles with arrows and gives focus back on Escape", () => {
  render(<Feature game={game} onPlay={async () => {}} onOpenFolder={() => {}} onChangeArt={() => {}} />);
  const more = screen.getByRole("button", { name: "Diğer seçenekler" });
  fireEvent.click(more);
  const [hero, logo] = screen.getAllByRole("menuitem");
  expect(hero).toHaveFocus();
  fireEvent.keyDown(hero, { key: "ArrowDown" });
  expect(logo).toHaveFocus();
  fireEvent.keyDown(logo, { key: "ArrowDown" });
  expect(hero).toHaveFocus();
  fireEvent.keyDown(hero, { key: "ArrowUp" });
  expect(logo).toHaveFocus();
  fireEvent.keyDown(logo, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(more).toHaveFocus();
});

test("play button shows Oyun açık while running", () => {
  render(<Feature game={game} running onPlay={async () => {}} onOpenFolder={() => {}} onChangeArt={() => {}} />);
  expect(screen.getByRole("button", { name: "Oyun açık" })).toBeDisabled();
});
