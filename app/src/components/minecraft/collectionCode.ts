import type { Loader, McProfileView, ModEntry } from "../../api";

/** A named, local set of Modrinth mods pinned to exact versions for one Minecraft version + loader. */
export interface CollectionMod { project_id: string; version_id: string; title?: string }
export interface Collection { id: string; name: string; mc: string; loader: Exclude<Loader, "vanilla">; mods: CollectionMod[] }

const KEY = "sov-mc-collections";
export const MAX_COLLECTIONS = 30;
export const MAX_MODS = 200;
export const MAX_NAME = 48;
export const MAX_CODE = 12000;
const PREFIX = "SOV1.";
const LOADERS = ["fabric", "forge", "neo_forge", "quilt"];
const MODRINTH_ID = /^[A-Za-z0-9]{8}$/;
const MC = /^[0-9A-Za-z._-]{1,32}$/;

/** Control characters out, whitespace collapsed, length capped. */
export const cleanName = (s: unknown) =>
  (typeof s === "string" ? s : "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME);

/** The mods a collection can hold: enabled, not bundled by SOV, with real Modrinth ids. */
export const savable = (mods: ModEntry[]) =>
  mods.filter((m) => m.enabled && !m.bundled && MODRINTH_ID.test(m.project_id) && MODRINTH_ID.test(m.version_id));

export function loadCollections(): Collection[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw.map((c) => validate({ ...c, n: c?.name, id: c?.id })).filter((c): c is Collection => !!c).slice(0, MAX_COLLECTIONS) : [];
  } catch {
    return [];
  }
}

/** Returns false when the storage is full or blocked, so the caller can say nothing was saved. */
export function saveCollections(list: Collection[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_COLLECTIONS)));
    return true;
  } catch {
    return false;
  }
}

/** Shape check for stored collections and decoded codes alike: nothing outside these fields survives. */
function validate(o: unknown): Collection | null {
  const v = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
  const name = cleanName(v.n ?? v.name);
  const mc = v.mc;
  const loader = v.loader ?? v.l;
  const mods = v.mods ?? v.m;
  if (!name || typeof mc !== "string" || !MC.test(mc) || typeof loader !== "string" || !LOADERS.includes(loader)) return null;
  if (!Array.isArray(mods) || !mods.length || mods.length > MAX_MODS) return null;
  const seen = new Set<string>();
  const out: CollectionMod[] = [];
  for (const m of mods) {
    const [p, ver, title] = Array.isArray(m) ? m : [(m as CollectionMod)?.project_id, (m as CollectionMod)?.version_id, (m as CollectionMod)?.title];
    if (typeof p !== "string" || typeof ver !== "string" || !MODRINTH_ID.test(p) || !MODRINTH_ID.test(ver) || seen.has(p)) return null;
    seen.add(p);
    out.push(typeof title === "string" && title && !Array.isArray(m) ? { project_id: p, version_id: ver, title: cleanName(title) } : { project_id: p, version_id: ver });
  }
  return { id: typeof v.id === "string" && v.id.length <= 40 ? v.id : "", name, mc, loader: loader as Collection["loader"], mods: out };
}

export function fromProfile(p: McProfileView, mods: ModEntry[], name: string, id: string): Collection | null {
  if (p.loader === "vanilla") return null;
  const list = savable(mods);
  return validate({ id, name, mc: p.mc_version, loader: p.loader, mods: list.map((m) => ({ project_id: m.project_id, version_id: m.version_id })) });
}

const b64 = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** Versioned share code: name, mc, loader and [project, version] pairs only. No titles, paths, args or URLs. */
export const encodeCode = (c: Collection) =>
  PREFIX + b64(JSON.stringify({ v: 1, n: c.name, mc: c.mc, l: c.loader, m: c.mods.map((m) => [m.project_id, m.version_id]) }));

export type CodeError = "empty" | "long" | "format" | "version" | "content";

export function decodeCode(raw: string): { ok: Collection } | { error: CodeError } {
  const code = raw.trim();
  if (!code) return { error: "empty" };
  if (code.length > MAX_CODE) return { error: "long" };
  if (!/^SOV\d+\.[A-Za-z0-9_-]+$/.test(code)) return { error: "format" };
  if (!code.startsWith(PREFIX)) return { error: "version" };
  try {
    const bin = atob(code.slice(PREFIX.length).replace(/-/g, "+").replace(/_/g, "/"));
    const o = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0))));
    if (!o || typeof o !== "object" || o.v !== 1) return { error: "version" };
    const c = validate(o);
    return c ? { ok: { ...c, id: "" } } : { error: "content" };
  } catch {
    return { error: "format" };
  }
}

/** Why a collection can not be applied to this profile, or null. */
export type Blocker = "unsupported" | "vanilla" | "loader" | "mc";
export function blocker(p: McProfileView, c: Collection): Blocker | null {
  if (p.kind === "rust") return "unsupported";
  if (p.loader === "vanilla") return "vanilla";
  if (p.loader !== c.loader) return "loader";
  return p.mc_version === c.mc ? null : "mc";
}

export type Step = CollectionMod & { action: "add" | "change" | "enable" | "same" | "bundled" };
/** What applying would do; "change" swaps an installed version, "enable" turns on a disabled mod of the same version, "bundled" mods are SOV's and never touched. */
export function plan(installed: ModEntry[], c: Collection): Step[] {
  const have = new Map(installed.map((m) => [m.project_id, m]));
  return c.mods.map((m) => {
    const cur = have.get(m.project_id);
    const action = !cur ? "add" : cur.bundled ? "bundled" : cur.version_id !== m.version_id ? "change" : cur.enabled ? "same" : "enable";
    return { ...m, action };
  });
}

/** Installs/enables one by one with the existing mcAddMod / mcToggleMod; a failing mod never stops the rest (partial installs are reported). */
export async function applySteps(
  steps: Step[],
  add: (project: string, version: string) => Promise<unknown>,
  enable: (project: string) => Promise<unknown> = async () => {},
) {
  const done: string[] = [];
  const failed: { project_id: string; error: string }[] = [];
  for (const s of steps) {
    if (s.action !== "add" && s.action !== "change" && s.action !== "enable") continue;
    try {
      await (s.action === "enable" ? enable(s.project_id) : add(s.project_id, s.version_id));
      done.push(s.project_id);
    } catch (e) {
      failed.push({ project_id: s.project_id, error: String(e) });
    }
  }
  return { done, failed };
}
