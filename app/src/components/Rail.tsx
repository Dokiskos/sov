import type { ReactNode } from "react";

import { t } from "../i18n";

export type Page = "library" | "tune" | "smooth" | "saves" | "minecraft" | "servers" | "minigames" | "music" | "clips" | "friends" | "settings";
/** The two halves of the app; the top bar switches between them. */
export type Half = "games" | "minecraft";

interface Props {
  active: Page;
  half: Half;
  onNavigate: (page: Page) => void;
  /** a red count on an item (unread messages and requests on Friends) */
  badges?: Partial<Record<Page, number>>;
}

interface Item {
  label: string;
  /** shown under the icon */
  short: string;
  icon: ReactNode;
  page?: Page; // no page = later plan, shown disabled as "(coming soon)"
  half?: Half; // no half = shown in both
}

const ITEMS: Item[] = [
  {
    page: "library",
    half: "games",
    label: t("Library"),
    short: t("Library"),
    icon: (
      <>
        <rect x="4" y="4" width="7" height="7" rx="1.5" />
        <rect x="13" y="4" width="7" height="7" rx="1.5" />
        <rect x="4" y="13" width="7" height="7" rx="1.5" />
        <rect x="13" y="13" width="7" height="7" rx="1.5" />
      </>
    ),
  },
  {
    page: "minecraft",
    half: "minecraft",
    label: t("Profiles"),
    short: t("Profiles"),
    icon: (
      <>
        <path d="M12 3 19.5 7.25v9.5L12 21l-7.5-4.25v-9.5z" />
        <path d="M4.5 7.25 12 11.5l7.5-4.25M12 11.5V21" />
      </>
    ),
  },
  {
    page: "servers",
    half: "minecraft",
    label: t("Servers"),
    short: t("Servers"),
    icon: (
      <>
        <rect x="4" y="4.5" width="16" height="6" rx="1.5" />
        <rect x="4" y="13.5" width="16" height="6" rx="1.5" />
        <path d="M7.5 7.5h.01M7.5 16.5h.01M11 7.5h5M11 16.5h5" />
      </>
    ),
  },
  {
    page: "clips",
    label: t("Clips"),
    short: t("Clips"),
    icon: (
      <>
        <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
        <path d="M10.5 9.5v5l4-2.5z" />
      </>
    ),
  },
  {
    page: "friends",
    label: t("Social"),
    short: t("Social"),
    icon: (
      <>
        <circle cx="9" cy="8.5" r="3.5" />
        <path d="M3 19.5c.7-3.2 3.1-5 6-5s5.3 1.8 6 5" />
        <path d="M15.5 5.3a3.4 3.4 0 0 1 0 6.4M17.5 14.8c1.7.7 2.9 2.3 3.4 4.7" />
      </>
    ),
  },
  {
    page: "music",
    half: "games",
    label: t("Music"),
    short: t("Music"),
    icon: (
      <>
        <path d="M9 18V5l11-2v13" />
        <circle cx="6.5" cy="18" r="2.5" />
        <circle cx="17.5" cy="16" r="2.5" />
      </>
    ),
  },
  {
    page: "tune",
    label: t("FPS Profiles"),
    short: t("FPS"),
    half: "games",
    icon: (
      <>
        <path d="M4.5 17.5a8.5 8.5 0 1 1 15 0" />
        <path d="M12 14.5 15.5 9.5" />
        <circle cx="12" cy="14.5" r="1.2" />
      </>
    ),
  },
  {
    page: "saves",
    label: t("Save backups"),
    short: t("Saves"),
    half: "games",
    icon: (
      <>
        <path d="M5 4h11l3 3v13H5z" />
        <path d="M8 4v5h7V4M8 20v-6h8v6" />
      </>
    ),
  },
  {
    page: "minigames",
    half: "games",
    label: t("Minigames"),
    short: t("Minigames"),
    icon: (
      <>
        <path d="M7 8h10a4 4 0 0 1 4 4v1.5a3.5 3.5 0 0 1-6.2 2.2L13.5 14h-3l-1.3 1.7A3.5 3.5 0 0 1 3 13.5V12a4 4 0 0 1 4-4z" />
        <path d="M7.5 10.5v3M6 12h3M15.5 11.5h.01M17.5 12.5h.01" />
      </>
    ),
  },
  {
    page: "smooth",
    label: t("Smoothness (Frame Generation)"),
    short: t("Smooth"),
    half: "games",
    icon: (
      <>
        <rect x="3.5" y="8.5" width="11" height="11" rx="1.5" />
        <path d="M8 5h9.5a1.5 1.5 0 0 1 1.5 1.5V16" />
        <path d="M11.5 2.5h7a3 3 0 0 1 3 3v7" />
      </>
    ),
  },
  {
    page: "settings",
    label: t("Settings"),
    short: t("Settings"),
    icon: (
      <>
        <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1" />
        <circle cx="15" cy="7" r="2" />
        <circle cx="9" cy="12" r="2" />
        <circle cx="17" cy="17" r="2" />
      </>
    ),
  },
];

export function Rail({ active, half, onNavigate, badges = {} }: Props) {
  const items = ITEMS.filter((i) => !i.half || i.half === half || i.page === "minecraft");
  return (
    <nav className="rail halves" aria-label={t("Mode")} data-tauri-drag-region>
      {half === "minecraft" && <button className="ri" onClick={() => onNavigate("library")}>{t("Games")}</button>}
      {items.map(({ page, label, short, icon }) => {
        const primary = page && ["library", "minecraft", "clips", "friends", "music", "servers"].includes(page);
        if (page === "minecraft" && half === "games") label = short = "Minecraft";
        const name = page ? label : t("{label} (coming soon)", { label });
        const on = page === active;
        return (
          <button
            key={label}
            className={`ri${on ? " on" : ""}${primary ? "" : " compact"}`}
            title={name}
            aria-label={name}
            data-tour={page}
            aria-current={on ? "page" : undefined}
            disabled={!page}
            aria-disabled={page ? undefined : "true"}
            onClick={() => page && onNavigate(page)}
          >
            <svg viewBox="0 0 24 24" aria-hidden>{icon}</svg>
            {!!(page && badges[page]) && <i className="ri-badge" aria-label={t("{n} new", { n: badges[page]! })}>{badges[page]! > 99 ? "99+" : badges[page]}</i>}
            <span className="ri-label" aria-hidden>{short}</span>
          </button>
        );
      })}
    </nav>
  );
}
