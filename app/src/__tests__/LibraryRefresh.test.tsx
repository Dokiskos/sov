import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LibraryGrid } from "../components/LibraryGrid";
import { Feature } from "../components/Feature";
import { PlayerMenu } from "../components/Profile";
import { t } from "../i18n";
import type { Game, LibraryMeta } from "../api";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => `asset://${p}`, invoke: vi.fn() }));

// jsdom has no modal dialogs: Panel calls showModal on mount and close on unmount
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});
beforeEach(() => localStorage.clear());

const art = { hero: "C:/art/hero.jpg", logo: null, card: null, accent: "#cf0807" };
const steam: Game = { id: "steam:1", name: "Hollow Knight", source: "steam", install_dir: "C:/Games/HK", launch: { kind: "uri", uri: "steam://rungameid/1" }, art };
const other: Game = { ...steam, id: "steam:2", name: "Celeste" };
const mc: Game = { ...steam, id: "minecraft:1", name: "Vanilla", source: "minecraft", launch: { kind: "exe", path: "C:/mc.exe", args: [] } };

const libProps = {
  games: [steam, other], shown: [steam, other], filter: "all" as const, onFilter: () => {}, scanning: false,
  selectedId: undefined as string | undefined, onSelect: () => {}, onAddGame: () => {}, sort: "name" as const, onSort: () => {}, favorites: [],
};

test("the list view choice survives a remount", () => {
  const { unmount } = render(<LibraryGrid {...libProps} />);
  fireEvent.click(screen.getByRole("radio", { name: t("List view") }));
  unmount();
  const { container } = render(<LibraryGrid {...libProps} />);
  expect(container.querySelector(".shelf")).toHaveClass("is-list");
  expect(screen.getByRole("radio", { name: t("List view") })).toHaveAttribute("aria-checked", "true");
});

test("a card selects its game and the selected one is pressed", () => {
  const onSelect = vi.fn();
  render(<LibraryGrid {...libProps} selectedId={other.id} onSelect={onSelect} />);
  fireEvent.click(screen.getByRole("button", { name: steam.name }));
  expect(onSelect).toHaveBeenCalledWith(steam);
  expect(screen.getByRole("button", { name: other.name })).toHaveAttribute("aria-pressed", "true");
});

test("favoriting and opening details never change the art", () => {
  const onFavorite = vi.fn();
  const onChangeArt = vi.fn();
  const onResetArt = vi.fn();
  render(
    <Feature game={steam} onPlay={async () => {}} onOpenFolder={() => {}} onChangeArt={onChangeArt} onResetArt={onResetArt}
      onHide={() => {}} onFavorite={onFavorite} />,
  );
  fireEvent.click(screen.getByRole("button", { name: t("Add to favorites") }));
  fireEvent.click(screen.getByRole("button", { name: t("Game details") }));
  expect(onFavorite).toHaveBeenCalledWith(steam, true);
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(onChangeArt).not.toHaveBeenCalled();
  expect(onResetArt).not.toHaveBeenCalled();
});

test("Esc closes details without acting, and the folder action gets the same game", () => {
  const onOpenFolder = vi.fn();
  const onPlay = vi.fn(async () => {});
  render(<Feature game={steam} onPlay={onPlay} onOpenFolder={onOpenFolder} onChangeArt={() => {}} onHide={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: t("Game details") }));
  const dialog = screen.getByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: t("Open folder") }));
  expect(onOpenFolder).toHaveBeenCalledTimes(1);
  expect(onOpenFolder.mock.calls[0][0]).toBe(steam);
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(onOpenFolder).toHaveBeenCalledTimes(1);
  expect(onPlay).not.toHaveBeenCalled();
});

test("PlayerMenu counts only library games and opens settings", () => {
  const onNavigate = vi.fn();
  const meta: LibraryMeta = {
    play: { [steam.id]: { seconds: 3600, last: 0 }, [mc.id]: { seconds: 7200, last: 0 } },
    favorites: [mc.id], custom_hero: [], custom_logo: [],
  };
  render(<PlayerMenu profile={{ name: "Doki", avatar: null, source: "windows" }} games={[steam, mc]} meta={meta} onNavigate={onNavigate} />);
  fireEvent.click(screen.getByRole("button", { name: t("Profile") }));
  const dialog = screen.getByRole("dialog");
  const stat = (label: string) => within(dialog).getByText(t(label)).parentElement!.querySelector("dd");
  expect(stat("Games")).toHaveTextContent(/^1$/);
  expect(stat("Favorites")).toHaveTextContent(/^0$/);
  expect(stat("Play time")).toHaveTextContent(/^1 h$/);
  fireEvent.click(within(dialog).getByRole("button", { name: t("Settings") }));
  expect(onNavigate).toHaveBeenCalledWith("settings");
});
