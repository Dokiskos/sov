import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../i18n";

interface Emoji {
  emoji: string;
  name: string;
}
interface Group {
  name: string;
  slug: string;
  emojis: Emoji[];
}

const RECENT_KEY = "sov-recent-emojis";
const recent = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
  } catch {
    return [];
  }
};
/** Remembers what was picked, newest first, up to 24. */
export function rememberEmoji(e: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...recent().filter((x) => x !== e)].slice(0, 24)));
  } catch {
    // storage blocked: no recents
  }
}

let data: Promise<Group[]> | null = null;
/** Every emoji by group (~1900, Unicode's list), loaded the first time the picker opens. */
const load = () => (data ??= import("unicode-emoji-json/data-by-group.json").then((m) => (m.default ?? m) as unknown as Group[]));

/** A popover of (nearly) every emoji: search by name, groups, and the recently used ones. */
export function EmojiPicker({ onPick, onClose, className = "" }: { onPick: (emoji: string) => void; onClose: () => void; className?: string }) {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState("recent");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    load().then(setGroups).catch(() => setGroups([]));
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && onClose();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    setTimeout(() => window.addEventListener("pointerdown", away), 0);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [onClose]);

  const shown = useMemo(() => {
    if (!groups) return [];
    const term = q.trim().toLowerCase();
    if (term) return groups.flatMap((g) => g.emojis).filter((e) => e.name.includes(term)).slice(0, 240);
    if (tab === "recent") return recent().map((emoji) => ({ emoji, name: emoji }));
    return groups.find((g) => g.slug === tab)?.emojis ?? [];
  }, [groups, q, tab]);

  const pick = (e: string) => {
    rememberEmoji(e);
    onPick(e);
  };

  return (
    <div className={`emoji-picker ${className}`} ref={box} role="dialog" aria-label={t("Emoji")}>
      <input className="emoji-search" autoFocus placeholder={t("Search emoji")} aria-label={t("Search emoji")} value={q} onChange={(e) => setQ(e.target.value)} />
      {!q && (
        <div className="emoji-tabs" role="tablist">
          <button role="tab" aria-selected={tab === "recent"} className={tab === "recent" ? "on" : ""} title={t("Recent")} onClick={() => setTab("recent")}>
            🕘
          </button>
          {groups?.map((g) => (
            <button key={g.slug} role="tab" aria-selected={tab === g.slug} className={tab === g.slug ? "on" : ""} title={g.name} onClick={() => setTab(g.slug)}>
              {g.emojis[0]?.emoji}
            </button>
          ))}
        </div>
      )}
      <div className="emoji-grid">
        {!groups && <span className="emoji-empty">{t("Loading…")}</span>}
        {groups && !shown.length && <span className="emoji-empty">{q ? t("No emoji found") : t("Emojis you use show up here")}</span>}
        {shown.map((e) => (
          <button key={e.emoji} title={e.name} aria-label={e.name} onClick={() => pick(e.emoji)}>
            {e.emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
