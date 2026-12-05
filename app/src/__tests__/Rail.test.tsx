import { expect, test, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Rail } from "../components/Rail";

test("Rail shows coming-soon items disabled", () => {
  render(<Rail active="library" onNavigate={() => {}} />);
  const soon = ["FPS Profilleri", "Akıcılık (Kare Üretme)", "Arkadaşlar"].map((n) =>
    screen.getByRole("button", { name: `${n} (yakında)` }),
  );
  for (const b of soon) {
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute("aria-disabled", "true");
    expect(b).toHaveAttribute("title", b.getAttribute("aria-label"));
  }
  expect(screen.getAllByRole("button", { name: /\(yakında\)$/ })).toHaveLength(3);
  expect(screen.getByRole("button", { name: "Kütüphane" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Ayarlar" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Kütüphane" })).toHaveAttribute("aria-current", "page");
});

test("Rail opens the Minecraft page", () => {
  const onNavigate = vi.fn();
  render(<Rail active="library" onNavigate={onNavigate} />);
  const mc = screen.getByRole("button", { name: "Minecraft" });
  expect(mc).toBeEnabled();
  fireEvent.click(mc);
  expect(onNavigate).toHaveBeenCalledWith("minecraft");
});
