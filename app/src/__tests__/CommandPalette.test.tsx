import { expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CommandPalette, fold } from "../components/CommandPalette";
import type { Game } from "../api";

const game = (id: string, name: string, source: Game["source"] = "steam"): Game => ({
  id,
  name,
  source,
  install_dir: "",
  launch: { kind: "uri", uri: "x" },
  art: { hero: null, logo: null, card: null, accent: null },
});
const games = [game("1", "Işık Savaşı"), game("2", "Portal"), game("3", "Minecraft Java", "minecraft")];

function setup(runningId: string | null = null) {
  const p = { onClose: vi.fn(), onPage: vi.fn(), onPlay: vi.fn() };
  render(<CommandPalette games={games} runningId={runningId} {...p} />);
  return { ...p, box: screen.getByRole("combobox") };
}

test("fold ignores case, accents and the dotless i", () => {
  expect(fold("IŞIK")).toBe(fold("isik"));
  expect(fold("Işık")).toBe("isik");
});

test("filters games and pages; Turkish letters match plain ones", () => {
  const { box } = setup();
  fireEvent.change(box, { target: { value: "isik" } });
  expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Işık SavaşıPlay"]);
  fireEvent.change(box, { target: { value: "sett" } });
  expect(screen.getByRole("option", { name: /Settings/ })).toBeInTheDocument();
  fireEvent.change(box, { target: { value: "zzz" } });
  expect(screen.getByText("No matches")).toBeInTheDocument();
});

test("arrows move, Enter plays the game, Esc closes", () => {
  const { box, onPlay, onClose } = setup();
  fireEvent.change(box, { target: { value: "o" } }); // Portal, then pages
  expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
  fireEvent.keyDown(box, { key: "ArrowDown" });
  fireEvent.keyDown(box, { key: "ArrowUp" });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onPlay).toHaveBeenCalledWith(games[1]);
  expect(onClose).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(box, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(2);
});

test("a page entry goes there; Minecraft opens its page without launching, and is not a game entry", () => {
  const { box, onPage, onPlay } = setup();
  fireEvent.change(box, { target: { value: "minecraft" } });
  expect(screen.getAllByRole("option")).toHaveLength(1);
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onPage).toHaveBeenCalledWith("minecraft");
  expect(onPlay).not.toHaveBeenCalled();
});

test("while a game runs nothing can be started", () => {
  const { box, onPlay, onClose } = setup("2");
  fireEvent.change(box, { target: { value: "portal" } });
  expect(screen.getByRole("option", { name: /Portal/ })).toHaveAttribute("aria-disabled", "true");
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onPlay).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

test("focus goes to the box, and back to the opener on unmount", () => {
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  const { unmount } = render(<CommandPalette games={games} runningId={null} onClose={vi.fn()} onPage={vi.fn()} onPlay={vi.fn()} />);
  expect(screen.getByRole("combobox")).toHaveFocus();
  unmount();
  expect(opener).toHaveFocus();
  opener.remove();
});
