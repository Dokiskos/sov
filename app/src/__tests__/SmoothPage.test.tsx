import { beforeEach, expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SmoothPage } from "../components/SmoothPage";
import { frameGet, frameSet, type Game } from "../api";
import { FRAME_DEFAULT } from "../components/FramePanel";

vi.mock("../api", () => ({
  frameGet: vi.fn(),
  frameSet: vi.fn(),
  frameLive: vi.fn(async () => null),
  frameToggle: vi.fn(),
  getSettings: vi.fn(async () => null),
}));

const games = [{ id: "steam:1", name: "Apex" }] as Game[];

beforeEach(() => {
  vi.mocked(frameGet).mockResolvedValue({ settings: {} });
  vi.mocked(frameSet).mockImplementation(async (id, s) => ({ settings: { [id]: s } }));
});

test("the engine is off until it is turned on", async () => {
  render(<SmoothPage games={games} notify={() => {}} />);
  const when = await screen.findByRole("combobox", { name: "When" });
  await waitFor(() => expect(when).toBeEnabled());
  expect(when).toHaveValue("always_off");
  expect(screen.getByText(/^Off\. Pick Auto or Always on/)).toBeInTheDocument();
  fireEvent.change(when, { target: { value: "auto" } });
  await waitFor(() => expect(frameSet).toHaveBeenCalledWith("*", { ...FRAME_DEFAULT, mode: "auto" }));
  expect(screen.queryByText(/^Off\. Pick Auto or Always on/)).not.toBeInTheDocument();
});

test("one game can get its own setting", async () => {
  render(<SmoothPage games={games} notify={() => {}} />);
  const when = await screen.findByRole("combobox", { name: "When" });
  await waitFor(() => expect(when).toBeEnabled());
  fireEvent.change(screen.getByRole("combobox", { name: "Game" }), { target: { value: "steam:1" } });
  fireEvent.change(when, { target: { value: "always_on" } });
  await waitFor(() => expect(frameSet).toHaveBeenCalledWith("steam:1", { ...FRAME_DEFAULT, mode: "always_on" }));
});
