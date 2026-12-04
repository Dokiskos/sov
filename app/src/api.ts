import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

export type Source =
  | "steam" | "epic" | "gog" | "riot" | "minecraft" | "roblox" | "ubisoft" | "ea" | "battlenet" | "xbox" | "manual";

export interface Game {
  id: string;
  name: string;
  source: Source;
  install_dir: string;
  launch: { kind: "uri"; uri: string } | { kind: "exe"; path: string; args: string[] };
  /** `accent` is the "#rrggbb" dominant color of the art, computed in the background. */
  art: { hero: string | null; logo: string | null; card: string | null; accent: string | null };
}

/** Payload of the "library-updated" event; `scanning` stays true until the scan's art fill ends. */
export interface LibraryUpdate {
  games: Game[];
  scanning: boolean;
}

export interface Settings {
  sgdb_api_key: string | null;
  hide_on_launch: boolean;
  restore_on_exit: boolean;
}

export const SOURCE_LABEL: Record<Source, string> = {
  steam: "Steam",
  epic: "Epic",
  gog: "GOG",
  riot: "Riot",
  minecraft: "Minecraft",
  roblox: "Roblox",
  ubisoft: "Ubisoft",
  ea: "EA",
  battlenet: "Battle.net",
  xbox: "Xbox",
  manual: "Elle eklendi",
};

/** The watched game (if any) and the last launched one; survives the window being recreated. */
export interface GameStatus {
  running: string | null;
  last_played: string | null;
}

/** Payload of "game-ended": `end` is "Exited" or "NeverStarted". */
export interface GameEnded {
  id: string;
  end: string;
}

export interface Profile {
  name: string;
  avatar: string | null;
  source: "steam" | "windows";
}

export const getProfile = () => invoke<Profile>("get_profile");
export const listGames = () => invoke<Game[]>("list_games");
export const rescan = () => invoke<Game[]>("rescan");
export const launchGame = (id: string) => invoke<void>("launch_game", { id });
export const gameStatus = () => invoke<GameStatus>("game_status");
export const openFolder = (id: string) => invoke<void>("open_folder", { id });
export const addManualGame = (exePath: string) => invoke<Game>("add_manual_game", { exePath });
export const setArtOverride = (id: string, hero: string | null, logo: string | null) =>
  invoke<void>("set_art_override", { id, hero, logo });
export const getSettings = () => invoke<Settings>("get_settings");
export const setSettings = (settings: Settings) => invoke<void>("set_settings", { settings });

export const artSrc = (path: string | null) => (path ? convertFileSrc(path) : null);

/** Opens a single-file picker; resolves to null when the user cancels. */
export const pickFile = (name: string, extensions: string[]) =>
  open({ multiple: false, directory: false, filters: [{ name, extensions }] });
export const pickExe = () => pickFile("Uygulama", ["exe"]);
export const pickImage = () => pickFile("Görsel", ["png", "jpg", "jpeg", "webp"]);
