import { beforeEach, expect, test } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { HudPanel } from "../../components/minecraft/HudPanel";
import { DEFAULT_HUD, hudFor, loadHud, saveHud } from "../../components/minecraft/hud";
import { profile } from "./fixtures";

beforeEach(() => localStorage.clear());

const ok = profile({ mc_version: "26.2.1" });

test("disabled by default and nothing is sent", () => {
  expect(loadHud("p1").enabled).toBe(false);
  expect(hudFor(ok, "Steve")).toBeUndefined();
});

test("sent only when enabled, offline, Fabric and 26.2/26.3", () => {
  saveHud("p1", { ...DEFAULT_HUD, enabled: true, corner: "br", ping: true });
  expect(hudFor(ok, "Steve")).toEqual({ fps: true, coords: true, direction: true, clock: false, ping: true, corner: "br", background: true });
  expect(hudFor(ok, null)).toBeUndefined();
  expect(hudFor(profile({ mc_version: "26.4" }), "Steve")).toBeUndefined();
  expect(hudFor(profile({ mc_version: "26.2", loader: "forge" }), "Steve")).toBeUndefined();
});

test("invalid stored data falls back to defaults, per profile id", () => {
  localStorage.setItem("sov-mc-hud", JSON.stringify({ p1: { enabled: "yes", corner: "middle", fps: 1 } }));
  expect(loadHud("p1")).toEqual(DEFAULT_HUD);
  localStorage.setItem("sov-mc-hud", "not json");
  expect(loadHud("p1")).toEqual(DEFAULT_HUD);
  saveHud("a", { ...DEFAULT_HUD, enabled: true });
  expect(loadHud("b").enabled).toBe(false);
});

test("panel toggles items live, saves, and resets", () => {
  render(<HudPanel profile={ok} player="Steve" />);
  expect(screen.getByText("FPS 144")).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: "FPS" }));
  expect(screen.queryByText("FPS 144")).toBeNull();
  fireEvent.click(screen.getByRole("switch", { name: "Enable HUD" }));
  fireEvent.click(screen.getByRole("radio", { name: "Bottom right" }));
  expect(loadHud("p1")).toMatchObject({ enabled: true, fps: false, corner: "br" });
  fireEvent.click(screen.getByRole("button", { name: "Reset to default" }));
  expect(loadHud("p1")).toEqual(DEFAULT_HUD);
});

test("incompatible profile explains and locks the switch", () => {
  render(<HudPanel profile={profile({ mc_version: "1.21.1" })} player="Steve" />);
  expect(screen.getByRole("status").textContent).toMatch(/Fabric/);
  expect((screen.getByRole("switch", { name: "Enable HUD" }) as HTMLInputElement).disabled).toBe(true);
});
