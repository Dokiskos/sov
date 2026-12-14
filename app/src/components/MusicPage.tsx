import { useCallback, useEffect, useState } from "react";
import {
  spotifyLink,
  spotifyPlay,
  spotifyPlaylists,
  spotifySearch,
  spotifySetGamePlaylist,
  spotifyStatus,
  spotifyTracks,
  spotifyUnlink,
  type Game,
  type SpotifyStatus,
  type SpPage,
} from "../api";
import { t } from "../i18n";
import type { Notify } from "./Toast";
import { useDebounced } from "./minecraft/ModsPanel";

const LIKED = "liked";
const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
const LOGO = "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.6 14.4a.6.6 0 0 1-.9.2c-2.4-1.5-5.4-1.8-9-1a.6.6 0 1 1-.3-1.2c3.9-.9 7.2-.5 9.9 1.1.3.2.4.6.3.9zm1.2-2.7a.8.8 0 0 1-1 .3c-2.7-1.7-6.9-2.2-10.2-1.2a.8.8 0 1 1-.4-1.5c3.7-1.1 8.3-.6 11.4 1.4.3.2.4.7.2 1zm.1-2.8C14.6 9 9.2 8.8 6.1 9.7a.9.9 0 1 1-.5-1.8c3.6-1.1 9.5-.9 13.3 1.4a.9.9 0 0 1-1 1.6z";

function useSpotifyPage<T>(load: ((offset: number) => Promise<SpPage<T>>) | null) {
  const [page, setPage] = useState<SpPage<T>>({ items: [], next: null });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [request, setRequest] = useState<{ load: typeof load; offset: number } | null>(null);

  useEffect(() => {
    const offset = request?.load === load ? request.offset : 0;
    if (!offset) setPage({ items: [], next: null });
    if (!load) {
      setRequest(null);
      return;
    }
    let active = true;
    setPending(true);
    setError("");
    load(offset).then((result) => {
      if (active) setPage((prev) => offset ? { ...result, items: [...prev.items, ...result.items] } : result);
    }).catch((e) => {
      if (active) setError(t(String(e)));
    }).finally(() => {
      if (active) setPending(false);
    });
    return () => { active = false; };
  }, [load, request]);

  const footer = pending ? t("Loading…") : error || page.next !== null ? (
    <>
      {error && <p role="alert">{error}</p>}
      <button className="btn" onClick={() => setRequest({ load, offset: page.next ?? 0 })}>{t(error ? "Retry" : "Load more")}</button>
    </>
  ) : null;
  return { items: page.items, footer };
}

/** Spotify inside SOV: the player's playlists, liked songs and search; a playlist can start with a game. */
export function MusicPage({ games, notify }: { games: Game[]; notify: Notify }) {
  const [st, setSt] = useState<SpotifyStatus | null>(null);
  const [sel, setSel] = useState<string>(LIKED);
  const [q, setQ] = useState("");
  const debounced = useDebounced(q.trim(), 350);
  const query = q.trim() ? debounced : "";
  const [busy, setBusy] = useState(false);
  const { items: lists, footer: listFooter } = useSpotifyPage(st?.linked ? spotifyPlaylists : null);
  const loadSongs = useCallback((offset: number) => query ? spotifySearch(query, offset) : spotifyTracks(sel, offset), [query, sel]);
  const { items: tracks, footer: trackFooter } = useSpotifyPage(st?.linked ? loadSongs : null);

  useEffect(() => {
    spotifyStatus().then(setSt).catch((e) => notify(t(String(e))));
  }, [notify]);

  async function link() {
    setBusy(true);
    try {
      setSt(await spotifyLink());
    } catch (e) {
      notify(t(String(e)));
    } finally {
      setBusy(false);
    }
  }
  const play = (context: string | null, track: string | null) => spotifyPlay(context, track).catch((e) => notify(t(String(e))));

  if (!st) return null;
  if (!st.linked) {
    return (
      <section className="settings music">
        <h1>{t("Music")}</h1>
        <div className="music-connect">
          <svg viewBox="0 0 24 24" aria-hidden className="music-logo"><path d={LOGO} /></svg>
          <h2>{t("Your Spotify, inside SOV")}</h2>
          <p>{t("Your playlists and liked songs, search, and a playlist that starts with each game.")}</p>
          <button className="btn-primary music-go" disabled={busy} onClick={link}>{busy ? t("Waiting for Spotify…") : t("Connect Spotify")}</button>
          <small>{t("Spotify asks you to approve in the browser; SOV never sees your password. Playing from SOV needs Spotify Premium.")}</small>
          <small>{t("In a game: Ctrl+Alt+M shows what's playing, Ctrl+Alt+← / Space / → change it (no account needed).")}</small>
        </div>
      </section>
    );
  }

  const current = sel === LIKED ? null : lists.find((l) => l.id === sel) ?? null;
  const gameFor = current ? Object.entries(st.games).find(([, u]) => u === current.uri)?.[0] ?? "" : "";
  async function setGame(game: string) {
    if (!current) return;
    try {
      if (gameFor) await spotifySetGamePlaylist(gameFor, null);
      if (game) await spotifySetGamePlaylist(game, current.uri);
      setSt(await spotifyStatus());
    } catch (e) {
      notify(t(String(e)));
    }
  }

  return (
    <section className="music-page">
      <aside className="music-side">
        <div className="music-me">
          <svg viewBox="0 0 24 24" aria-hidden className="music-logo"><path d={LOGO} /></svg>
          <span>{st.name ?? "Spotify"}</span>
          <button className="link" onClick={() => spotifyUnlink().then(() => {
            setSel(LIKED);
            setQ("");
            setSt({ ...st, linked: false });
          }).catch((e) => notify(t(String(e))))}>{t("Disconnect")}</button>
        </div>
        <button className={`music-li${sel === LIKED && !query ? " on" : ""}`} onClick={() => (setSel(LIKED), setQ(""))}>
          <span className="music-li-art liked" aria-hidden>♥</span>
          <span>{t("Liked songs")}</span>
        </button>
        {lists.map((l) => (
          <button key={l.id} className={`music-li${sel === l.id && !query ? " on" : ""}`} onClick={() => (setSel(l.id), setQ(""))}>
            {l.image ? <img src={l.image} alt="" className="music-li-art" /> : <span className="music-li-art" aria-hidden />}
            <span>
              {l.name}
              {Object.values(st.games).includes(l.uri) && <i className="music-game-dot" title={t("Starts with a game")}>●</i>}
            </span>
          </button>
        ))}
        {listFooter && <div className="music-empty">{listFooter}</div>}
      </aside>
      <div className="music-main">
        <input className="search music-search" type="search" placeholder={t("Search songs")} aria-label={t("Search songs")} value={q} onChange={(e) => setQ(e.target.value)} />
        {!query && (
          <header className="music-head">
            {current?.image ? <img src={current.image} alt="" /> : <span className="music-head-art liked" aria-hidden>{current ? "♫" : "♥"}</span>}
            <div>
              <small>{current ? t("Playlist") : t("Collection")}</small>
              <h2>{current?.name ?? t("Liked songs")}</h2>
              <div className="music-actions">
                {current && (
                  <button className="music-play" aria-label={t("Play")} onClick={() => play(current.uri, null)}>
                    <svg viewBox="0 0 24 24" aria-hidden><path d="M8 5.5v13l10.5-6.5z" /></svg>
                  </button>
                )}
                {current && (
                  <label className="music-with">
                    <span>{t("Start with")}</span>
                    <select className="input" value={gameFor} onChange={(e) => setGame(e.target.value)}>
                      <option value="">{t("No game")}</option>
                      {games.map((g) => (
                        <option key={g.id} value={g.id}>{g.name}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            </div>
          </header>
        )}
        <ol className="music-tracks" aria-label={t("Songs")}>
          {!trackFooter && tracks.length === 0 && <li className="music-empty">{t("Nothing here")}</li>}
          {tracks.map((tr, i) => (
            <li key={`${tr.uri}-${i}`}>
              <button className="music-track" onClick={() => play(current && !query ? current.uri : null, tr.uri)}>
                <span className="music-no">{i + 1}</span>
                {tr.image ? <img src={tr.image} alt="" /> : <span className="music-li-art" aria-hidden />}
                <span className="music-tt">
                  <b>{tr.name}</b>
                  <small>{tr.artists}</small>
                </span>
                <span className="music-album">{tr.album}</span>
                <span className="music-dur">{mmss(tr.ms)}</span>
              </button>
            </li>
          ))}
          {trackFooter && <li className="music-empty">{trackFooter}</li>}
        </ol>
      </div>
    </section>
  );
}
