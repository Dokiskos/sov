import { expect, test } from "vitest";
import { noteAt } from "../wrappedMusic";

test("the loop: a chord a bar, eighth-note arpeggio from it, kick on the beat", () => {
  expect(noteAt(0).chord).toEqual([48, 55, 60, 64]);
  expect(noteAt(16).chord).toEqual([43, 55, 59, 62]);
  expect(noteAt(64).chord).toEqual(noteAt(0).chord); // four bars, then again
  expect(noteAt(0).arp).toBe(60);
  expect(noteAt(1).arp).toBeNull();
  expect([0, 4, 8, 12].every((s) => noteAt(s).kick)).toBe(true);
  expect(noteAt(2).hat && !noteAt(2).kick).toBe(true);
});
