import { useEffect } from "react";
import { applyBackdrop, storedBackdrop } from "../backdrop";
import "./backdrop.css";

/** The animated background layer. Which one shows is `data-backdrop` on <html> (backdrop.ts). */
export function Backdrop() {
  useEffect(() => {
    applyBackdrop(storedBackdrop()); // the stored choice, on the first paint of the app
    // A hidden window stops animating: no CPU for something nobody sees.
    const sync = () => {
      if (document.hidden) document.documentElement.dataset.hidden = "";
      else delete document.documentElement.dataset.hidden;
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return (
    <div className="backdrop" aria-hidden>
      <i /><i /><i /><i /><i />
    </div>
  );
}
