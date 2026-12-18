// Prepaint: arms the cold-launch intro (index.html styles, src/intro.ts ends it). Main window only.
(function () {
  var root = document.documentElement;
  var main = !location.hash && !window.__SOV_RESUME__; // __SOV_RESUME__: window rebuilt after a game (commands.rs)
  var calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!main || calm) return;
  try {
    root.dataset.theme = localStorage.getItem("doki-theme") || "eclipse"; // halo takes the theme's color
  } catch (e) { root.dataset.theme = "eclipse"; }
  root.dataset.introStart = String(performance.now()); // endIntro measures from here, not from navigation start
  root.classList.add("intro");
  // Fail safe: if React never signals readiness, the overlay still goes away.
  setTimeout(function () {
    var el = document.getElementById("sov-intro");
    if (el) el.remove();
    root.classList.remove("intro");
  }, 4000);
})();
