import { expect, test } from "vitest";
import { wrapData } from "../components/Wrapped";
import type { ClipFile, Game, McProfileView } from "../api";

const g = (id: string, name: string) => ({ id, name, source: "steam", install_dir: "", launch: { kind: "uri", uri: "" }, art: { hero: null, logo: null, card: null, accent: null } }) as Game;

test("the year's numbers: top games by time, Minecraft on its own, clips of this year", () => {
  const games = [g("a", "Apex"), g("b", "Brawl"), g("c", "Chess"), g("d", "Never played")];
  const play = { a: { seconds: 3600, last: 1 }, b: { seconds: 7200, last: 1 }, c: { seconds: 60, last: 1 } };
  const prof = [{ name: "SOV 26.3", play_seconds: 1800, sessions: 3 }, { name: "Modded", play_seconds: 600, sessions: 1 }] as McProfileView[];
  const t2026 = Date.UTC(2026, 5, 1) / 1000;
  const clips = [{ modified: t2026 }, { modified: t2026 }, { modified: Date.UTC(2025, 5, 1) / 1000 }] as ClipFile[];
  const d = wrapData(games, play, prof, clips, 2026);
  expect(d.top.map((x) => x.name)).toEqual(["Brawl", "Apex", "Chess"]);
  expect(d.games).toBe(3);
  expect(d.total).toBe(3600 + 7200 + 60 + 2400);
  expect(d.mc).toEqual({ seconds: 2400, sessions: 4, top: "SOV 26.3" });
  expect(d.clips).toBe(2);
});
