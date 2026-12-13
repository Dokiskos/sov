import { expect, test } from "vitest";
import { unsafe } from "../avatar";

const p = (porn: number, hentai: number, sexy: number, neutral = 0) => [
  { className: "Porn", probability: porn },
  { className: "Hentai", probability: hentai },
  { className: "Sexy", probability: sexy },
  { className: "Neutral", probability: neutral },
];

test("revealing pictures are refused, normal ones pass", () => {
  expect(unsafe(p(0.8, 0, 0.1))).toBe(true);
  expect(unsafe(p(0.2, 0.2, 0))).toBe(true); // together they count
  expect(unsafe(p(0, 0, 0.7))).toBe(true);
  expect(unsafe(p(0.02, 0.01, 0.2, 0.77))).toBe(false);
  expect(unsafe([])).toBe(false);
});
