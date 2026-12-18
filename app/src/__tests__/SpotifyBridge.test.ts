import { expect, test, vi } from "vitest";
import host from "../../public/spotify-host.js?raw";
import player from "../../src-tauri/player/player.js?raw";

const origin = "http://127.0.0.1:43822";
const parentOrigin = "http://tauri.localhost";
const sov = "spotify-player";

test("the host only answers the player frame on its exact origin", async () => {
  const invoke = vi.fn().mockResolvedValue("fixture");
  const postMessage = vi.fn();
  const frame = { contentWindow: { postMessage }, src: "", allow: "" };
  const doc = { createElement: () => frame, body: { appendChild: vi.fn() } };
  const win = { __TAURI_INTERNALS__: { invoke }, addEventListener: vi.fn() };
  Object.assign(win, { top: win });
  new Function("window", "document", "location", host)(win, doc, { hash: "#3" });
  const receive = win.addEventListener.mock.calls[0][1];
  expect(frame.src).toBe(origin + "/player.html");
  expect(frame.allow).toContain("encrypted-media");
  const request = { source: frame.contentWindow, origin, data: { sov, type: "token?", id: 2 } };
  await receive({ ...request, source: {} });
  await receive({ ...request, origin: "https://example.com" });
  await receive({ ...request, data: { sov, type: "failed", kind: "ready" } });
  expect(invoke).not.toHaveBeenCalled();
  await receive(request);
  expect(invoke).toHaveBeenCalledWith("spotify_player_token", { session: 3 });
  expect(postMessage).toHaveBeenCalledWith({ sov, type: "token", id: 2, token: "fixture" }, origin);
  await receive({ ...request, data: { sov, type: "ready", device: "dev42" } });
  expect(invoke).toHaveBeenCalledWith("spotify_player_event", { session: 3, kind: "ready", device: "dev42" });
});

test("one SDK token request is answered once and failure signals never forward arbitrary text", async () => {
  vi.useFakeTimers();
  try {
    const parent = { postMessage: vi.fn() };
    const win = { parent, addEventListener: vi.fn(), onSpotifyWebPlaybackSDKReady: vi.fn() };
    const script = { src: "" };
    const doc = { createElement: () => script, head: { appendChild: vi.fn() } };
    const listeners: Record<string, (e: object) => void> = {};
    const token = vi.fn();
    class Player {
      constructor(opts: { getOAuthToken: (cb: typeof token) => void }) { opts.getOAuthToken(token); }
      addListener(name: string, handler: (e: object) => void) { listeners[name] = handler; }
      async connect() { return true; }
      async activateElement() {}
    }
    new Function("window", "document", "location", "Spotify", player.replace("__PARENTS__", JSON.stringify([parentOrigin])))(
      win, doc, { ancestorOrigins: [parentOrigin] }, { Player }
    );
    expect(script.src).toBe("https://sdk.scdn.co/spotify-player.js");
    win.onSpotifyWebPlaybackSDKReady();
    expect(parent.postMessage).toHaveBeenCalledWith({ sov, type: "token?", id: 1 }, parentOrigin);
    const receive = win.addEventListener.mock.calls[0][1];
    const response = { source: parent, origin: parentOrigin, data: { sov, type: "token", id: 1, token: "fixture" } };
    receive({ ...response, source: {} });
    receive({ ...response, origin: "https://example.com" });
    expect(token).not.toHaveBeenCalled();
    receive(response);
    receive(response);
    expect(token).toHaveBeenCalledExactlyOnceWith("fixture");
    listeners.ready({ device_id: "dev42" });
    expect(parent.postMessage).toHaveBeenLastCalledWith({ sov, type: "ready", device: "dev42" }, parentOrigin);
    listeners.authentication_error({ message: "private details" });
    expect(parent.postMessage).toHaveBeenLastCalledWith({ sov, type: "failed", kind: "authentication" }, parentOrigin);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
