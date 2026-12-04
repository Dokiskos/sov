import { expect, test } from "vitest";
import { render, screen } from "@testing-library/react";
import { Rail } from "../components/Rail";

test("Rail shows coming-soon items disabled", () => {
  render(<Rail active="library" onNavigate={() => {}} />);
  const soon = ["FPS Profilleri", "Akıcılık (Kare Üretme)", "Minecraft", "Arkadaşlar"].map((n) =>
    screen.getByRole("button", { name: `${n} (yakında)` }),
  );
  for (const b of soon) {
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute("aria-disabled", "true");
    expect(b).toHaveAttribute("title", b.getAttribute("aria-label"));
  }
  expect(screen.getAllByRole("button", { name: /\(yakında\)$/ })).toHaveLength(4);
  expect(screen.getByRole("button", { name: "Kütüphane" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Ayarlar" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Kütüphane" })).toHaveAttribute("aria-current", "page");
});
