import { useEffect, useState } from "react";
import { getSettings, type HotKeys } from "./api";

/** What the backend uses until the user picks others. */
export const DEFAULT_HOTKEYS: HotKeys = { social: "Ctrl+Alt+S", show: "Ctrl+Alt+M", toggle: "Ctrl+Alt+Space", previous: "Ctrl+Alt+Left", next: "Ctrl+Alt+Right", frame: "Ctrl+Alt+F" };

const F_KEYS = ["F2", "F3", "F4", "F5", "F6", "F7", "F9", "F10", "F11", "F12"];

/** Plain F keys for all five actions, skipping any a clip key already uses; null when too few are left. */
export function fKeyPreset(clipKeys: string[]): HotKeys | null {
  const used = clipKeys.map((k) => k.toLowerCase());
  const [social, show, toggle, previous, next] = F_KEYS.filter((k) => !used.includes(k.toLowerCase()));
  return next ? { social, show, toggle, previous, next } : null;
}

/** A key a global hotkey may use: a combo with a modifier, or an F key; a bare letter would block typing everywhere. */
export const isGlobalKey = (k: string) => k.includes("+") || /^F\d+$/.test(k);

/** The hotkeys in use, for the hints in the overlay windows. */
export function useHotkeys(): HotKeys {
  const [keys, setKeys] = useState(DEFAULT_HOTKEYS);
  useEffect(() => {
    getSettings()
      .then((s) => s?.hotkeys && setKeys({ ...DEFAULT_HOTKEYS, ...s.hotkeys }))
      .catch(() => {}); // the defaults stay
  }, []);
  return keys;
}
