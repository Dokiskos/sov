"use strict";
// Spotify Web Playback SDK, on its own origin (http://127.0.0.1:<port>) inside SOV's hidden player window.
// Nothing of SOV is reachable from here: no Tauri IPC, no storage, and the only way out is postMessage to the
// parent page (exact origin, checked in both directions). The access token arrives by postMessage and is never kept.
(() => {
  const ALLOWED_PARENTS = __PARENTS__; // filled in by the server from one list in player.rs
  const SDK = "https://sdk.scdn.co/spotify-player.js";
  const LOAD_MS = 20000;
  const TOKEN_MS = 15000;
  const TAG = "spotify-player";
  const origin = (location.ancestorOrigins && location.ancestorOrigins[0]) || "";
  if (!ALLOWED_PARENTS.includes(origin) || window.parent === window) return;

  const post = (m) => window.parent.postMessage({ sov: TAG, ...m }, origin);
  const fail = (kind) => post({ type: "failed", kind });
  let player = null;
  let loadTimer = 0;
  let nextId = 1;
  const asking = new Map();

  window.addEventListener("message", (e) => {
    if (e.source !== window.parent || e.origin !== origin) return;
    const m = e.data;
    if (!m || m.sov !== TAG) return;
    if (m.type === "token") {
      const ask = asking.get(m.id);
      if (!ask) return;
      clearTimeout(ask.timer);
      asking.delete(m.id);
      if (typeof m.token === "string" && m.token) ask.cb(m.token);
      else fail("authentication");
    }
  });

  function getToken(cb) {
    const id = nextId++;
    asking.set(id, { cb, timer: setTimeout(() => { asking.delete(id); fail("timeout"); }, TOKEN_MS) });
    post({ type: "token?", id });
  }

  window.onSpotifyWebPlaybackSDKReady = () => {
    clearTimeout(loadTimer);
    player = new Spotify.Player({ name: "SOV Player", getOAuthToken: getToken, volume: 0.5, enableMediaSession: false });
    player.addListener("ready", (s) => post({ type: "ready", device: s.device_id }));
    player.addListener("not_ready", () => post({ type: "not_ready" }));
    player.addListener("initialization_error", () => fail("initialization"));
    player.addListener("authentication_error", () => fail("authentication"));
    player.addListener("account_error", () => fail("account"));
    player.addListener("autoplay_failed", () => fail("autoplay"));
    player.addListener("playback_error", () => post({ type: "playback_error" }));
    Promise.resolve().then(() => player.activateElement()).catch(() => {});
    player.connect().then((ok) => { if (!ok) fail("initialization"); }).catch(() => fail("initialization"));
  };
  loadTimer = setTimeout(() => fail("load"), LOAD_MS);
  const s = document.createElement("script");
  s.src = SDK;
  s.async = true;
  s.onerror = () => { clearTimeout(loadTimer); fail("load"); };
  document.head.appendChild(s);
})();
