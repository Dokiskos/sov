/** Optional animated backgrounds (pure CSS, painted from the theme's colors). Off unless chosen. */
export const BACKDROPS = [
  { id: "drift", name: "Drift" },
  { id: "orbs", name: "Orbs" },
  { id: "waves", name: "Waves" },
] as const;

export type Backdrop = "off" | (typeof BACKDROPS)[number]["id"];

const KEY = "sovereign-backdrop";

/** Unknown or missing values mean "off". */
export const toBackdrop = (v: string | null | undefined): Backdrop => BACKDROPS.find((b) => b.id === v)?.id ?? "off";

export function storedBackdrop(): Backdrop {
  try {
    return toBackdrop(localStorage.getItem(KEY));
  } catch {
    return "off";
  }
}

/** Sets `data-backdrop` on <html> (absent when off) and remembers the choice on this device. */
export function applyBackdrop(v: string | null | undefined): Backdrop {
  const b = toBackdrop(v);
  if (b === "off") delete document.documentElement.dataset.backdrop;
  else document.documentElement.dataset.backdrop = b;
  try {
    localStorage.setItem(KEY, b);
  } catch {
    // storage blocked: it applies now and is off again next start
  }
  return b;
}
