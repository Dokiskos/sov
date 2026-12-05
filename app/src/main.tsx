import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "@fontsource/krona-one/latin-400.css";
import "@fontsource/krona-one/latin-ext-400.css";
import "./theme.css";
import { applyCachedTheme } from "./themes";

applyCachedTheme();

// Hide the browser's own context menu (Reload / Inspect) outside text fields; the app draws its own.
window.addEventListener("contextmenu", (e) => {
  if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
