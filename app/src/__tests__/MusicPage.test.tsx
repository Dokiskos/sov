import { expect, test, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { MusicPage } from "../components/MusicPage";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));

const game = { id: "steam:1", name: "Subnautica", source: "steam", install_dir: "", launch: { kind: "uri", uri: "" }, art: { hero: null, logo: null, card: null, accent: null } } as const;

test("asks to connect, then plays a playlist and binds it to a game", async () => {
  let linked = false;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "spotify_status") return { linked, name: "Doki", games: {} };
    if (cmd === "spotify_link") return ((linked = true), { linked, name: "Doki", games: {} });
    if (cmd === "spotify_playlists") return { items: [{ id: "p1", uri: "spotify:playlist:p1", name: "Focus", image: null, tracks: 2 }], next: null };
    if (cmd === "spotify_tracks") return { items: [{ uri: "spotify:track:t1", name: (args as { id: string }).id === "p1" ? "Song A" : "Liked B", artists: "X", album: "Y", image: null, ms: 61000 }], next: null };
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

test("retries a failed page without losing the songs already loaded", async () => {
  let failed = false;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "spotify_status") return { linked: true, games: {} };
    if (cmd === "spotify_playlists") return { items: [], next: null };
    const { offset } = args as { offset: number };
    if (offset === 50 && !failed) {
      failed = true;
      throw "Rate limited";
    }
    return { items: [{ uri: "spotify:track:" + offset, name: "Song " + offset, ms: 60000 }], next: offset ? null : 50 };
  });
  render(<MusicPage games={[]} notify={() => {}} />);
  fireEvent.click(await screen.findByText("Load more"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Rate limited");
  fireEvent.click(screen.getByText("Retry"));
  expect(await screen.findByText("Song 50")).toBeInTheDocument();
  expect(screen.getByText("Song 0")).toBeInTheDocument();
});

test("a slow liked songs response cannot replace the selected playlist", async () => {
  let finish!: () => void;
  const delayed = new Promise<void>((resolve) => { finish = resolve; });
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "spotify_status") return { linked: true, games: {} };
    if (cmd === "spotify_playlists") return { items: [{ id: "p1", name: "Focus", uri: "spotify:playlist:p1" }], next: null };
    const { id } = args as { id: string };
    if (id === "liked") await delayed;
    return { items: [{ name: "Song " + id, uri: "spotify:track:" + id, ms: 30000 }], next: null };
  });
  render(<MusicPage games={[]} notify={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Focus" }));
  expect(await screen.findByText("Song p1")).toBeInTheDocument();
  await act(async () => finish());
  expect(screen.queryByText("Song liked")).toBeNull();
  expect(screen.getByText("Song p1")).toBeInTheDocument();
});
