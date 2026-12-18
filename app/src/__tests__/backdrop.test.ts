import { afterEach, expect, test } from "vitest";
import { applyBackdrop, storedBackdrop, toBackdrop } from "../backdrop";

afterEach(() => {
  applyBackdrop("off");
  localStorage.clear();
});

test("off by default; unknown values mean off", () => {
  expect(storedBackdrop()).toBe("off");
  expect(toBackdrop("nope")).toBe("off");
  expect(document.documentElement.dataset.backdrop).toBeUndefined();
});

test("a choice applies to <html> and is remembered; off removes it", () => {
  expect(applyBackdrop("orbs")).toBe("orbs");
  expect(document.documentElement.dataset.backdrop).toBe("orbs");
  expect(storedBackdrop()).toBe("orbs");
  applyBackdrop("off");
  expect(document.documentElement.dataset.backdrop).toBeUndefined();
  expect(storedBackdrop()).toBe("off");
});
