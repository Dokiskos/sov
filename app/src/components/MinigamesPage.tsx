import { useState } from "react";
import { PieceSvg } from "../chess/pieces";
import { t } from "../i18n";
import { ChessPage } from "./ChessPage";

type Mini = "chess";

/** Small games inside the app; Chess first, more to come. */
export function MinigamesPage() {
  const [open, setOpen] = useState<Mini | null>(null);
  if (open === "chess") return <ChessPage onBack={() => setOpen(null)} />;
  return (
    <section className="settings minigames">
      <h1>{t("Minigames")}</h1>
      <p className="page-sub">{t("Quick games, right here in the app.")}</p>
      <div className="mg-grid">
        <button className="mg-card" onClick={() => setOpen("chess")}>
          <span className="mg-art mg-art-chess" aria-hidden>
            <PieceSvg c="b" k="n" />
            <PieceSvg c="w" k="k" />
          </span>
          <span className="mg-text">
            <b>{t("Chess")}</b>
            <small>{t("Play bots from easy to master and review your games move by move.")}</small>
          </span>
        </button>
        <div className="mg-card mg-soon" aria-disabled="true">
          <span className="mg-art" aria-hidden>
            <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>
          </span>
          <span className="mg-text">
            <b>{t("More games soon")}</b>
            <small>{t("New minigames are on the way.")}</small>
          </span>
        </div>
      </div>
    </section>
  );
}
