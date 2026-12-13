import { expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { EmojiPicker } from "../components/EmojiPicker";

test("search finds an emoji by name, and it becomes a recent one", async () => {
  localStorage.clear();
  const onPick = vi.fn();
  const { unmount } = render(<EmojiPicker onPick={onPick} onClose={() => {}} />);
  expect(await screen.findByText("Emojis you use show up here")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "Search emoji" }), { target: { value: "fire" } });
  fireEvent.click(await screen.findByRole("button", { name: "fire" }));
  expect(onPick).toHaveBeenCalledWith("🔥");
  unmount();
  render(<EmojiPicker onPick={onPick} onClose={() => {}} />);
  expect(await screen.findByRole("button", { name: "🔥" })).toBeInTheDocument();
  // every group of Unicode's list is there
  expect(screen.getAllByRole("tab").length).toBe(10);
});
