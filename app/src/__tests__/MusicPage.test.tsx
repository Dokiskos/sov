import { expect, test, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { MusicPage } from "../components/MusicPage";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));

const game = { id: "steam:1", name: "Subnautica", source: "steam", install_dir: "", launch: { kind: "uri", uri: "" }, art: { hero: null, logo: null, card: null, accent: null } } as const;

test("asks to connect, then plays a playlist and binds it to a game", async () => {
  let linked = false;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "spotify_status") return { linked, name: "Doki", games: {} };
    if (cmd === "spotify_link") return ((linked = true), { linked, name: "Doki", games: {} });
    if (cmd === "spotify_playlists") return [{ id: "p1", uri: "spotify:playlist:p1", name: "Focus", image: null, tracks: 2 }];
    if (cmd === "spotify_tracks") return [{ uri: "spotify:track:t1", name: (args as { id: string }).id === "p1" ? "Song A" : "Liked B", artists: "X", album: "Y", image: null, ms: 61000 }];
    return undefined;
  });
  render(<MusicPage games={[game]} notify={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Connect Spotify" }));
  expect(await screen.findByText("Liked B")).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Focus" }));
  fireEvent.click(await screen.findByText("Song A"));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("spotify_play", { context: "spotify:playlist:p1", track: "spotify:track:t1" }));
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "steam:1" } });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("spotify_set_game_playlist", { game: "steam:1", uri: "spotify:playlist:p1" }));
});
