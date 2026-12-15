import { useState } from "react";
import type { McProfileView } from "../../api";

const KEY = "sov-mc-accounts";

export const validPlayerName = (s: string) => /^[A-Za-z0-9_]{3,16}$/.test(s);

/** Joining a server straight from SOV (QuickPlay) exists from Minecraft 1.20; "26.x" style versions count too. */
export function atLeast120(mc: string) {
  const [major, minor] = mc.split(".").map(Number);
  return major > 1 || (major === 1 && minor >= 20);
}

interface Saved { names: string[]; active: string | null }

export function loadAccounts(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const ok = (n: unknown): n is string => typeof n === "string" && validPlayerName(n);
    return { names: Array.isArray(v.names) ? [...new Set<string>(v.names.filter(ok))] : [], active: ok(v.active) ? v.active : null };
  } catch { return { names: [], active: null }; }
}

/**
 * The one global identity: Microsoft (active null) or a saved offline name. Names that older
 * profiles carried show up as entries too (never removable here, the profiles still hold them).
 */
export function useAccounts(profiles: McProfileView[]) {
  const [saved, setSaved] = useState(loadAccounts);
  const legacy = [...new Set(profiles.map((p) => p.offline_name).filter((n): n is string => !!n && validPlayerName(n)))];
  const names = [...new Set([...saved.names, ...legacy])];
  const active = saved.active && names.includes(saved.active) ? saved.active : null;
  const commit = (next: Saved) => {
    setSaved(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* shortcut: stays in memory when storage is blocked */ }
  };
  return {
    names, legacy, active,
    select: (name: string | null) => commit({ ...saved, active: name }),
    /** false when the name is not valid */
    add(name: string) {
      if (!validPlayerName(name)) return false;
      commit({ names: saved.names.includes(name) ? saved.names : [...saved.names, name], active: name });
      return true;
    },
    remove: (name: string) => commit({ names: saved.names.filter((n) => n !== name), active: saved.active === name ? null : saved.active }),
  };
}

export type Accounts = ReturnType<typeof useAccounts>;
