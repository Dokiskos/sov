"use strict";
// Trusted side of the player bridge. Never load the remote SDK in this document.
(() => {
  const session = Number(location.hash.slice(1));
  if (!Number.isSafeInteger(session) || session < 1 || window !== window.top) return;
  const { invoke } = window.__TAURI_INTERNALS__;
  const origin = "http://127.0.0.1:43822";
  const frame = document.createElement("iframe");
  frame.allow = "autoplay; encrypted-media";
  frame.sandbox = "allow-scripts allow-same-origin";
  frame.referrerPolicy = "no-referrer";
  const report = (kind, device = null) =>
    invoke("spotify_player_event", { session, kind, device }).catch(() => {});
  window.addEventListener("message", async (e) => {
    if (e.origin !== origin || e.source !== frame.contentWindow || e.data?.sov !== "spotify-player") return;
    const { type, kind, id, device } = e.data;
    if (type === "token?" && Number.isSafeInteger(id)) {
      try {
        const token = await invoke("spotify_player_token", { session });
        frame.contentWindow?.postMessage({ sov: "spotify-player", type: "token", id, token }, origin);
      } catch {
        report("authentication");
      }
    } else if (type === "ready" && typeof device === "string") {
      report("ready", device);
    } else if (type === "not_ready" || type === "playback_error") {
      report(type);
    } else if (type === "failed" && ["load", "initialization", "authentication", "account", "autoplay", "timeout"].includes(kind)) {
      report(kind);
    }
  });
  frame.src = origin + "/player.html";
  document.body.appendChild(frame);
})();
