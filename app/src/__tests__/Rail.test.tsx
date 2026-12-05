import { expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Rail } from "../components/Rail";

test("Rail shows coming-soon items disabled", () => {
  render(<Rail active="library" onNavigate={() => {}} />);
  const soon = ["FPS Profiles", "Smoothness (Frame Generation)", "Friends"].map((n) =>
    screen.getByRole("button", { name: `${n} (coming soon)` }),
  );
  for (const b of soon) {
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute("aria-disabled", "true");
    expect(b).toHaveAttribute("title", b.getAttribute("aria-label"));
  }
  expect(screen.getAllByRole("button", { name: /\(coming soon\)$/ })).toHaveLength(3);
  expect(screen.getByRole("button", { name: "Library" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Settings" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Library" })).toHaveAttribute("aria-current", "page");
});

test("Rail opens the Minecraft page", () => {
  const onNavigate = vi.fn();
  render(<Rail active="library" onNavigate={onNavigate} />);
  const mc = screen.getByRole("button", { name: "Minecraft" });
  expect(mc).toBeEnabled();
  fireEvent.click(mc);
  expect(onNavigate).toHaveBeenCalledWith("minecraft");
});
