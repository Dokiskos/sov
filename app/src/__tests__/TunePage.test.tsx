import { beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TunePage } from "../components/TunePage";
import { tuneGet, tuneSetFreezeList, tuneSetProfile, type Game } from "../api";

vi.mock("../api", () => ({ tuneGet: vi.fn(), tuneSetProfile: vi.fn(), tuneSetFreezeList: vi.fn() }));

const games = [{ id: "steam:1", name: "Apex" }, { id: "steam:2", name: "Brawl" }] as Game[];
const off = { power_plan: false, priority: "normal", fso_off: false, ram_saver: false, last_exe: null } as const;

beforeEach(() => {
  vi.mocked(tuneGet).mockResolvedValue({ profiles: { "steam:2": { ...off, power_plan: true } }, freeze_list: ["Discord.exe"] });
});

test("shows the chosen game's profile and saves a change for it", async () => {
  vi.mocked(tuneSetProfile).mockImplementation(async (id, p) => ({ profiles: { [id]: p }, freeze_list: [] }));
  render(<TunePage games={games} notify={() => {}} />);
  const power = await screen.findByRole("switch", { name: "High performance power plan" });
  await waitFor(() => expect(power).toBeEnabled());
  expect(power).not.toBeChecked();
  fireEvent.change(screen.getByRole("combobox", { name: "Game" }), { target: { value: "steam:2" } });
  expect(power).toBeChecked();
  fireEvent.change(screen.getByRole("combobox", { name: "CPU priority" }), { target: { value: "high" } });
  await waitFor(() => expect(tuneSetProfile).toHaveBeenCalledWith("steam:2", { ...off, power_plan: true, priority: "high" }));
});

test("adds and removes apps to freeze", async () => {
  vi.mocked(tuneSetFreezeList).mockImplementation(async (list) => ({ profiles: {}, freeze_list: list }));
  render(<TunePage games={games} notify={() => {}} />);
  expect(await screen.findByText("Discord.exe")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "App to freeze" }), { target: { value: " Spotify.exe " } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await waitFor(() => expect(tuneSetFreezeList).toHaveBeenCalledWith(["Discord.exe", "Spotify.exe"]));
  fireEvent.click(await screen.findAllByRole("button", { name: "Remove" }).then((b) => b[0]));
  await waitFor(() => expect(tuneSetFreezeList).toHaveBeenLastCalledWith(["Spotify.exe"]));
});
