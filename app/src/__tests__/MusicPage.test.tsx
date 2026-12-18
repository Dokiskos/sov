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
    if (cmd === "spotify_devices") return [];
    if (cmd === "spotify_library_has") return [false];
    if (cmd === "spotify_playlists") return { items: [{ id: "p1", uri: "spotify:playlist:p1", name: "Focus", image: null, tracks: 2 }], next: null };
    if (cmd === "spotify_tracks") return { items: [{ uri: "spotify:track:t1", name: (args as { id: string }).id === "p1" ? "Song A" : "Liked B", artists: "X", album: "Y", image: null, ms: 61000 }], next: null };
    return undefined;
  });
  render(<MusicPage games={[game]} notify={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Connect Spotify" }));
  expect(await screen.findByText("Liked B")).toBeInTheDocument();
  fireEvent.click(await screen.findByRole("button", { name: "Focus" }));
  fireEvent.click(await screen.findByText("Song A"));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("spotify_play", { context: "spotify:playlist:p1", track: "spotify:track:t1", device: "sov" }));
  fireEvent.change(screen.getByLabelText("Start with"), { target: { value: "steam:1" } });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("spotify_set_game_playlist", { game: "steam:1", uri: "spotify:playlist:p1" }));
});

const owned = { id: "p1", uri: "spotify:playlist:p1", name: "Focus", image: null, tracks: 1, editable: true };
const song = { uri: "spotify:track:t1", name: "Song A", artists: "X", album: "Y", image: null, ms: 1000 };

function mockSpotify(status: object, extra: (cmd: string, args: unknown) => unknown = () => undefined) {
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const r = extra(cmd, args);
    if (r !== undefined) return r;
    if (cmd === "spotify_status") return { linked: true, name: "Doki", games: {}, ...status };
    if (cmd === "spotify_playlists") return { items: [owned], next: null };
    if (cmd === "spotify_tracks") return { items: [song], next: null };
    if (cmd === "spotify_search") return { items: [song], next: null };
    if (cmd === "spotify_library_has") return [false];
    if (cmd === "spotify_devices") return [{ id: "d1", name: "My PC", kind: "Computer", active: false, restricted: false }];
    return null;
  });
}

test("an old grant asks to reconnect and hides the edit buttons", async () => {
  mockSpotify({ can_edit: false });
  render(<MusicPage games={[]} notify={() => {}} />);
  expect(await screen.findByRole("button", { name: "Reconnect Spotify" })).toBeInTheDocument();
  await screen.findByText("Song A");
  expect(screen.queryByRole("button", { name: "Add to playlist" })).toBeNull();
});

test("adds a song to a playlist, likes it, and removes it only after confirming", async () => {
  mockSpotify({ can_edit: true });
  const notify = vi.fn();
  render(<MusicPage games={[]} notify={notify} />);
  fireEvent.click(await screen.findByRole("button", { name: "Focus" }));
  await screen.findByText("Song A");
  // already in the open playlist: nothing is sent
  fireEvent.click(screen.getByRole("button", { name: "Add to playlist" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Focus" }));
  expect(notify).toHaveBeenCalledWith("Already in this playlist");
  expect(invoke).not.toHaveBeenCalledWith("spotify_playlist_add", expect.anything());
  // from search the same song can be added
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "song" } });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("spotify_search", expect.anything()));
  fireEvent.click(await screen.findByRole("button", { name: "Add to playlist" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Focus" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("spotify_playlist_add", { id: "p1", uri: "spotify:track:t1" }));
  fireEvent.click(screen.getByRole("button", { name: "Add to liked songs" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("spotify_library_set", { uri: "spotify:track:t1", saved: true }));
  // back in the playlist: remove asks first
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
  fireEvent.click(await screen.findByRole("button", { name: "Remove from playlist" }));
  expect(invoke).not.toHaveBeenCalledWith("spotify_playlist_remove", expect.anything());
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("spotify_playlist_remove", { id: "p1", uri: "spotify:track:t1" }));
});

test("plays on the chosen device and controls what is playing", async () => {
  mockSpotify({ can_edit: true }, (cmd) => cmd === "spotify_playback" ? { playing: true, track: song, device: "My PC" } : undefined);
  render(<MusicPage games={[]} notify={() => {}} />);
  const device = await screen.findByRole("combobox", { name: "Playback device" });
  await waitFor(() => expect(device.querySelector('option[value="d1"]')).not.toBeNull());
  fireEvent.change(device, { target: { value: "d1" } });
  await waitFor(() => expect(device).toHaveValue("d1"));
  fireEvent.click(await screen.findByText("Song A", { selector: "ol b" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("spotify_play", { context: null, track: "spotify:track:t1", device: "d1" }));
  fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("spotify_control", { action: "pause" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("spotify_control", { action: "next" }));
});

test("shows progress while starting and ignores a second click", async () => {
  let done!: () => void;
  mockSpotify({ can_edit: true }, (cmd) => cmd === "spotify_play" ? new Promise<void>((r) => { done = r; }) : undefined);
  render(<MusicPage games={[]} notify={() => {}} />);
  const row = await screen.findByText("Song A", { selector: "ol b" });
  fireEvent.click(row);
  fireEvent.click(row);
  expect(await screen.findByRole("status")).toHaveTextContent("Starting…");
  expect(vi.mocked(invoke).mock.calls.filter(([c]) => c === "spotify_play")).toHaveLength(1);
  await act(async () => done());
  await waitFor(() => expect(screen.getByRole("status")).not.toHaveTextContent("Starting…"));
});

test("a chosen device that went away stays chosen instead of falling back to automatic", async () => {
  let gone = false;
  mockSpotify({ can_edit: true }, (cmd) => cmd === "spotify_devices" && gone ? [] : undefined);
  render(<MusicPage games={[]} notify={() => {}} />);
  const pick = await screen.findByRole("combobox", { name: "Playback device" });
  await screen.findByRole("option", { name: "My PC" });
  fireEvent.change(pick, { target: { value: "d1" } });
  gone = true;
  fireEvent.click(screen.getByRole("button", { name: "Refresh devices" }));
  expect(await screen.findByRole("option", { name: "Unavailable device" })).toBeInTheDocument();
  expect(pick).toHaveValue("d1");
});

test("disconnecting goes back to the connect screen", async () => {
  mockSpotify({ can_edit: true });
  render(<MusicPage games={[]} notify={() => {}} />);
  await screen.findByRole("button", { name: "Disconnect" }).then((b) => fireEvent.click(b));
  expect(await screen.findByRole("button", { name: "Connect Spotify" })).toBeInTheDocument();
});

test("retries a failed page without losing the songs already loaded", async () => {
  let failed = false;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "spotify_status") return { linked: true, games: {} };
    if (cmd === "spotify_devices") return [];
    if (cmd === "spotify_library_has") return [false];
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
    if (cmd === "spotify_devices") return [];
    if (cmd === "spotify_library_has") return [false];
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

test("an old connection asks for streaming access without opening another app", async () => {
  mockSpotify({ can_edit: true, can_stream: false });
  render(<MusicPage games={[]} notify={() => {}} />);
  expect(await screen.findByRole("button", { name: "Reconnect Spotify" })).toBeInTheDocument();
  fireEvent.click(await screen.findByText("Song A"));
  expect(invoke).not.toHaveBeenCalledWith("spotify_play", expect.anything());
});

test("a player load failure offers a retry on the same SOV device", async () => {
  let first = true;
  mockSpotify({ can_edit: true, can_stream: true }, (cmd) => {
    if (cmd === "spotify_play" && first) {
      first = false;
      throw "Could not reach Spotify's player. Check your connection and try again";
    }
  });
  render(<MusicPage games={[]} notify={() => {}} />);
  fireEvent.click(await screen.findByText("Song A"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach Spotify");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  const args = { context: null, track: song.uri, device: "sov" };
  expect(vi.mocked(invoke).mock.calls.filter(([c]) => c === "spotify_play")).toEqual([["spotify_play", args], ["spotify_play", args]]);
});

test("only the explicit external mode can open the desktop app", async () => {
  mockSpotify({ can_edit: true, can_stream: true });
  render(<MusicPage games={[]} notify={() => {}} />);
  const select = await screen.findByLabelText("Playback device");
  expect(select).toHaveValue("sov");
  fireEvent.change(select, { target: { value: "" } });
  await waitFor(() => expect(select).toHaveValue(""));
  expect(invoke).toHaveBeenCalledWith("spotify_set_legacy", { legacy: true });
  fireEvent.click(await screen.findByText("Song A"));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("spotify_play", { context: null, track: song.uri, device: null }));
});
