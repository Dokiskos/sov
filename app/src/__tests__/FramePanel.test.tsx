import { beforeEach, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { effectiveFrame, FRAME_DEFAULT, FramePanel, frameStatus } from "../components/FramePanel";
import { frameGet, frameLive, frameSet, frameToggle, type EngineStats, type FrameLive, type Game } from "../api";

vi.mock("../api", () => ({
  frameGet: vi.fn(),
  frameSet: vi.fn(),
  frameLive: vi.fn(),
  frameToggle: vi.fn(),
  getSettings: vi.fn(async () => ({ hotkeys: { frame: "Ctrl+Alt+F" } })),
}));

const games = [{ id: "steam:1", name: "Apex" }] as Game[];

const stats = (o: Partial<EngineStats> = {}): EngineStats => ({
  state: "running", reason: null, refreshHz: 144, realFps: 71.6, realLow1: 52, presentedFps: 141.2, generating: true,
  output: true, enabled: true, guard: "ok", gpuMs: 2.34, latency: null, modelledDelayMs: 8.1,
  srcSize: [1920, 1080], outSize: [1920, 1080], ...o,
});
const live = (o: Partial<EngineStats> = {}, started = true): FrameLive => ({ gameId: "steam:1", started, stats: started ? stats(o) : null });

beforeEach(() => {
  vi.mocked(frameGet).mockResolvedValue({ settings: {} });
  vi.mocked(frameSet).mockImplementation(async (id, s) => ({ settings: { [id]: s } }));
  vi.mocked(frameLive).mockResolvedValue(null);
  vi.mocked(frameToggle).mockResolvedValue(false);
});

test("a game without its own settings follows All games, then the default", () => {
  const all = { ...FRAME_DEFAULT, mode: "auto" as const };
  expect(effectiveFrame({ settings: { "*": all } }, "steam:1")).toEqual({ settings: all, own: false });
  expect(effectiveFrame({ settings: {} }, "steam:1")).toEqual({ settings: FRAME_DEFAULT, own: false });
  const mine = { ...FRAME_DEFAULT, upscaler: "fsr" as const };
  expect(effectiveFrame({ settings: { "*": all, "steam:1": mine } }, "steam:1")).toEqual({ settings: mine, own: true });
  expect(effectiveFrame(undefined, "*").settings.mode).toBe("always_off");
});

test("the status line says plainly what the engine is doing", () => {
  expect(frameStatus(live({}, false))).toBe("Looking for the game window…");
  expect(frameStatus(live())).toBe("On: a generated frame between each two real ones.");
  expect(frameStatus(live({ generating: false }))).toBe("On: upscaling only.");
  expect(frameStatus(live({ generating: false, output: false }))).toBe("Watching: the game already runs at your screen's refresh rate.");
  expect(frameStatus(live({ enabled: false, output: false, generating: false }))).toBe("Turned off with the shortcut.");
  expect(frameStatus(live({ state: "paused" }))).toBe("Paused while the game is in the background.");
  expect(frameStatus(live({ guard: "cooling", reason: "gpu_over_budget" }))).toBe("Paused for a moment. The graphics card couldn't keep up.");
  expect(frameStatus(live({ guard: "gave_up", reason: "game_fps_dropped" }))).toBe("Turned off for this game. It was costing the game too much FPS.");
  expect(frameStatus(live({ state: "failed", reason: "unsupported" }))).toMatch(/^Stopped for this game\. This version of Windows/);
  expect(frameStatus(live({ reason: "black_frames", output: false }))).toMatch(/^Not shown\. The game comes through black/);
});

test("off is the default and changes save for the chosen game", async () => {
  render(<FramePanel gameId="steam:1" games={games} notify={() => {}} />);
  const when = await screen.findByRole("combobox", { name: "When" });
  await waitFor(() => expect(when).toBeEnabled());
  expect(when).toHaveValue("always_off");
  expect(screen.getByText("This game uses the All games setting until you change something here.")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox", { name: "Upscaling" }), { target: { value: "nis" } });
  await waitFor(() => expect(frameSet).toHaveBeenCalledWith("steam:1", { ...FRAME_DEFAULT, upscaler: "nis" }));
  await waitFor(() => expect(screen.queryByText("This game uses the All games setting until you change something here.")).toBeNull());
  fireEvent.click(screen.getByRole("switch", { name: /Low latency/ }));
  await waitFor(() => expect(frameSet).toHaveBeenLastCalledWith("steam:1", { ...FRAME_DEFAULT, upscaler: "nis", low_latency: true }));
});

test("low latency and sharpness are off limits when they would do nothing", async () => {
  vi.mocked(frameGet).mockResolvedValue({ settings: { "*": { ...FRAME_DEFAULT, frame_gen: false } } });
  render(<FramePanel gameId="*" games={games} notify={() => {}} />);
  await waitFor(() => expect(screen.getByRole("combobox", { name: "When" })).toBeEnabled());
  expect(screen.getByRole("switch", { name: /Low latency/ })).toBeDisabled();
  expect(screen.getByRole("slider", { name: "Sharpness" })).toBeDisabled();
});

test("the sharpness slider saves once, after it rests", async () => {
  vi.mocked(frameGet).mockResolvedValue({ settings: { "*": { ...FRAME_DEFAULT, upscaler: "fsr" } } });
  render(<FramePanel gameId="*" games={games} notify={() => {}} />);
  const slider = await screen.findByRole("slider", { name: "Sharpness" });
  await waitFor(() => expect(slider).toBeEnabled());
  fireEvent.change(slider, { target: { value: "40" } });
  fireEvent.change(slider, { target: { value: "60" } });
  expect(screen.getByText("60%")).toBeInTheDocument();
  await waitFor(() => expect(frameSet).toHaveBeenCalledTimes(1));
  expect(frameSet).toHaveBeenCalledWith("*", { ...FRAME_DEFAULT, upscaler: "fsr", sharpness: 0.6 });
});

test("shows real and on-screen FPS apart, and no delay figure until one is measured", async () => {
  vi.mocked(frameLive).mockResolvedValue(live());
  render(<FramePanel gameId="*" games={games} notify={() => {}} />);
  const panel = await screen.findByRole("status", { name: "Smoothness engine now" });
  expect(panel).toHaveTextContent("Apex");
  expect(panel).toHaveTextContent("72Game FPS");
  expect(panel).toHaveTextContent("141On screen");
  expect(panel).toHaveTextContent("screen 144 Hz");
  expect(panel).toHaveTextContent("Not measured yet");
  expect(panel).toHaveTextContent("×2 adds about 8.1 ms by design (estimate)");
  expect(panel).toHaveTextContent("Graphics card: 2.3 ms per frame");
  expect(await screen.findByText("Shortcut: Ctrl+Alt+F")).toBeInTheDocument();
});

test("a measured delay is shown with its 95th percentile", async () => {
  vi.mocked(frameLive).mockResolvedValue(live({ latency: { avgMs: 14.2, p95Ms: 21.7, samples: 400 } }));
  render(<FramePanel gameId="*" games={games} notify={() => {}} />);
  const panel = await screen.findByRole("status", { name: "Smoothness engine now" });
  await waitFor(() => expect(panel).toHaveTextContent("14Measured delay (ms)95% under 22 ms"));
});

test("on-screen FPS is blank while nothing is drawn", async () => {
  vi.mocked(frameLive).mockResolvedValue(live({ output: false, generating: false, presentedFps: null }));
  render(<FramePanel gameId="*" games={games} notify={() => {}} />);
  const panel = await screen.findByRole("status", { name: "Smoothness engine now" });
  expect(panel).toHaveTextContent("–On screen");
});

test("the button turns the engine off for the running game", async () => {
  vi.mocked(frameLive).mockResolvedValue(live());
  render(<FramePanel gameId="*" games={games} notify={() => {}} />);
  const off = await screen.findByRole("button", { name: "Turn off" });
  vi.mocked(frameLive).mockResolvedValue(live({ enabled: false, output: false, generating: false }));
  await act(async () => fireEvent.click(off));
  expect(frameToggle).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole("button", { name: "Turn on" })).toBeInTheDocument();
});

test("nothing live is shown when no game runs", async () => {
  render(<FramePanel gameId="*" games={games} notify={() => {}} />);
  await waitFor(() => expect(frameLive).toHaveBeenCalled());
  expect(screen.queryByRole("status", { name: "Smoothness engine now" })).toBeNull();
});
