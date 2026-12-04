import type { Game } from "./api";

export type SourceFilter = "all" | "steam" | "epic" | "other";

const matches = (g: Game, f: SourceFilter) =>
  f === "all" || (f === "other" ? g.source !== "steam" && g.source !== "epic" : g.source === f);

/** Library grid, tab counts and search. Minecraft is scanned but gets its own page, not a library card. */
export function filterGames(games: Game[], filter: SourceFilter, query: string): Game[] {
  const q = query.trim().toLocaleLowerCase("tr");
  return games.filter(
    (g) => g.source !== "minecraft" && matches(g, filter) && g.name.toLocaleLowerCase("tr").includes(q),
  );
}
