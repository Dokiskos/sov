import { useEffect, useState } from "react";
import { mediaControl, mediaNow, type MediaAction, type NowPlayingInfo } from "../api";
import { t } from "../i18n";

/** What Spotify (or another player) is playing, with its buttons; hidden when nothing plays. */
export function NowPlaying({ expanded = false }: { expanded?: boolean }) {
  const [failed, setFailed] = useState(false);
  const [np, setNp] = useState<NowPlayingInfo | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => mediaNow().then((n) => { if (live) { setNp(n); setFailed(false); } }).catch(() => live && setFailed(true));
    read();
    const timer = setInterval(read, 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  if (!np || failed) return expanded ? <p className="dc-empty">{failed ? t("Playback unavailable") : t("Nothing is playing")}</p> : null;
  const act = (a: MediaAction) => mediaControl(a).then(() => mediaNow().then(setNp)).catch(() => setFailed(true));
  return (
    <div className="now-playing" role="group" aria-label={t("Now playing")}>
      {expanded && <small className="ov-source">{np.app}</small>}
      {np.cover ? <img src={np.cover} alt="" /> : <span className="np-cover" aria-hidden />}
      <span className="np-text" title={`${np.title} — ${np.artist}`}>
        <b>{np.title}</b>
        <small>{np.artist}</small>
      </span>
      <button className="np-btn" aria-label={t("Previous")} onClick={() => act("previous")}>
        <svg viewBox="0 0 24 24" aria-hidden><path d="M6 5v14M19 5 9 12l10 7z" /></svg>
      </button>
      <button className="np-btn" aria-label={np.playing ? t("Pause") : t("Play")} onClick={() => act("toggle")}>
        <svg viewBox="0 0 24 24" aria-hidden><path d={np.playing ? "M8 5v14M16 5v14" : "M7 5l12 7-12 7z"} /></svg>
      </button>
      <button className="np-btn" aria-label={t("Next")} onClick={() => act("next")}>
        <svg viewBox="0 0 24 24" aria-hidden><path d="M18 5v14M5 5l10 7-10 7z" /></svg>
      </button>
    </div>
  );
}
