import { useCallback, useEffect, useRef, useState } from "react";
import {
  spotifyControl,
  spotifyDevices,
  spotifyLibraryHas,
  spotifyLibrarySet,
  spotifyLink,
  spotifyPlay,
  spotifyPlayback,
  spotifyPlaylistAdd,
  spotifyPlaylistRemove,
  spotifyPlaylists,
  spotifySearch,
  spotifySetGamePlaylist,
  spotifySetLegacy,
  spotifyStatus,
  spotifyTracks,
  spotifyUnlink,
  type Game,
  type SpDevice,
  type SpotifyStatus,
  type SpPage,
  type SpPlayback,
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
  const [rev, setRev] = useState(0); // bumped to reload the playlists
  const [songRev, setSongRev] = useState(0); // bumped to reload the songs (a change keeps the playlists, and the one selected, as they are)
  const [devices, setDevices] = useState<SpDevice[]>([]);
  // A manually chosen device that goes offline stays selected until the user switches.
  const [selected, setSelected] = useState<string | null>(null);
  const device = selected ?? (st?.legacy ? "" : "sov");
  const [retry, setRetry] = useState<{ message: string; context: string | null; track: string | null } | null>(null);
  const [now, setNow] = useState<SpPlayback | null>(null);
  const [liked, setLiked] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const starts = useRef(false); // blocks a second click before the first re-renders
  const epoch = useRef(0); // bumped on connect and disconnect: late answers of the old account are dropped
  const loadLists = useCallback((offset: number) => spotifyPlaylists(offset), [rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const { items: lists, footer: listFooter } = useSpotifyPage(st?.linked ? loadLists : null);
  const loadSongs = useCallback((offset: number) => query ? spotifySearch(query, offset) : spotifyTracks(sel, offset), [query, sel, songRev]); // eslint-disable-line react-hooks/exhaustive-deps
  const { items: tracks, footer: trackFooter } = useSpotifyPage(st?.linked ? loadSongs : null);
  const linked = !!st?.linked;

  useEffect(() => {
    spotifyStatus().then(setSt).catch((e) => notify(t(String(e))));
  }, [notify]);

  const poll = useCallback(() => {
    const e = epoch.current;
    return spotifyPlayback().then((n) => { if (e === epoch.current) setNow(n); }).catch(() => {});
  }, []);
  const refreshDevices = useCallback(() => {
    const e = epoch.current;
    spotifyDevices().then((d) => { if (e === epoch.current) setDevices(d); }).catch((err) => notify(t(String(err))));
    poll();
  }, [notify, poll]);
  useEffect(() => {
    if (!linked) return;
    refreshDevices();
    const timer = setInterval(() => { if (!document.hidden) poll(); }, 5000);
    return () => clearInterval(timer);
  }, [linked, refreshDevices, poll]);

  // Which songs on screen are liked (the heart), 40 at a time.
  useEffect(() => {
    if (!linked) return;
    const need = [...new Set(tracks.map((x) => x.uri))].filter((u) => !(u in liked)).slice(0, 40);
    if (!need.length) return;
    let active = true;
    spotifyLibraryHas(need).then((r) => {
      if (active) setLiked((p) => ({ ...p, ...Object.fromEntries(need.map((u, i) => [u, !!r[i]])) }));
    }).catch(() => {});
    return () => { active = false; };
  }, [tracks, linked, liked]);

  // A new or ended connection starts clean: nothing of the previous account's songs, devices or choice stays.
  function reset() {
    epoch.current++;
    setSel(LIKED);
    setQ("");
    setLiked({});
    setDevices([]);
    setSelected(null);
    setRetry(null);
    setNow(null);
    setAdding(null);
    setRemoving(null);
    setRev((r) => r + 1);
    setSongRev((r) => r + 1);
  }
  async function link() {
    setBusy(true);
    try {
      const next = await spotifyLink();
      reset();
      setSt(next);
    } catch (e) {
      notify(t(String(e)));
    } finally {
      setBusy(false);
    }
  }
  async function choose(next: string) {
    if (starts.current || busy) return;
    setRetry(null);
    const e = epoch.current;
    setBusy(true);
    try {
      const legacy = next === "";
      if (legacy !== !!st?.legacy) {
        await spotifySetLegacy(legacy);
        if (e !== epoch.current) return;
        setSt((state) => state && { ...state, legacy });
      }
      setSelected(next);
    } catch (error) {
      notify(t(String(error)));
    } finally {
      setBusy(false);
    }
  }
  async function play(context: string | null, track: string | null) {
    if (starts.current || busy) return;
    if (device === "sov" && st?.can_stream === false) {
      notify(t("Reconnect Spotify to play inside SOV"));
      return;
    }
    const e = epoch.current;
    starts.current = true;
    setStarting(true);
    setRetry(null);
    try {
      await spotifyPlay(context, track, device || null);
      if (e !== epoch.current) return;
      poll();
      setTimeout(() => { if (e === epoch.current) poll(); }, 1500);
    } catch (error) {
      if (e === epoch.current) setRetry({ message: String(error), context, track });
    } finally {
      starts.current = false;
      setStarting(false);
    }
  }
  const control = (action: "pause" | "resume" | "next" | "previous") => spotifyControl(action).then(() => {
    if (action === "pause" || action === "resume") setNow((n) => n && { ...n, playing: action === "resume" });
    setTimeout(poll, 600);
  }).catch((e) => notify(t(String(e))));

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
          <small>{t("In a game, your music shortcuts (Settings → Shortcuts) show what's playing and change it (no account needed).")}</small>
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

  const canEdit = !!st.can_edit;
  const editable = lists.filter((l) => l.editable);
  const canRemove = canEdit && !query && !!current?.editable;
  async function change(job: Promise<unknown>, done: string, reload = false) {
    try {
      await job;
      notify(t(done));
      if (reload) setSongRev((r) => r + 1);
    } catch (e) {
      notify(t(String(e)));
    }
  }
  function addTo(listId: string, listName: string, uri: string) {
    setAdding(null);
    if (current?.id === listId && !query && tracks.some((x) => x.uri === uri)) return notify(t("Already in this playlist"));
    return change(spotifyPlaylistAdd(listId, uri), `${t("Added to")} ${listName}`, true);
  }
  async function toggleLike(uri: string) {
    const next = !liked[uri];
    try {
      await spotifyLibrarySet(uri, next);
      setLiked((p) => ({ ...p, [uri]: next }));
      if (!next && sel === LIKED && !query) setSongRev((r) => r + 1);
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
          <button className="link" disabled={busy} onClick={() => spotifyUnlink().then(() => {
            reset();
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
        {(!canEdit || (device === "sov" && st.can_stream === false)) && (
          <div className="music-banner">
            <span>{t(device === "sov" && st.can_stream === false ? "Reconnect Spotify to play inside SOV" : "Reconnect Spotify to add or remove songs.")}</span>
            <button className="btn" disabled={busy} onClick={link}>{busy ? t("Waiting for Spotify…") : t("Reconnect Spotify")}</button>
          </div>
        )}
        {retry && (
          <div className="music-banner" role="alert">
            <span>{t(retry.message)}</span>
            {retry.message === "Reconnect Spotify to continue"
              ? <button className="btn" disabled={busy} onClick={link}>{t("Reconnect Spotify")}</button>
              : <button className="btn" disabled={busy} onClick={() => play(retry.context, retry.track)}>{t("Retry")}</button>}
          </div>
        )}
        <div className="music-bar">
          <input className="search music-search" type="search" placeholder={t("Search songs")} aria-label={t("Search songs")} value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn" onClick={() => (setRev((r) => r + 1), setSongRev((r) => r + 1))}>{t("Refresh")}</button>
        </div>
        {!query && (
          <header className="music-head">
            {current?.image ? <img src={current.image} alt="" /> : <span className="music-head-art liked" aria-hidden>{current ? "♫" : "♥"}</span>}
            <div>
              <small>{current ? t("Playlist") : t("Collection")}</small>
              <h2>{current?.name ?? t("Liked songs")}</h2>
              <div className="music-actions">
                {current && (
                  <button className="music-play" aria-label={t("Play")} disabled={starting} onClick={() => play(current.uri, null)}>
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
            <li key={`${tr.uri}-${i}`} className="music-row">
              <button className="music-track" disabled={starting} onClick={() => play(current && !query ? current.uri : null, tr.uri)}>
                <span className="music-no">{i + 1}</span>
                {tr.image ? <img src={tr.image} alt="" /> : <span className="music-li-art" aria-hidden />}
                <span className="music-tt">
                  <b>{tr.name}</b>
                  <small>{tr.artists}</small>
                </span>
                <span className="music-album">{tr.album}</span>
                <span className="music-dur">{mmss(tr.ms)}</span>
              </button>
              {canEdit && (
                <div className="music-acts">
                  <button className={`music-icon${liked[tr.uri] ? " on" : ""}`} aria-pressed={!!liked[tr.uri]} aria-label={t(liked[tr.uri] ? "Remove from liked songs" : "Add to liked songs")} onClick={() => toggleLike(tr.uri)}>{liked[tr.uri] ? "♥" : "♡"}</button>
                  <button className="music-icon" aria-label={t("Add to playlist")} aria-expanded={adding === tr.uri} onClick={() => setAdding(adding === tr.uri ? null : tr.uri)}>+</button>
                  {canRemove && <button className="music-icon" aria-label={t("Remove from playlist")} onClick={() => setRemoving(tr.uri)}>−</button>}
                </div>
              )}
              {adding === tr.uri && (
                <div className="music-pick" role="menu" aria-label={t("Add to playlist")}>
                  {editable.length === 0 && <span className="music-empty">{t("No playlists you can edit")}</span>}
                  {editable.map((l) => <button key={l.id} role="menuitem" onClick={() => addTo(l.id, l.name, tr.uri)}>{l.name}</button>)}
                </div>
              )}
              {removing === tr.uri && current && (
                <div className="music-confirm" role="alertdialog" aria-label={t("Remove from playlist")}>
                  <span>{t("Remove this song from the playlist? Every copy of it in this playlist is removed.")}</span>
                  <button className="btn" onClick={() => { setRemoving(null); change(spotifyPlaylistRemove(current.id, tr.uri), "Removed from the playlist", true); }}>{t("Remove")}</button>
                  <button className="btn" onClick={() => setRemoving(null)}>{t("Cancel")}</button>
                </div>
              )}
            </li>
          ))}
          {trackFooter && <li className="music-empty">{trackFooter}</li>}
        </ol>
      </div>
      <footer className="music-now" aria-label={t("Now playing")}>
        {now?.track?.image ? <img src={now.track.image} alt="" /> : <span className="music-li-art" aria-hidden />}
        <span className="music-tt">
          <b>{now?.track?.name ?? t("Nothing playing")}</b>
          <small role="status">{starting ? t("Starting…") : now?.track ? now.track.artists : t("Pick a song to start")}</small>
        </span>
        <div className="music-ctl">
          <button className="music-icon" aria-label={t("Previous")} onClick={() => control("previous")}>⏮</button>
          <button className="music-icon big" aria-label={t(now?.playing ? "Pause" : "Resume")} onClick={() => control(now?.playing ? "pause" : "resume")}>{now?.playing ? "⏸" : "▶"}</button>
          <button className="music-icon" aria-label={t("Next")} onClick={() => control("next")}>⏭</button>
        </div>
        <label className="music-with">
          <span>{t("Device")}</span>
          <select className="input" aria-label={t("Playback device")} value={device} disabled={starting || busy} onChange={(e) => choose(e.target.value)}>
            <option value="sov">{t("This device (SOV)")}</option>
            <option value="">{t("Spotify app (automatic)")}</option>
            {device && device !== "sov" && !devices.some((d) => d.id === device) && <option value={device} disabled>{t("Unavailable device")}</option>}
            {devices.map((d) => <option key={d.id} value={d.id} disabled={d.restricted}>{d.name}{d.restricted ? ` (${t("restricted")})` : ""}</option>)}
          </select>
        </label>
        <button className="btn" onClick={refreshDevices}>{t("Refresh devices")}</button>
      </footer>
    </section>
  );
}
