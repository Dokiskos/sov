import { useEffect, useState } from "react";

import pkg from "../../package.json";
import { t } from "../i18n";
import type { Page } from "./Rail";

export interface Step {
  /** CSS selector of what the bubble points at; a step whose target isn't there is skipped */
  target: string;
  title: string;
  body: string;
  /** opened first, so the target is on screen */
  page?: Page;
}

export const VERSION: string = pkg.version;
export const SEEN_KEY = "sovereign-seen-version";
/** The last version without the tour: someone who used it gets what's new, not the tour. */
export const BEFORE_TOUR = "1.8.0";

/** The first-run tour: every part of the app once. */
export const TOUR: Step[] = [
  { target: '[data-tour="library"]', page: "library", title: "Library", body: "Every game on this PC, from every store, in one place." },
  { target: '[data-tour="tune"]', page: "tune", title: "FPS Profiles", body: "Tune a game for more FPS while it runs: power plan, priority and background apps." },
  { target: '[data-tour="clips"]', page: "clips", title: "Clips", body: "Save the last seconds of a game with one key, then watch, rename or delete them here." },
  { target: '[data-tour="minigames"]', page: "minigames", title: "Minigames", body: "Quick games inside the app. Chess first: play bots and review your games move by move." },
  { target: ".halves", page: "library", title: "Games and Minecraft", body: "Switch between your games and Minecraft here." },
  { target: '[data-tour="minecraft"]', page: "minecraft", title: "Profiles", body: "Minecraft with mods and modpacks, each in its own profile. SOV is tuned for FPS." },
  { target: '[data-tour="servers"]', page: "servers", title: "Servers", body: "A free Minecraft server on this PC that friends can join." },
  { target: '[data-tour="settings"]', page: "settings", title: "Settings", body: "Updates, Discord status, language and more." },
];

/** What each version added, shown once to those who update to it. */
export const WHATS_NEW: { version: string; steps: Step[] }[] = [
  {
    version: "2.3.0",
    steps: [
      { target: '[data-tour="friends"]', page: "friends", title: "SOV Party", body: "Start a party with friends, talk, and let everyone vote on what to play. The winner gets a lobby." },
      { target: '[data-tour="smooth"]', page: "smooth", title: "Smoothness", body: "Frame generation and upscaling have their own page. They're off until you turn them on; Auto runs them only when your FPS drops below your screen's refresh rate." },
      { target: '[data-tour="minecraft"]', page: "minecraft", title: "Minecraft Sync", body: "Share a profile with friends, and they get the same mods with one click before joining your server." },
      { target: '[data-tour="saves"]', page: "saves", title: "Save backups", body: "SOV backs up your game saves before you play and after you close the game. Restore any backup with one click." },
    ],
  },
  {
    version: "2.2.0",
    steps: [
      { target: '[data-tour="library"]', page: "library", title: "Library", body: "Switch between cards and a compact list in the redesigned library." },
      { target: '[data-tour="settings"]', page: "settings", title: "In-game panel", body: "Chat, share clips and control music in one panel. Assign a shortcut to reopen your last tab." },
      { target: '[data-tour="minecraft"]', page: "minecraft", title: "Minecraft", body: "Preview skins in 3D and apply them to compatible offline Fabric profiles." },
    ],
  },
  {
    version: "2.1.2",
    steps: [
      { target: '[data-tour="settings"]', page: "settings", title: "Shortcuts", body: "In Settings → Shortcuts, remap Social and the media keys, or use the F keys instead." },
      { target: '[data-tour="music"]', page: "music", title: "Music", body: "Reconnect Spotify once to edit playlists and liked songs." },
      { target: '[data-tour="minecraft"]', page: "minecraft", title: "Minecraft", body: "Switch accounts without changing profiles. Missing files download on the first offline launch." },
    ],
  },
  {
    version: "2.1.1",
    steps: [
      { target: '[data-tour="minecraft"]', page: "minecraft", title: "Minecraft profiles", body: "Choose Microsoft or offline play. Save servers, join friends and use the new Modrinth catalog to manage your mods." },
      { target: '[data-tour="minecraft"]', page: "minecraft", title: "Check and share", body: "Check mods for updates and conflicts. Export a profile as a .mrpack file from Settings." },
    ],
  },
  {
    version: "2.1.0",
    steps: [
      { target: '[data-tour="friends"]', page: "friends", title: "Social", body: "Give friends nicknames, search a chat, send GIFs, and add an About me and a banner to your profile. Profiles now show badges." },
      { target: '[data-tour="friends"]', page: "friends", title: "Voice calls", body: "Press 📞 in a chat to call a friend or a group of up to 5, and share your screen. The call keeps going in its own window while you play." },
      { target: '[data-tour="friends"]', page: "friends", title: "In a game", body: "The Social shortcut (Settings → Shortcuts) opens your chats on top of a game. Start a game lobby from + in a chat: friends join, and Start opens the game for everyone in it." },
      { target: '[data-tour="minecraft"]', page: "minecraft", title: "Minecraft", body: "Pick which version of a modpack or a mod to install, and change a mod's version later. You can also play offline with your own name on installed Vanilla and Fabric versions." },
      { target: '[data-tour="music"]', page: "music", title: "Music", body: "Spotify playlists, covers and search load again." },
    ],
  },
  {
    version: "2.0.2",
    steps: [{ target: '[data-tour="music"]', page: "music", title: "Music", body: "Spotify sign-in now opens your default browser instead of File Explorer." }],
  },
  {
    version: "2.0.1",
    steps: [
      { target: '[data-tour="friends"]', page: "friends", title: "Social", body: "Friends is now Social. Click your name at the bottom left: set Idle, Do Not Disturb or Invisible, write a status, choose what friends see, and pick a theme." },
      { target: '[data-tour="friends"]', page: "friends", title: "Chats", body: "Reply to, edit, delete and pin messages, and @mention people. Unread messages start under a red line." },
    ],
  },
  {
    version: "2.0.0",
    steps: [
      { target: ".wordmark", title: "Welcome to SOV", body: "Sovereign Client is now SOV, by Sovereign. Same app, new name, a lot more inside." },
      { target: '[data-tour="music"]', page: "music", title: "Music", body: "Your Spotify in SOV: playlists, liked songs and search, and a playlist that starts with each game. In a game, the music shortcut (Settings → Shortcuts) shows what's playing." },
      { target: '[data-tour="minigames"]', page: "minigames", title: "Minigames", body: "Chess moved here with a new look: a green board, sliding pieces and a game-over card. More games will join it." },
      { target: '[data-tour="clips"]', page: "clips", title: "Clips", body: "A new player for your clips, with cutting and GIFs: trim a clip or turn a moment into a GIF." },
      { target: '[data-tour="friends"]', page: "friends", title: "Friends", body: "Add friends with a code and chat like on Discord: messages, groups, reactions with any emoji, clips, server invites and chess with a friend." },
      { target: '[data-tour="tune"]', page: "tune", title: "FPS Profiles", body: "One profile can now cover all your games at once." },
      { target: ".wrapped-btn", page: "library", title: "SOV Wrapped", body: "Your year in games, with music. Find it at the top of your Library in December and January." },
    ],
  },
  {
    version: "1.9.8",
    steps: [{ target: '[data-tour="servers"]', page: "servers", title: "Servers", body: "Host a Terraria server too, and see what's playing in the top bar." }],
  },
  {
    version: "1.9.7",
    steps: [{ target: '[data-tour="servers"]', page: "servers", title: "Servers", body: "See your players' inventory, ender chest and last death; kick, ban or give effects." }],
  },
  {
    version: "1.9.5",
    steps: [{ target: '[data-tour="clips"]', page: "clips", title: "Clips", body: "Clips can record your microphone too. Turn it on in Settings." }],
  },
  {
    version: "1.9.4",
    steps: [
      { target: '[data-tour="clips"]', page: "clips", title: "Clips", body: "Several clip keys, each with its own length up to 20 minutes, a softer sound, and clips by voice." },
    ],
  },
  {
    // 1.9.1: the lowest version after 1.9.0, so it shows whatever the next release is numbered.
    version: "1.9.1",
    steps: [
      { target: '[data-tour="clips"]', page: "clips", title: "Clips", body: "Save the last seconds of a game with one key, then watch, rename or delete them here." },
    ],
  },
  {
    version: "1.9.0",
    steps: [
      {
        target: '[data-tour="servers"]',
        page: "servers",
        title: "Servers",
        body: "Make your own Minecraft server: Vanilla, Fabric, Forge, NeoForge or Paper, with mods, plugins, datapacks and one-switch voice chat.",
      },
      { target: '[data-tour="minecraft"]', page: "minecraft", title: "Profiles", body: "Profiles open from a grid of cards now. Servers work with Forge and NeoForge profiles too." },
      { target: '[data-tour="settings"]', title: "Discord status", body: "It now shows the Minecraft server or Roblox game you are in." },
    ],
  },
];

function newer(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

/** What to show at start: the tour the first time, then what changed since the version last seen. */
export function stepsToShow(seen: string | null): { steps: Step[]; fresh: boolean } | null {
  if (!seen) return { steps: TOUR, fresh: false };
  const steps = WHATS_NEW.filter((w) => newer(w.version, seen) && !newer(w.version, VERSION)).flatMap((w) => w.steps);
  return steps.length ? { steps, fresh: true } : null;
}

interface Props {
  steps: Step[];
  /** these are new in this version */
  fresh: boolean;
  onOpen: (page: Page) => void;
  onDone: () => void;
}

/** A bubble beside each part of the app in turn, the rest of the window dimmed. */
export function Tour({ steps, fresh, onOpen, onDone }: Props) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = steps[i];

  // Measured every frame while the step is open: the page it opens moves things as it renders.
  // A target that doesn't show within about a second is skipped.
  useEffect(() => {
    if (!step) return onDone();
    if (step.page) onOpen(step.page);
    setRect(null);
    let misses = 0;
    let frame = 0;
    const measure = () => {
      const el = document.querySelector(step.target);
      if (el) {
        const r = el.getBoundingClientRect();
        setRect((old) => (old && old.x === r.x && old.y === r.y && old.width === r.width && old.height === r.height ? old : r));
      } else if (++misses > 60) {
        return setI((n) => n + 1);
      }
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per step
  }, [i]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onDone();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onDone]);

  if (!step || !rect) return null;
  const last = i === steps.length - 1;
  // Beside the target, or under it when the window has no room beside; kept inside the window.
  const beside = rect.right + 14 + 320 <= window.innerWidth - 12;
  const left = beside ? rect.right + 14 : Math.max(12, Math.min(rect.left, window.innerWidth - 332));
  const top = Math.max(12, Math.min(beside ? rect.top : rect.bottom + 12, window.innerHeight - 200));
  return (
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      <div className="tour-ring" style={{ left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8 }} />
      <div className="tour-bubble" style={{ left, top }}>
        <h3 id="tour-title">
          {fresh && <span className="tour-new">{t("New")}</span>}
          {t(step.title)}
        </h3>
        <p>{t(step.body)}</p>
        <div className="tour-actions">
          <span className="tour-count">{`${i + 1} / ${steps.length}`}</span>
          {!last && <button className="btn" onClick={onDone}>{t("Skip")}</button>}
          <button className="btn-primary" autoFocus onClick={() => (last ? onDone() : setI(i + 1))}>
            {last ? t("Got it") : t("Next")}
          </button>
        </div>
      </div>
    </div>
  );
}
