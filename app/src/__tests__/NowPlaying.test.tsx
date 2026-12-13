import { expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { NowPlaying } from "../components/NowPlaying";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

test("hidden when nothing plays", async () => {
  vi.mocked(invoke).mockResolvedValue(null);
  const { container } = render(<NowPlaying />);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("media_now"));
  expect(container.firstChild).toBeNull();
});

test("shows the song and sends the buttons", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "media_now" ? { title: "Song", artist: "Band", app: "Spotify.exe", playing: true, cover: null } : undefined));
  render(<NowPlaying />);
  expect(await screen.findByText("Song")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("media_control", { action: "next" }));
  expect(invoke).toHaveBeenCalledWith("media_control", { action: "toggle" });
});
