/** The animation (index.html) takes this long; exiting earlier would cut it mid-motion. */
export const INTRO_MS = 950;
/** Matches the overlay's opacity transition. */
export const FADE_MS = 200;

/** Call once React has mounted: fades the cold-launch intro out after its animation, then removes it. */
export function endIntro(now = performance.now()) {
  const root = document.documentElement;
  const el = document.getElementById("sov-intro");
  // Not armed (resume, toast window, reduced motion; the hidden div stays), gone, or already ending (StrictMode re-run).
  if (!el || !root.classList.contains("intro") || el.dataset.ending) return;
  el.dataset.ending = "1";
  const elapsed = now - (Number(root.dataset.introStart) || 0); // since arming in intro.js
  setTimeout(() => {
    el.classList.add("out");
    setTimeout(() => {
      el.remove();
      root.classList.remove("intro");
    }, FADE_MS);
  }, Math.max(0, INTRO_MS - elapsed));
}
