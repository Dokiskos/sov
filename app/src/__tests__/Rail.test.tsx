import { expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Rail } from "../components/Rail";

test("Rail has no coming-soon items left, and Smoothness opens its own page", () => {
  const onNavigate = vi.fn();
  render(<Rail active="library" half="games" onNavigate={onNavigate} />);
  expect(screen.queryAllByRole("button", { name: /\(coming soon\)$/ })).toHaveLength(0);
  const smooth = screen.getByRole("button", { name: "Smoothness (Frame Generation)" });
  expect(smooth).toBeEnabled();
  fireEvent.click(smooth);
  expect(onNavigate).toHaveBeenCalledWith("smooth");
  expect(screen.getByRole("button", { name: "Library" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Settings" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Library" })).toHaveAttribute("aria-current", "page");
});

test("each half shows its own items; Settings is in both", () => {
  const onNavigate = vi.fn();
  const { rerender } = render(<Rail active="library" half="games" onNavigate={onNavigate} />);
  expect(screen.queryByRole("button", { name: "Profiles" })).toBeNull();
  rerender(<Rail active="minecraft" half="minecraft" onNavigate={onNavigate} />);
  expect(screen.queryByRole("button", { name: "Library" })).toBeNull();
  expect(screen.queryByRole("button", { name: "FPS Profiles (coming soon)" })).toBeNull();
  expect(screen.getByRole("button", { name: "Settings" })).toBeEnabled();
  const profiles = screen.getByRole("button", { name: "Profiles" });
  expect(profiles).toHaveAttribute("aria-current", "page");
  fireEvent.click(profiles);
  expect(onNavigate).toHaveBeenCalledWith("minecraft");
});
