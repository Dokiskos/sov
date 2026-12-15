import React, { useEffect } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ClipToast } from "./components/ClipToast";
import { MusicPanel } from "./components/MusicPanel";
import { MsgToast } from "./components/MsgToast";
import { SocialOverlay } from "./components/SocialOverlay";
import { CallWindow } from "./components/CallWindow";
import "@fontsource/krona-one/latin-400.css";
import "@fontsource/krona-one/latin-ext-400.css";
import "./theme.css";
import "./components/shelf.css";
import "./components/preferences.css";
import "./shell.css";
import "./components/overlay.css";
import { applyCachedTheme } from "./themes";
import { endIntro } from "./intro";

applyCachedTheme();

/** Mounted next to <App/>: its effect runs once the app has committed, which ends the cold-launch intro. */
function IntroDone() {
  useEffect(() => endIntro(), []);
  return null;
}

// Hide the browser's own context menu (Reload / Inspect) outside text fields; the app draws its own.
window.addEventListener("contextmenu", (e) => {
  if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
});

// The clip toast window loads this page too, with the clip's name after "#clip-toast=".
const toast = location.hash.startsWith("#clip-toast=") ? decodeURIComponent(location.hash.slice(12)) : null;
// The in-game music panel too, as "#music-panel".
const music = location.hash === "#music-panel";
// And a new message's toast, "#msg-toast=<who>|<text>".
const msg = location.hash.startsWith("#msg-toast=") ? location.hash.slice(11).split("|").map(decodeURIComponent) : null;
// And the in-game Social overlay (opened by its hotkey).
const overlay = location.hash.startsWith("#social-overlay");
// And a voice call's window, "#call=<id>" ("&ring": an incoming call).
const call = /^#call=([0-9a-f]{16})(&ring)?$/.exec(location.hash);
if (overlay || call) document.documentElement.classList.add("overlay-window");
if (toast !== null || music || msg) document.documentElement.classList.add("toast-window");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>{toast !== null ? <ClipToast name={toast} /> : music ? <MusicPanel /> : msg ? <MsgToast who={msg[0] ?? ""} text={msg[1] ?? ""} /> : overlay ? <SocialOverlay /> : call ? <CallWindow id={call[1]} ringing={!!call[2]} /> : <><App /><IntroDone /></>}</React.StrictMode>,
);
