import { expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ClipViewer } from "../components/ClipViewer";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => p, invoke: vi.fn() }));

test("the viewer closes on Escape and steps through clips", () => {
  const onClose = vi.fn();
  const onNav = vi.fn();
  const clip = { path: "C:/a.mp4", name: "A clip", size: 1, modified: 1 };
  render(<ClipViewer clip={clip} index={1} count={3} meta="" onNav={onNav} onClose={onClose} onFolder={() => {}} onDelete={() => {}} onShare={() => {}} />);
  expect(screen.getByRole("dialog", { name: "A clip" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Next clip" }));
  expect(onNav).toHaveBeenCalledWith(1);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(onClose).toHaveBeenCalled();
});
