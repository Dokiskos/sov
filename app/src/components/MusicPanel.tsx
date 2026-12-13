import { useEffect, useState } from "react";
import { mediaNow, type NowPlayingInfo } from "../api";
import { t } from "../i18n";

/** The in-game panel (its own small window, shown by Ctrl+Alt+M and the music keys). */
export function MusicPanel() {
  const [np, setNp] = useState<NowPlayingInfo | null | undefined>(undefined);
  useEffect(() => {
    const read = () => mediaNow().then(setNp).catch(() => setNp(null));
    read();
    const id = setInterval(read, 500);
    return () => clearInterval(id);
  }, []);
  if (np === undefined) return null;
  return (
    <div className="music-panel">
      {np?.cover ? <img src={np.cover} alt="" /> : <span className="music-panel-art" aria-hidden />}
      <div>
        <b>{np ? np.title : t("Nothing is playing")}</b>
        <small>{np ? np.artist : "Spotify"}</small>
        <small className="music-panel-keys">{np ? (np.playing ? "▶ " : "❚❚ ") : ""}Ctrl+Alt + ← Space →</small>
      </div>
    </div>
  );
}
