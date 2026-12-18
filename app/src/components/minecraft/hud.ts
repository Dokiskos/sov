import type { McProfileView } from "../../api";

export type HudCorner = "tl" | "tr" | "bl" | "br";
export interface Hud { fps: boolean; coords: boolean; direction: boolean; clock: boolean; ping: boolean; corner: HudCorner; background: boolean }
/** What is saved per profile: the launch payload plus the master switch. */
export interface HudSetting extends Hud { enabled: boolean }

const KEY = "sov-mc-hud";
export const CORNERS: HudCorner[] = ["tl", "tr", "bl", "br"];
export const HUD_ITEMS = ["fps", "coords", "direction", "clock", "ping"] as const;
/** Same rule as the skin wardrobe: our Fabric component only exists for these versions (one optional patch number). */
const SUPPORTED = /^26\.[23](\.\d+)?$/;

export const DEFAULT_HUD: HudSetting = { enabled: false, fps: true, coords: true, direction: true, clock: false, ping: false, corner: "tl", background: true };

export const hudCompatible = (p: Pick<McProfileView, "loader" | "mc_version">, player: string | null | undefined) =>
  !!player && p.loader === "fabric" && SUPPORTED.test(p.mc_version);

function sanitize(v: unknown): HudSetting {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const bool = (k: keyof HudSetting) => (typeof o[k] === "boolean" ? (o[k] as boolean) : (DEFAULT_HUD[k] as boolean));
  return {
    enabled: bool("enabled"), fps: bool("fps"), coords: bool("coords"), direction: bool("direction"),
    clock: bool("clock"), ping: bool("ping"), background: bool("background"),
    corner: CORNERS.includes(o.corner as HudCorner) ? (o.corner as HudCorner) : DEFAULT_HUD.corner,
  };
}

function all(): Record<string, unknown> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

export const loadHud = (id: string): HudSetting => sanitize(all()[id]);

export function saveHud(id: string, s: HudSetting) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...all(), [id]: sanitize(s) }));
  } catch { /* storage full or blocked: the setting just won't persist */ }
}

/** The payload for mc_launch: only when enabled and the profile can actually show it; otherwise undefined (the call stays as before). */
export function hudFor(p: McProfileView, player: string | null | undefined): Hud | undefined {
  if (!hudCompatible(p, player)) return undefined;
  const { enabled, ...hud } = loadHud(p.id);
  return enabled ? hud : undefined;
}
