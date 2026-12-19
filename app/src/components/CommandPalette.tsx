import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Game } from "../api";
import { filterGames } from "../filter";
import { t } from "../i18n";
import type { Page } from "./Rail";
import "./palette.css";

interface Props {
  games: Game[];
  /** The game that is starting or running: another one must not be started on top of it. */
  runningId: string | null;
  onClose: () => void;
  onPage: (page: Page) => void;
  onPlay: (game: Game) => void;
}

/** Lower case, no accents, dotless i = i: "ıstakoz", "Istakoz" and "ISTAKOZ" all match. */
export const fold = (s: string) =>
  s.toLocaleLowerCase("tr").replace(/ı/g, "i").normalize("NFD").replace(/\p{M}/gu, "");

const PAGES: [Page, string][] = [
  ["library", "Library"],
  ["minecraft", "Minecraft"],
  ["servers", "Servers"],
  ["clips", "Clips"],
  ["friends", "Social"],
  ["music", "Music"],
  ["tune", "FPS Profiles"],
  ["smooth", "Smoothness"],
  ["saves", "Save backups"],
  ["minigames", "Minigames"],
  ["settings", "Settings"],
];

interface Entry {
  id: string;
  label: string;
  tag: string;
  disabled?: boolean;
  run: () => void;
}

/** Ctrl+K: finds library games (Enter plays) and pages (Enter opens). */
export function CommandPalette({ games, runningId, onClose, onPage, onPlay }: Props) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus(); // back where the user was
    };
  }, []);

  const entries = useMemo<Entry[]>(() => {
    const q = fold(query.trim());
    const gameList = filterGames(games, "all", "")
      .filter((g) => fold(g.name).includes(q))
      .slice(0, q ? 8 : 5)
      .map<Entry>((g) => ({
        id: `g:${g.id}`,
        label: g.name,
        tag: g.id === runningId ? t("Game running") : t("Play"),
        disabled: runningId !== null,
        run: () => onPlay(g),
      }));
    const pageList = PAGES.filter(([, name]) => fold(t(name)).includes(q) || fold(name).includes(q)).map<Entry>(([page, name]) => ({
      id: `p:${page}`,
      label: t(name),
      tag: t("Open"),
      run: () => onPage(page),
    }));
    return [...gameList, ...pageList];
  }, [games, query, runningId, onPage, onPlay]);

  const at = Math.min(active, entries.length - 1);

  useEffect(() => {
    list.current?.children[at]?.scrollIntoView?.({ block: "nearest" });
  }, [at]);

  function choose(e: Entry | undefined) {
    if (!e || e.disabled) return;
    onClose(); // first, so a second Enter finds the palette gone
    e.run();
  }

  function keys(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (entries.length) setActive((at + (e.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!e.repeat && !e.nativeEvent.isComposing) choose(entries[at]);
    } else if (e.key === "Tab") {
      e.preventDefault(); // the box is the only stop: focus stays inside until it closes
    }
  }

  return (
    <div className="palette-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label={t("Search games and pages")} onKeyDown={keys}>
        <input
          ref={input}
          className="palette-input"
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={entries[at] ? `palette-${entries[at].id}` : undefined}
          aria-label={t("Search games and pages")}
          placeholder={t("Search games and pages")}
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
        />
        <ul ref={list} id="palette-list" role="listbox" className="palette-list" aria-label={t("Search games and pages")}>
          {entries.map((e, i) => (
            <li
              key={e.id}
              id={`palette-${e.id}`}
              role="option"
              aria-selected={i === at}
              aria-disabled={e.disabled || undefined}
              className={`palette-item${i === at ? " on" : ""}`}
              onMouseMove={() => setActive(i)}
              onClick={() => choose(e)}
            >
              <span>{e.label}</span>
              <small>{e.tag}</small>
            </li>
          ))}
        </ul>
        {!entries.length && (
          <p className="palette-empty" role="status">
            {t("No matches")}
          </p>
        )}
      </div>
    </div>
  );
}
