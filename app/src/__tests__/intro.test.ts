import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endIntro, FADE_MS, INTRO_MS } from "../intro";

describe("endIntro", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.documentElement.classList.add("intro");
    document.body.innerHTML = '<div id="sov-intro"></div>';
  });
  afterEach(() => {
    vi.useRealTimers();
    document.documentElement.classList.remove("intro");
  });

  it("waits for the animation, fades, then cleans up", () => {
    endIntro(150);
    vi.advanceTimersByTime(INTRO_MS - 150 - 1);
    expect(document.getElementById("sov-intro")?.classList.contains("out")).toBe(false);
    vi.advanceTimersByTime(1);
    expect(document.getElementById("sov-intro")?.classList.contains("out")).toBe(true);
    vi.advanceTimersByTime(FADE_MS);
    expect(document.getElementById("sov-intro")).toBeNull();
    expect(document.documentElement.classList.contains("intro")).toBe(false);
  });

  it("fades at once when React was slower than the animation", () => {
    endIntro(INTRO_MS + 500);
    vi.advanceTimersByTime(0);
    expect(document.getElementById("sov-intro")?.classList.contains("out")).toBe(true);
  });

  it("does nothing when the intro was never armed", () => {
    document.body.innerHTML = "";
    expect(() => endIntro()).not.toThrow();
  });

  it("leaves the hidden element alone when not armed", () => {
    document.documentElement.classList.remove("intro");
    endIntro(INTRO_MS + 500);
    vi.advanceTimersByTime(INTRO_MS + FADE_MS);
    const el = document.getElementById("sov-intro");
    expect(el).not.toBeNull();
    expect(el?.classList.contains("out")).toBe(false);
  });

  it("measures from the arming time and ignores a duplicate call", () => {
    document.documentElement.dataset.introStart = "1000";
    endIntro(1150);
    endIntro(1150); // StrictMode second effect
    vi.advanceTimersByTime(INTRO_MS - 150);
    expect(document.getElementById("sov-intro")?.classList.contains("out")).toBe(true);
    vi.advanceTimersByTime(FADE_MS);
    expect(document.getElementById("sov-intro")).toBeNull();
    delete document.documentElement.dataset.introStart;
  });
});
