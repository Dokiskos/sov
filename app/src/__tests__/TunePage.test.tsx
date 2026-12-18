import { beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { pingStats, TunePage } from "../components/TunePage";
import { pingTest, tuneGet, tuneSetFreezeList, tuneSetProfile, type Game, type TuneProfile } from "../api";

vi.mock("../api", () => ({
  tuneGet: vi.fn(), tuneSetProfile: vi.fn(), tuneSetFreezeList: vi.fn(), pingTest: vi.fn(),
  frameGet: vi.fn(async () => ({ settings: {} })), frameSet: vi.fn(), frameLive: vi.fn(async () => null), frameToggle: vi.fn(),
  getSettings: vi.fn(async () => null),
}));

const games = [{ id: "steam:1", name: "Apex" }, { id: "steam:2", name: "Brawl" }] as Game[];
const off: TuneProfile = {
  power_plan: false, priority: "normal", fso_off: false, ram_saver: false, gpu_high: false, windowed_opt: false,
  max_refresh: false, game_dvr_off: false, mouse_accel_off: false, wifi_power_off: false, last_exe: null,
};

beforeEach(() => {
  vi.mocked(tuneGet).mockResolvedValue({ profiles: {}, freeze_list: ["Discord.exe"] });
  vi.mocked(tuneSetProfile).mockImplementation(async (id, p) => ({ profiles: { [id]: p }, freeze_list: [] }));
});

test("All games is chosen first and saves under *", async () => {
  render(<TunePage games={games} notify={() => {}} />);
  const fps = await screen.findByRole("switch", { name: "More FPS" });
  await waitFor(() => expect(fps).toBeEnabled());
  expect(screen.getByRole("combobox", { name: "Game" })).toHaveValue("*");
  fireEvent.click(fps);
  await waitFor(() => expect(tuneSetProfile).toHaveBeenCalledWith("*", { ...off, power_plan: true, gpu_high: true, fso_off: true, priority: "high" }));
});

test("one switch turns a whole group of settings on for the chosen game", async () => {
  render(<TunePage games={games} notify={() => {}} />);
  const fps = await screen.findByRole("switch", { name: "More FPS" });
  await waitFor(() => expect(fps).toBeEnabled());
  fireEvent.change(screen.getByRole("combobox", { name: "Game" }), { target: { value: "steam:2" } });
  fireEvent.click(fps);
  await waitFor(() =>
    expect(tuneSetProfile).toHaveBeenCalledWith("steam:2", { ...off, power_plan: true, gpu_high: true, fso_off: true, priority: "high" }),
  );
  await waitFor(() => expect(fps).toBeChecked());
  fireEvent.click(screen.getByRole("switch", { name: "Smoother gameplay" }));
  await waitFor(() =>
    expect(tuneSetProfile).toHaveBeenLastCalledWith("steam:2", {
      ...off, power_plan: true, gpu_high: true, fso_off: true, priority: "high",
      max_refresh: true, windowed_opt: true, game_dvr_off: true, mouse_accel_off: true,
    }),
  );
});

test("adds and removes apps to freeze", async () => {
  vi.mocked(tuneSetFreezeList).mockImplementation(async (list) => ({ profiles: {}, freeze_list: list }));
  render(<TunePage games={games} notify={() => {}} />);
  expect(await screen.findByText("Discord.exe")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "App to freeze" }), { target: { value: " Spotify.exe " } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(tuneSetFreezeList).toHaveBeenCalledWith(["Discord.exe", "Spotify.exe"]));
  expect(await screen.findByRole("button", { name: "Remove Spotify.exe" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Remove Discord.exe" }));
  await waitFor(() => expect(tuneSetFreezeList).toHaveBeenLastCalledWith(["Spotify.exe"]));
});

test("ping test shows average, lowest, jitter and losses", async () => {
  vi.mocked(pingTest).mockResolvedValue({ samples: [20, 24, 22, 30], lost: 1 });
  render(<TunePage games={games} notify={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Test" }));
  expect(await screen.findByRole("status")).toHaveTextContent("24 ms · lowest 20 ms · jitter 5 ms · 1 of 8 lost");
  expect(pingStats([10])).toEqual({ avg: 10, min: 10, jitter: 0 });
});
