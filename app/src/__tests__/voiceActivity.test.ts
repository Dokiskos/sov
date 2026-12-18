import { expect, test } from "vitest";
import { rmsLevel, VoiceActivity } from "../voiceActivity";

test("talking starts at once and ends only after a quiet stretch", () => {
  const v = new VoiceActivity(0.04, 0.02, 450);
  expect(v.update(0.01, 0)).toBe(false);
  expect(v.update(0.1, 100)).toBe(true);
  // a short pause between words keeps it on
  expect(v.update(0.005, 200)).toBe(true);
  expect(v.update(0.005, 500)).toBe(true);
  expect(v.update(0.08, 600)).toBe(true);
  // between the two thresholds: still talking, and the quiet clock restarts
  expect(v.update(0.03, 700)).toBe(true);
  expect(v.update(0.005, 800)).toBe(true);
  expect(v.update(0.005, 1249)).toBe(true);
  expect(v.update(0.005, 1250)).toBe(false);
  // a level between the thresholds does not start it
  expect(v.update(0.03, 1300)).toBe(false);
});

test("the level of silence is 0 and of a full-scale square wave is 1", () => {
  expect(rmsLevel(new Uint8Array(64).fill(128))).toBe(0);
  expect(rmsLevel(new Uint8Array(0))).toBe(0);
  const sq = new Uint8Array(64).map((_, i) => (i % 2 ? 0 : 256 - 1));
  expect(rmsLevel(sq)).toBeGreaterThan(0.99);
});
