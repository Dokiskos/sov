import { expect, test } from "vitest";
import { titleKey } from "../titleKey";

// the same cases as the Rust tests in crates/aurum-party, so both sides make the same keys
test("the same game from two stores gets one key", () => {
  for (const n of ["The Witcher 3: Wild Hunt", "The Witcher® 3: Wild Hunt", "The Witcher 3: Wild Hunt - Game of the Year Edition", "THE WITCHER 3: WILD HUNT – Complete Edition", "The Witcher 3 Wild Hunt GOTY"])
    expect(titleKey(n)).toBe("witcher 3 wild hunt");
  expect(titleKey("Tom Clancy's Rainbow Six® Siege")).toBe("tom clancys rainbow six siege");
  expect(titleKey("Pokémon™ Legends")).toBe("pokemon legends");
  expect(titleKey("Minecraft for Windows")).toBe("minecraft");
  expect(titleKey("Ori & the Blind Forest")).toBe(titleKey("Ori and the Blind Forest"));
  expect(titleKey("Çay Simülatörü")).toBe("cay simulatoru");
});

test("different games stay different", () => {
  expect(titleKey("Portal")).not.toBe(titleKey("Portal 2"));
  expect(titleKey("The")).toBe("the");
  expect(titleKey("Goty")).toBe("goty");
  expect(titleKey("Edition Wars Deluxe Edition")).toBe("edition wars");
  expect(titleKey("原神")).toBeNull();
  expect(titleKey("™®")).toBeNull();
});
