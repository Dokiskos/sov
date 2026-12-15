import { expect, test } from "vitest";
import { DEFAULT_HOTKEYS, fKeyPreset, isGlobalKey } from "../hotkeys";

test("the F key preset uses F2-F6 and skips keys the clips use", () => {
  expect(fKeyPreset(["F8"])).toEqual({ social: "F2", show: "F3", toggle: "F4", previous: "F5", next: "F6" });
  expect(fKeyPreset(["f3", "F5"])).toEqual({ social: "F2", show: "F4", toggle: "F6", previous: "F7", next: "F9" });
});

test("the F key preset is null when clip keys leave fewer than five F keys", () => {
  expect(fKeyPreset(["F2", "F3", "F4", "F5", "F6", "F7"])).toBeNull();
  expect(fKeyPreset(["F2", "F3", "F4", "F5", "F6"])).not.toBeNull();
});

test("the defaults keep the Ctrl+Alt keys", () => {
  expect(Object.values(DEFAULT_HOTKEYS).every((k) => k.startsWith("Ctrl+Alt+"))).toBe(true);
});

test("a global hotkey is a combo or an F key, never a bare letter", () => {
  expect(["S", "Space", "ArrowLeft"].some(isGlobalKey)).toBe(false);
  expect(["F2", "F12", "Ctrl+Alt+S", "Shift+F5"].every(isGlobalKey)).toBe(true);
});
