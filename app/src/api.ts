import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { desktopDir, downloadDir, pictureDir } from "@tauri-apps/api/path";
import { ask, open } from "@tauri-apps/plugin-dialog";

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
  /** "aurora" | "sunset" | "sakura"; anything else shows as eclipse. */
  theme: string;
  auto_update: boolean;
  discord_rpc: boolean;
  start_with_windows: boolean;
  close_to_tray: boolean;
  clips: ClipSettings;
  hotkeys: HotKeys;
}

/** System-wide hotkeys, as accelerators ("Ctrl+Alt+S", "F2"). */
export interface HotKeys {
  panel?: string;
  social: string;
  show: string;
  toggle: string;
  previous: string;
  next: string;
  /** turns the smoothness engine on or off for the running game; "" means unbound */
  frame?: string;
}

export interface ClipKey {
  /** e.g. "F8" or "Alt+F10" */
  hotkey: string;
  seconds: number;
}

export interface ClipSettings {
  smart?: boolean;
  enabled: boolean;
  /** each saves its own length; the buffer keeps the longest */
  keys: ClipKey[];
  quality: "low" | "medium" | "high";
  /** "games": launched from Sovereign; "screen": always; "app": while `app` runs */
  source: "games" | "screen" | "app";
  app: string | null;
  /** null: Videos\SOV */
  dir: string | null;
  /** chime when a clip is saved, at volume 0–100 */
  sound: boolean;
  volume: number;
  /** listen to the microphone (on this PC only) for `phrases` while recording */
  voice: boolean;
  phrases: { phrase: string; seconds: number }[];
  /** mix the default microphone into the clips' sound */
  mic: boolean;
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
  manual: "Added manually",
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
export const openLogs = () => invoke<void>("open_logs");
export type Priority = "normal" | "above_normal" | "high";
export interface TuneProfile {
  power_plan: boolean;
  priority: Priority;
  fso_off: boolean;
  ram_saver: boolean;
  gpu_high: boolean;
  windowed_opt: boolean;
  max_refresh: boolean;
  game_dvr_off: boolean;
  mouse_accel_off: boolean;
  wifi_power_off: boolean;
  last_exe: string | null;
}
export interface PingResult { samples: number[]; lost: number }
export const pingTest = (host: string) => invoke<PingResult>("ping_test", { host });

export interface WorldBackup { file: string; time: number; size: number; auto: boolean }
/** `icon`: a validated `data:image/png` URL, else null. */
export interface World { folder: string; last_played: number | null; size: number; icon: string | null; backups: WorldBackup[] }
export const mcWorlds = (id: string) => invoke<World[]>("mc_worlds", { id });
export const mcWorldBackup = (id: string, folder: string) => invoke<void>("mc_world_backup", { id, folder });
export const mcWorldRestore = (id: string, folder: string, file: string, auto = false) =>
  invoke<void>("mc_world_restore", { id, folder, file, auto });
/** Backs up the profile's changed worlds before a launch; resolves with the folders backed up. */
export const mcAutoBackup = (id: string) => invoke<string[]>("mc_auto_backup", { id });

export interface ServerSettings {
  level: string;
  difficulty: string;
  gamemode: string;
  pvp: boolean;
  motd: string;
  max_players: number;
  view_distance: number;
  simulation_distance: number;
  hardcore: boolean;
  allow_flight: boolean;
  whitelist: boolean;
  spawn_protection: number;
  allow_nether: boolean;
  command_blocks: boolean;
  seed: string;
  cracked: boolean;
}
export interface ServerView { running: boolean; starting: boolean; address: string | null; address_error?: string | null; log: string[]; eula: boolean; busy: boolean; settings: ServerSettings; total_mb: number; playit: boolean; voice: boolean; dpi_tool?: string | null }
/** Opens playit.gg to approve this PC and waits for it (up to 10 minutes). */
export const playitLink = () => invoke<void>("playit_link");
export const mcServerStatus = (id: string) => invoke<ServerView>("mc_server_status", { id });
export const mcServerStart = (id: string, accept: boolean, settings: ServerSettings, world: string | null, ramMb: number | null, voice: boolean) =>
  invoke<void>("mc_server_start", { id, accept, settings, world, ramMb, voice });
export const mcServerCommand = (id: string, line: string) => invoke<void>("mc_server_command", { id, line });
export interface McItem { slot: number; id: string; count: number }
export interface McPlayer {
  uuid: string;
  name: string | null;
  health: number;
  pos: [number, number, number];
  dimension: string;
  /** 0 survival, 1 creative, 2 adventure, 3 spectator */
  game_mode: number;
  play_secs: number;
  last_death: { dimension: string; pos: [number, number, number] } | null;
  secs_since_death: number | null;
  inventory: McItem[];
  ender_chest: McItem[];
}
export type PlayerAction = "kick" | "ban" | "ban-ip" | "pardon" | "effect";
export const mcServerBannedIps = (id: string) => invoke<string[]>("mc_server_banned_ips", { id });
export const mcServerPardonIp = (id: string, ip: string) => invoke<void>("mc_server_pardon_ip", { id, ip });
export const mcServerPlayers = (id: string) => invoke<McPlayer[]>("mc_server_players", { id });
export const mcServerPlayerAction = (id: string, action: PlayerAction, name: string, effect?: string, seconds?: number, level?: number) =>
  invoke<void>("mc_server_player_action", { id, action, name, effect, seconds, level });
export type ServerKind = "vanilla" | "fabric" | "forge" | "neo_forge" | "paper";
export type ServerContent = "mod" | "plugin" | "datapack";
export interface ServerMeta { id: string; name: string; mc: string; kind: ServerKind; created: number }
export const mcServers = () => invoke<ServerMeta[]>("mc_servers");
export const mcServerVersions = () => invoke<string[]>("mc_server_versions");
export const mcServerCreate = (name: string, mc: string, kind: ServerKind) => invoke<ServerMeta>("mc_server_create", { name, mc, kind });
export const mcServerDelete = (id: string) => invoke<void>("mc_server_delete", { id });
export const mcServerContent = (id: string, content: ServerContent) => invoke<string[]>("mc_server_content", { id, content });
export const mcServerSearch = (id: string, content: ServerContent, query: string, offset: number, filters?: CatalogFilters) =>
  invoke<ModHit[]>("mc_server_search", { id, content, query, offset, filters });
export const mcServerAdd = (id: string, content: ServerContent, projectId: string) => invoke<string[]>("mc_server_add", { id, content, projectId });
export const mcServerAddFile = (id: string, content: ServerContent, path: string) => invoke<string[]>("mc_server_add_file", { id, content, path });
export const mcServerRemoveContent = (id: string, content: ServerContent, name: string) =>
  invoke<string[]>("mc_server_remove_content", { id, content, name });
export const mcServerOpenFolder = (id: string) => invoke<void>("mc_server_open_folder", { id });
export const mcServerNewAddress = (id: string) => invoke<string>("mc_server_new_address", { id });
export const mcServerStop = (id: string) => invoke<void>("mc_server_stop", { id });

/** One Stockfish line: first move (UCI) and score for the side to move. */
export interface EngineLine { mv: string; cp: number | null; mate: number | null }
export const chessEngineReady = () => invoke<boolean>("chess_engine_ready");
export const chessEngineInstall = () => invoke<void>("chess_engine_install");
/** The bot's move from Stockfish (UCI), held to `elo` when given. */
export const chessBestMove = (fen: string, elo: number | null, ms: number) => invoke<string | null>("chess_bestmove", { fen, elo, ms });
export const chessEval = (fen: string, multipv: number, depth: number) => invoke<EngineLine[]>("chess_eval", { fen, multipv, depth });
export const onChessEngineProgress = (f: (p: { done: number; total: number }) => void) =>
  listen<{ done: number; total: number }>("chess-engine-progress", (e) => f(e.payload));
export interface TuneView { profiles: Record<string, TuneProfile>; freeze_list: string[] }
export const tuneGet = () => invoke<TuneView>("tune_get");
export const tuneSetProfile = (id: string, profile: TuneProfile) => invoke<TuneView>("tune_set_profile", { id, profile });
export const tuneSetFreezeList = (list: string[]) => invoke<TuneView>("tune_set_freeze_list", { list });

/** Smoothness engine settings for one game (or "*" for every game without its own). */
export interface FrameSettings {
  /** auto: on while the real FPS is below the refresh rate */
  mode: "auto" | "always_on" | "always_off";
  frame_gen: boolean;
  upscaler: "off" | "fsr" | "nis";
  preset: "quality" | "balanced" | "performance";
  /** 0 to 1 */
  sharpness: number;
  low_latency: boolean;
}
export type FrameStopReason =
  | "unsupported"
  | "capture_failed"
  | "black_frames"
  | "device_lost"
  | "gpu_over_budget"
  | "game_fps_dropped"
  | "window_gone";
export interface EngineStats {
  state: "idle" | "starting" | "running" | "paused" | "failed";
  reason: FrameStopReason | null;
  refreshHz: number | null;
  /** frames the game itself drew */
  realFps: number | null;
  realLow1: number | null;
  /** frames that reached the screen, generated ones included */
  presentedFps: number | null;
  generating: boolean;
  output: boolean;
  enabled: boolean;
  guard: "ok" | "cooling" | "gave_up";
  gpuMs: number | null;
  /** measured from the display's own frame statistics; null until measured */
  latency: { avgMs: number; p95Ms: number; samples: number } | null;
  /** the delay ×2 adds by design: an estimate, not a measurement */
  modelledDelayMs: number | null;
  srcSize: [number, number] | null;
  outSize: [number, number] | null;
}
export interface FrameLive {
  gameId: string;
  /** false while the game's window is still being looked for */
  started: boolean;
  stats: EngineStats | null;
}
export interface FrameView { settings: Record<string, FrameSettings> }
export const frameGet = () => invoke<FrameView>("frame_get");
export const frameSet = (id: string, settings: FrameSettings) => invoke<FrameView>("frame_set", { id, settings });
export const frameLive = () => invoke<FrameLive | null>("frame_live");
export const frameToggle = () => invoke<boolean | null>("frame_toggle");
export const discordStatus = (text: string | null) => invoke<void>("discord_status", { text });
export const openDoc = (doc: "terms" | "privacy" | "minecraft-eula") => invoke<void>("open_doc", { doc });
export interface HiddenGame { id: string; name: string }
export interface PlayStats { seconds: number; last: number }
export interface LibraryMeta {
  play: Record<string, PlayStats>;
  favorites: string[];
  custom_hero: string[];
  custom_logo: string[];
}
export const libraryMeta = () => invoke<LibraryMeta>("library_meta");
export const setFavorite = (id: string, on: boolean) => invoke<LibraryMeta>("set_favorite", { id, on });
export const resetArt = (id: string, kind: "hero" | "logo") => invoke<LibraryMeta>("reset_art", { id, kind });
export const hideGame = (id: string) => invoke<void>("hide_game", { id });
export const hiddenGames = () => invoke<HiddenGame[]>("hidden_games");
export const unhideGame = (id: string) => invoke<HiddenGame[]>("unhide_game", { id });
export const addManualGame = (exePath: string) => invoke<Game>("add_manual_game", { exePath });
export const setArtOverride = (id: string, hero: string | null, logo: string | null) =>
  invoke<void>("set_art_override", { id, hero, logo });
export const getSettings = () => invoke<Settings>("get_settings");
export const setSettings = (settings: Settings) => invoke<void>("set_settings", { settings });

/** The updater's state; also the payload of "update-status". */
export interface UpdateStatus {
  current: string;
  state: "idle" | "checking" | "uptodate" | "downloading" | "ready" | "error";
  version: string | null;
  message: string | null;
  /** The user chose "Later" for this version (remembered for the session). */
  dismissed: boolean;
}
export const updateStatus = () => invoke<UpdateStatus>("update_status");
/** Starts a check; the outcome arrives through onUpdateStatus. */
export const updateCheck = () => invoke<void>("update_check");
/** Runs the downloaded setup and quits Doki. */
export const updateApply = () => invoke<void>("update_apply");
/** Hides the banner for `version` for this session; it installs when Doki quits. */
export const updateLater = (version: string) => invoke<void>("update_later", { version });
export const onUpdateStatus = (cb: (s: UpdateStatus) => void) => listen<UpdateStatus>("update-status", (e) => cb(e.payload));

// ---------- Clips ----------

export interface ClipFile { path: string; name: string; size: number; modified: number }
export const clipsReady = () => invoke<boolean>("clips_ready");
export const clipsInstall = () => invoke<void>("clips_install");
export const onClipsProgress = (f: (p: { done: number; total: number }) => void) =>
  listen<{ done: number; total: number }>("clips-progress", (e) => f(e.payload));
export const clipsTestSound = (volume: number) => invoke<void>("clips_test_sound", { volume });
export const voiceReady = () => invoke<boolean>("voice_ready");
export const voiceInstall = () => invoke<void>("voice_install");
export const voiceListening = () => invoke<boolean>("voice_listening");
export const onVoiceProgress = (f: (p: { done: number; total: number }) => void) =>
  listen<{ done: number; total: number }>("voice-progress", (e) => f(e.payload));
export const onVoiceMic = (f: (on: boolean) => void) => listen<boolean>("clip-mic", (e) => f(e.payload));
export const clipsList = () => invoke<ClipFile[]>("clips_list");
export const clipsFolder = () => invoke<string>("clips_folder");
export const clipsOpenFolder = (path: string | null) => invoke<void>("clips_open_folder", { path });
export const clipRename = (path: string, name: string) => invoke<string>("clip_rename", { path, name });
export const savePng = (name: string, bytes: Uint8Array) => invoke<string>("save_png", { name, bytes: Array.from(bytes) });
export const clipCut = (path: string, start: number, end: number, gif: boolean) => invoke<string>("clip_cut", { path, start, end, gif });
export const clipDelete = (path: string) => invoke<void>("clip_delete", { path });
/** The saved clip's path. */
export const onClipSaved = (f: (path: string) => void) => listen<string>("clip-saved", (e) => f(e.payload));
export const onClipError = (f: (msg: string) => void) => listen<string>("clip-error", (e) => f(e.payload));
export const clipSrc = (path: string) => convertFileSrc(path);

export const artSrc = (path: string | null) => (path ? convertFileSrc(path) : null);

/** Start in the relevant Windows library and remember the last choice during this session. */
const lastFolder = new Map<string, string>();
export async function pickFile(name: string, extensions: string[]) {
  const key = extensions.join(",");
  const start = extensions.includes("png") ? pictureDir : extensions.includes("exe") ? desktopDir : downloadDir;
  const defaultPath = lastFolder.get(key) ?? await start().catch(() => undefined);
  const path = await open({ multiple: false, directory: false, defaultPath, filters: [{ name, extensions }] });
  if (path) lastFolder.set(key, path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1));
  return path;
}
export const pickExe = () => pickFile("Application", ["exe"]);
export const pickImage = () => pickFile("Image", ["png", "jpg", "jpeg", "webp"]);

export const pickFolder = (defaultPath?: string) => open({ multiple: false, directory: true, defaultPath });

/** Native yes/no dialog. */
export interface NowPlayingInfo { title: string; artist: string; app: string; playing: boolean; cover: string | null }
export type MediaAction = "toggle" | "next" | "previous";
export const mediaNow = () => invoke<NowPlayingInfo | null>("media_now");
export const mediaControl = (action: MediaAction) => invoke<void>("media_control", { action });
export interface TrSettings { world: string; size: number; difficulty: number; password: string; max_players: number }
export interface TrView {
  installed: boolean;
  running: boolean;
  address: string | null;
  address_error: string | null;
  log: string[];
  settings: TrSettings;
  worlds: string[];
  playit: boolean;
  dpi_tool: string | null;
}
export const trStatus = () => invoke<TrView>("tr_status");
export const trInstall = () => invoke<void>("tr_install");
export const trStart = (settings: TrSettings) => invoke<void>("tr_start", { settings });
export const trStop = () => invoke<void>("tr_stop");
export const trCommand = (line: string) => invoke<void>("tr_command", { line });
export const onTrProgress = (f: (p: { done: number; total: number }) => void) =>
  listen<{ done: number; total: number }>("tr-progress", (e) => f(e.payload));
export interface SpotifyStatus { linked: boolean; name: string | null; games: Record<string, string>; can_edit?: boolean; can_stream?: boolean; legacy?: boolean }
export interface SpPlaylist { id: string; uri: string; name: string; image: string | null; tracks: number; editable?: boolean }
export interface SpDevice { id: string; name: string; kind: string; active: boolean; restricted: boolean }
export interface SpPlayback { playing: boolean; track: SpTrack | null; device: string | null }
export interface SpTrack { uri: string; name: string; artists: string; album: string; image: string | null; ms: number }
export const spotifyStatus = () => invoke<SpotifyStatus>("spotify_status");
export const spotifyLink = () => invoke<SpotifyStatus>("spotify_link");
export const spotifyUnlink = () => invoke<void>("spotify_unlink");
export interface SpPage<T> { items: T[]; next: number | null }
export const spotifyPlaylists = (offset: number) => invoke<SpPage<SpPlaylist>>("spotify_playlists", { offset });
export const spotifyTracks = (id: string, offset: number) => invoke<SpPage<SpTrack>>("spotify_tracks", { id, offset });
export const spotifySearch = (query: string, offset: number) => invoke<SpPage<SpTrack>>("spotify_search", { query, offset });
export const spotifyPlay = (context: string | null, track: string | null, device: string | null = null) => invoke<void>("spotify_play", { context, track, device });
export const spotifySetLegacy = (legacy: boolean) => invoke<void>("spotify_set_legacy", { legacy });
export const spotifyDevices = () => invoke<SpDevice[]>("spotify_devices");
export const spotifyPlayback = () => invoke<SpPlayback | null>("spotify_playback");
export const spotifyControl = (action: "pause" | "resume" | "next" | "previous") => invoke<void>("spotify_control", { action });
export const spotifyPlaylistAdd = (id: string, uri: string) => invoke<void>("spotify_playlist_add", { id, uri });
export const spotifyPlaylistRemove = (id: string, uri: string) => invoke<void>("spotify_playlist_remove", { id, uri });
export const spotifyLibrarySet = (uri: string, saved: boolean) => invoke<void>("spotify_library_set", { uri, saved });
export const spotifyLibraryHas = (uris: string[]) => invoke<boolean[]>("spotify_library_has", { uris });
export const spotifySetGamePlaylist = (game: string, uri: string | null) => invoke<void>("spotify_set_game_playlist", { game, uri });
export type Status = "online" | "idle" | "dnd" | "invisible";
export interface FriendMe {
  linked?: boolean;
  name: string;
  code: string;
  id?: string;
  avatar?: string | null;
  avatar_blocked?: boolean;
  status?: Status;
  custom_status?: string | null;
  share_game?: boolean;
  share_server?: boolean;
  bio?: string | null;
  banner?: Banner | null;
}
/** Profile banner presets; none: the top game's art. */
export const BANNERS = ["sunset", "ocean", "forest", "sakura", "midnight", "gold", "ember"] as const;
export type Banner = (typeof BANNERS)[number];
export type Badge = "early" | "social" | "chess" | "player" | "explorer" | "marathon";
/** Progress toward a badge not earned yet (own profile only; seconds for player/marathon). */
export interface BadgeProgress { id: Badge; have: number; goal: number }
export interface Friend { id: string; name: string; online?: boolean; status?: Status | "offline"; custom_status?: string | null; playing?: string | null; seen?: number | null; avatar?: string | null; hosting?: { game: "minecraft" | "terraria"; address: string; name: string } | null }
export interface FriendsView { friends: Friend[]; incoming: Friend[]; outgoing: Friend[] }
export interface SharedClip { id: string; name: string; size: number; created: number; expires: number; seen: boolean; sender: string }
export const friendsMe = () => invoke<FriendMe | null>("friends_me");
export const friendsRegister = (name: string) => invoke<FriendMe>("friends_register", { name });
export const friendsList = () => invoke<FriendsView>("friends_list");
export const friendsRequest = (who: string) => invoke<void>("friends_request", { who });
export const friendsAccept = (id: string) => invoke<void>("friends_accept", { id });
export const friendsRemove = (id: string) => invoke<void>("friends_remove", { id });
export const sharedInbox = () => invoke<SharedClip[]>("shared_inbox");
export const clipShare = (path: string, to: string[], group?: string) => invoke<void>("clip_share", { path, to, group });
export const sharedDownload = (id: string, name: string, sender: string, size?: number) => invoke<string>("shared_download", { id, name, sender, size });
export interface Reaction { msg: number; emoji: string; count: number; mine: boolean; names: string[] }
export const EMOJIS = ["👍", "❤️", "😂", "🔥", "😮", "😢", "🎉", "💀"];
export interface ChatExtra { reactions: Reaction[]; typing: string[]; /** a call going on in this chat */ call?: { id: string; members: number } | null }
export const chatState = (scope: "d" | "g", chat: string) => invoke<ChatExtra>("chat_state", { scope, chat });
export const chatReact = (scope: "d" | "g", chat: string, msg: number, emoji: string) => invoke<void>("chat_react", { scope, chat, msg, emoji });
export const chatTyping = (scope: "d" | "g", chat: string) => invoke<void>("chat_typing", { scope, chat });
export interface BoardRow { id: string; name: string; avatar: string | null; seconds: number; top: string | null; me: boolean }
export interface FriendProfile { id: string; name: string; avatar: string | null; created: number; bio?: string | null; banner?: Banner | null; badges?: Badge[]; progress?: BadgeProgress[]; friends_since: number | null; week: { game: string; seconds: number }[]; all_time: { game: string; seconds: number }[] }
export const friendsLeaderboard = () => invoke<BoardRow[]>("friends_leaderboard");
export const friendsProfile = (id: string) => invoke<FriendProfile>("friends_profile", { id });
export interface ChatSummary { friend: string; mine: boolean; kind: "text" | "clip" | "invite" | "chess" | "lobby" | "mcsync"; body: string; created: number; unread: number }
export interface ChatMessage {
  id: number;
  mine: boolean;
  kind: "text" | "clip" | "invite" | "chess" | "lobby" | "mcsync";
  text: string | null;
  clip: { id: string; name: string | null; size: number | null; ready: boolean } | null;
  invite?: { game: "minecraft" | "terraria"; address: string; name: string } | null;
  chess?: string | null;
  lobby?: string | null;
  /** a shared Minecraft profile's id */
  mcsync?: string | null;
  /** group messages: who sent it */
  sender?: { id: string; name: string; avatar: string | null };
  created: number;
  read?: boolean;
  edited?: boolean;
  pinned?: boolean;
  /** the message this one answers (name null: it was deleted) */
  reply?: { id: number; name: string | null; text: string | null } | null;
}
export const friendsSetAvatar = (bytes: Uint8Array) => invoke<string>("friends_set_avatar", { bytes: Array.from(bytes) });
export const friendsRemoveAvatar = () => invoke<void>("friends_remove_avatar");
export const friendsDeleteAccount = () => invoke<void>("friends_delete_account");
/** Only the given fields change; null clears custom_status, bio or banner. */
export const friendsPresence = (p: { status?: Status; custom_status?: string | null; share_game?: boolean; share_server?: boolean; bio?: string | null; banner?: Banner | null }) =>
  invoke<void>("friends_presence", {
    status: p.status,
    customStatus: p.custom_status === null ? "" : p.custom_status,
    shareGame: p.share_game,
    shareServer: p.share_server,
    bio: p.bio === null ? "" : p.bio,
    banner: p.banner === null ? "" : p.banner,
  });
export const friendsSetMuted = (ids: string[]) => invoke<void>("friends_set_muted", { ids });
export const chatMessage = (action: "edit" | "delete" | "pin", scope: "d" | "g", chat: string, msg: number, text?: string) =>
  invoke<{ pinned?: boolean }>("chat_message", { action, scope, chat, msg, text });
export const chatSearch = (chat: string, group: boolean, query: string) =>
  invoke<{ id: number; sender: string; text: string; created: number }[]>("chat_search", { scope: group ? "g" : "d", chat, query });
export const friendsAvatar = (id: string, version: string) => invoke<string>("friends_avatar", { id, version });
export const friendsReport = (id: string) => invoke<void>("friends_report", { id });
export interface ChessOnline { clock?: "none" | "5" | "1+1"; time?: { w: number; b: number }; id: string; white: { id: string; name: string }; black: { id: string; name: string }; you: "w" | "b"; moves: string[]; status: "invited" | "playing" | "over"; result: { winner: "w" | "b" | null; reason: string } | null; invited_by_you: boolean }
export interface Lobby { id: string; game: string; status: "open" | "started" | "closed"; host: { id: string; name: string }; members: { id: string; name: string; ready?: boolean }[]; ready?: number; you_ready?: boolean; you_in: boolean; you_host: boolean; max: number }
export const lobbyNew = (chat: string, group: boolean, game: string) => invoke<{ id: string }>("lobby_new", { scope: group ? "g" : "d", chat, game });
export const lobbyAct = (id: string, action: "" | "join" | "leave" | "start" | "close" | "ready" | "unready") => invoke<Lobby>("lobby", { id, action });
export const chessNew = (friend: string, clock: string) => invoke<{ id: string }>("chess_new", { friend, clock });
export const chessGame = (id: string, action: "" | "accept" | "move" | "end", extra: { ply?: number; uci?: string; winner?: string | null; reason?: string } = {}) =>
  invoke<ChessOnline>("chess_game", { id, action, ...extra });
export interface Invite { game: "minecraft" | "terraria"; address: string; name: string }
export interface Group { id: string; name: string; owner: boolean; unread: number; last_read?: number; members: { id: string; name: string; avatar: string | null }[]; last: { kind: string; body: string; mine: boolean; sender_name: string } | null }
export const groupsList = () => invoke<Group[]>("groups_list");
export const groupCreate = (name: string, members: string[]) => invoke<{ id: string }>("group_create", { name, members });
export const groupMessages = (id: string, after: number) => invoke<ChatMessage[]>("group_messages", { id, after });
export const groupLeave = (id: string) => invoke<void>("group_leave", { id });
export const groupAdd = (id: string, friend: string) => invoke<void>("group_add", { id, friend });
export const messageSend = (to: string, group: boolean, msg: { text?: string; invite?: Invite; mcsync?: string; reply_to?: number }) =>
  invoke<void>("message_send", { to, group, text: msg.text, invite: msg.invite, mcsync: msg.mcsync, replyTo: msg.reply_to });
export interface CallMember { id: string; name: string; avatar: string | null; muted?: boolean; deafened?: boolean; speaking?: boolean }
export interface CallView { id: string; group: string | null; host: { id: string; name: string }; members: CallMember[]; ended: boolean }
export const callStart = (chat: string, group: boolean) => invoke<void>("call_start", { scope: group ? "g" : "d", chat });
export const callView = (id: string) => invoke<CallView>("call_api", { id, action: "" });
export const callJoin = (id: string) => invoke<CallView>("call_api", { id, action: "join" });
export const callLeave = (id: string) => invoke<void>("call_api", { id, action: "leave" });
/** Each poll also tells the others whether my mic or sound is off and whether I'm talking. */
export const callPoll = (id: string, state: { muted: boolean; deafened: boolean; speaking: boolean } = { muted: false, deafened: false, speaking: false }) =>
  invoke<{ members: CallView["members"]; signals: { from: string; data: string }[] }>("call_api", { id, action: "poll", ...state });
export const callSignal = (id: string, to: string, data: string) => invoke<void>("call_api", { id, action: "signal", to, data });
export const callFocus = () => invoke<void>("call_focus");
export const callClose = (id: string, decline = false) => invoke<void>("call_close", { id, decline });
export const miniBrowser = (url: string) => invoke<void>("mini_browser", { url });
export const overlayClose = () => invoke<void>("overlay_close");
export const friendsHosting = () => invoke<Invite | null>("friends_hosting");
export const chatsList = () => invoke<ChatSummary[]>("chats_list");
export const chatMessages = (friend: string, after: number) => invoke<ChatMessage[]>("chat_messages", { friend, after });
export const chatSend = (friend: string, text: string) => invoke<void>("chat_send", { friend, text });
export const sharedDelete = (id: string) => invoke<void>("shared_delete", { id });
export const onShareProgress = (f: (p: { step: "compress" | "upload"; done?: number; total?: number }) => void) =>
  listen<{ step: "compress" | "upload"; done?: number; total?: number }>("share-progress", (e) => f(e.payload));
export const onFriendsNews = (f: (n: { new_clips: number; requests: number; unread?: number; party_invites?: number }) => void) =>
  listen<{ new_clips: number; requests: number; unread?: number; party_invites?: number }>("friends-news", (e) => f(e.payload));

// ---------- SOV Party: one lasting party per person, with its own chat, voice and game lobby ----------

export type PartyPrivacy = "open" | "friends" | "invite";
export interface PartyMember {
  id: string;
  name: string;
  avatar: string | null;
  friend: boolean;
  leader: boolean;
  online: boolean;
  status: Status | "offline";
  playing: string | null;
  /** null: not in the party's voice call */
  voice: { muted: boolean; deafened: boolean; speaking: boolean } | null;
}
export interface Party { id: string; code: string; privacy: PartyPrivacy; leader: string; you: string; you_leader: boolean; max: number; members: PartyMember[]; call: { id: string; members: number } | null; lobby: string | null; poll?: PartyPoll | null; mc?: PartyMc | null }
/** The party's Minecraft profile (a share of the leader's) and the server to join. */
export interface PartyMc { share: McShareCard | null; server: string | null }
/** A vote (most votes win, a tie is settled at random) or a wheel (its result is fixed when it starts). */
export interface PartyPoll {
  id: string;
  kind: "vote" | "wheel";
  status: "open" | "done" | "cancelled";
  winner: string | null;
  /** a wheel's result, so every screen's wheel stops on the same game */
  land: string | null;
  tie: boolean;
  ends: number;
  /** seconds left when the server answered */
  left: number;
  lobby: string | null;
  voted: number;
  options: { key: string; name: string; votes: number; mine: boolean }[];
}
export interface PartyGame { key: string; name: string; count: number; who: string[]; everyone: boolean; mp: boolean | null }
export interface PartyGames { members: number; sharing: string[]; not_sharing: string[]; games: PartyGame[]; you_share: boolean }
export interface PartyInvite { party: string; from: { id: string; name: string }; members: number; created: number }
export interface PartyState { party: Party | null; invites: PartyInvite[] }
export type PartyAction = "" | "create" | "join" | "accept" | "decline" | "invite" | "kick" | "leader" | "settings" | "leave" | "disband";
export const gamesShare = (share: boolean) => invoke<{ sharing: boolean; count: number }>("games_share", { share });
export const partyGames = () => invoke<PartyGames>("party_games");
export const partyPoll = (action: "start" | "vote" | "cancel", args: { kind?: "vote" | "wheel"; options?: string[]; seconds?: number; option?: string } = {}) =>
  invoke<PartyState>("party_poll", { action, kind: args.kind, options: args.options, seconds: args.seconds, option: args.option });
export const partyAct = (action: PartyAction, args: { code?: string; id?: string; privacy?: PartyPrivacy; newCode?: boolean } = {}) =>
  invoke<PartyState>("party", { action, code: args.code, id: args.id, privacy: args.privacy, newCode: args.newCode });
export const confirmDialog = (text: string) => ask(text, { title: "SOV", kind: "warning" });

// ---------- Minecraft ----------

export type ProfileKind = "doki_client" | "custom" | "rust";
export type PackOrigin = "modrinth" | "curseforge";
export type Loader = "vanilla" | "fabric" | "forge" | "neo_forge" | "quilt";

export const LOADER_LABEL: Record<Loader, string> = { vanilla: "Vanilla", fabric: "Fabric", forge: "Forge", neo_forge: "NeoForge", quilt: "Quilt" };

export interface McProfileView {
  id: string;
  name: string;
  kind: ProfileKind;
  from_modpack: string | null;
  pack_origin: PackOrigin | null;
  mc_version: string;
  loader: Loader;
  loader_version: string | null;
  created: number;
  /** unix seconds */
  last_played: number | null;
  play_seconds: number;
  sessions: number;
  art: string | null;
  ram_mb: number | null;
  jvm_args: string | null;
  /** only on profiles made before the global account; never set now */
  offline_name?: string;
  resolution: [number, number] | null;
  launcher_version_id: string | null;
  /** local path: pass through artSrc */
  art_src: string | null;
  mod_count: number;
  installing: boolean;
  error: string | null;
}
export interface McVersionView { mc: string; available: boolean }
export interface OptionalView { project_id: string; title: string; desc_tr: string; license_note_tr: string }
export interface ModHit {
  project_id: string;
  slug: string;
  title: string;
  description: string;
  icon_url: string | null;
  downloads: number;
  author: string;
  featured_gallery: string | null;
  gallery?: string[];
  display_categories?: string[];
  date_modified?: string;
}
/** Modrinth project types the profile browser offers. */
export type ContentKind = "mod" | "resourcepack" | "shader";
export interface PackEntry { project_id: string; kind: "resourcepack" | "shader"; title: string; file_name: string }
export interface ModEntry { project_id: string; version_id: string; file_name: string; sha512: string; enabled: boolean; bundled: boolean }
export interface CreateReq {
  name: string;
  kind: ProfileKind;
  source: "doki" | "scratch" | "mrpack" | "modrinth_pack" | "curseforge";
  mc?: string;
  loader?: Loader;
  loader_version?: string;
  mrpack_path?: string;
  pack_project_id?: string;
  /** the modpack version (absent: the newest) */
  pack_version_id?: string;
  /** folder of a CurseForge app instance, from mcCfInstances */
  cf_instance?: string;
  optional_mods?: string[];
}
/** Absent field = unchanged, null = cleared. */
export interface McSettingsPatch { name?: string; ram_mb?: number | null; jvm_args?: string | null; resolution?: [number, number] | null; art?: string | null }
export interface McCrashed { id: string; description: string; suspects: string[] }
export interface McProgress { id: string; step: "loader" | "mods" | "done" | "error"; percent: number; message?: string }

/** Modrinth search page size (backend `limit`). */
export const MC_PAGE = 20;

export const mcProfiles = () => invoke<McProfileView[]>("mc_profiles");
export interface OfflineReleases {
  versions: string[];
  /** "live" manifest, the "cache" of the last good list, or only what is "installed" */
  source: "live" | "cache" | "installed";
  installed: { mc: string; loader_version: string | null }[];
}
/** Every stable release for offline Vanilla/Fabric; falls back to the cached list, then to installed versions. */
export const mcOfflineReleases = () => invoke<OfflineReleases>("mc_offline_releases");
export const mcVersions = (kind: ProfileKind) => invoke<McVersionView[]>("mc_versions", { kind });
export const mcLoaderVersions = (mc: string, loader: Loader) => invoke<string[]>("mc_loader_versions", { mc, loader });
export const mcOptionalMods = (mc: string) => invoke<OptionalView[]>("mc_optional_mods", { mc });
export interface CatalogFilters { sort?: string; category?: string; loader?: string; version?: string }
export const mcSearchPacks = (query: string, offset: number, filters?: CatalogFilters) =>
  invoke<ModHit[]>("mc_search_packs", { query, offset, filters });
export interface CfInstance { name: string; dir: string; mc: string; loader: Loader; loader_version: string | null; mods: number; thumb: string | null }
export const mcCfInstances = () => invoke<CfInstance[]>("mc_cf_instances");
export const mcCreate = (req: CreateReq) => invoke<McProfileView>("mc_create", { req });
export const mcRetry = (id: string) => invoke<void>("mc_retry", { id });
export const mcDelete = (id: string) => invoke<void>("mc_delete", { id });
export const mcUpdate = (id: string, patch: McSettingsPatch) => invoke<McProfileView>("mc_update", { id, patch });
export const mcSearchMods = (id: string, kind: ContentKind, query: string, offset: number, filters?: CatalogFilters) =>
  invoke<ModHit[]>("mc_search_mods", { id, kind, query, offset, filters });
export const mcListPacks = (id: string) => invoke<PackEntry[]>("mc_list_packs", { id });
export const mcAddPack = (id: string, kind: ContentKind, projectId: string, title: string) =>
  invoke<PackEntry[]>("mc_add_pack", { id, kind, projectId, title });
export const mcRemovePack = (id: string, projectId: string) => invoke<PackEntry[]>("mc_remove_pack", { id, projectId });
/** `versionId` absent: the newest, most stable version that runs on the profile. */
export const mcAddMod = (id: string, projectId: string, versionId?: string) => invoke<ModEntry[]>("mc_add_mod", { id, projectId, versionId });
export interface VersionChoice { id: string; name: string; version_number: string; version_type: string; game_versions: string[]; loaders: string[]; date_published: string; downloads: number }
export interface ModDetail { project_id: string; title: string; icon_url: string | null; version_number: string; version_type: string }
export const mcModVersions = (id: string, projectId: string) => invoke<VersionChoice[]>("mc_mod_versions", { id, projectId });
export interface ModReport {
  updates: { project: string; version: string; number: string }[];
  warnings: { project: string; kind: "unknown" | "unsupported" | "required" | "incompatible"; related: string }[];
}
export const mcCurrentSkin = (id: string, player: string) =>
  invoke<[string, boolean] | null>("mc_current_skin", { id, player });
/** `bytes` null restores the previous skin (no `slim`); otherwise `slim` picks the arm model the game renders. */
export const mcSetSkin = (id: string, bytes: number[] | null, player: string, slim?: boolean) =>
  invoke<[string, boolean] | null>("mc_set_skin", { id, bytes, player, ...(slim === undefined ? {} : { slim }) });
/** `source`: a trimmed Mojang player name or an https://textures.minecraft.net/texture/<hash> URL. Returns PNG bytes. */
export const mcImportSkin = (source: string) => invoke<number[]>("mc_import_skin", { source });
export interface McPing { online: number; max: number; version: string; motd: string; latency_ms: number; icon: string | null }
/** One explicit Java Server List Ping of an address the user chose; connects directly to that server. */
export const mcPing = (address: string) => invoke<McPing>("mc_ping", { address });
export const mcExportProfile =(id: string) => invoke<string>("mc_export_profile", { id });
export const mcCheckMods = (id: string) => invoke<ModReport>("mc_check_mods", { id });
export const mcModDetails = (id: string) => invoke<ModDetail[]>("mc_mod_details", { id });
export const mcPackVersions = (projectId: string) => invoke<VersionChoice[]>("mc_pack_versions", { projectId });
export const mcToggleMod = (id: string, projectId: string, on: boolean) => invoke<ModEntry[]>("mc_toggle_mod", { id, projectId, on });
export const mcRemoveMod = (id: string, projectId: string) => invoke<ModEntry[]>("mc_remove_mod", { id, projectId });
export const mcUndo = (id: string) => invoke<ModEntry[]>("mc_undo", { id });
export const mcListMods = (id: string) => invoke<ModEntry[]>("mc_list_mods", { id });
export const mcOpenFolder = (id: string, kind?: ContentKind | "world") => invoke<void>("mc_open_folder", { id, kind });
/** `player`: the global offline name; absent launches with Microsoft. */
export interface McHud { fps: boolean; coords: boolean; direction: boolean; clock: boolean; ping: boolean; corner: "tl" | "tr" | "bl" | "br"; background: boolean }
/** `hud`: only for an enabled, compatible offline Fabric profile; absent keeps the call unchanged. */
export const mcLaunch = (id: string, server?: string, player?: string | null, hud?: McHud) =>
  invoke<void>("mc_launch", { id, ...(server ? { server } : {}), ...(player ? { player } : {}), ...(hud ? { hud } : {}) });
/** mc_launch's error when the official launcher is not installed. */
export const LAUNCHER_MISSING = "launcher_missing";
export const mcInstallLauncher = () => invoke<void>("mc_install_launcher");
export const mcTakeCrash = () => invoke<McCrashed | null>("mc_take_crash");

// ---------- Minecraft Sync: share a profile, make the same one from a friend's share ----------

export interface McShareCard { id: string; owner: { id: string; name: string | null }; name: string; mc: string; loader: Loader; mods: number; updated: number; mine?: boolean }
export interface McShared { id: string; mods: number; packs: number; configs: number; local: string[]; skipped: string[] }
export interface SyncItem { project: string; version: string; file: string; sha512: string; enabled: boolean; title: string }
export interface SyncPack { kind: "resourcepack" | "shader"; project: string; version: string; file: string; sha512: string; title: string }
export interface SyncHave { project: string; version: string; file: string; enabled: boolean }
export interface SyncPlan {
  add: SyncItem[];
  change: [SyncHave, SyncItem][];
  toggle: [string, boolean][];
  remove: SyncHave[];
  same: number;
  packs_add: SyncPack[];
  packs_remove: { project: string; file: string }[];
  packs_same: number;
  configs: number;
}
export type SyncProblem =
  | { kind: "gone" | "changed" | "wrong_game" | "wrong_loader"; project: string }
  | { kind: "missing_dep"; project: string; needs: string }
  | { kind: "conflict"; project: string; with: string };
export interface SyncPreview {
  share: string;
  owner: { id: string; name: string | null };
  mine: boolean;
  name: string;
  mc: string;
  loader: Loader;
  loader_version: string | null;
  mods: number;
  packs: number;
  /** the profile it updates; null: a new one */
  target: string | null;
  target_name: string | null;
  plan: SyncPlan;
  problems: SyncProblem[];
  ok: boolean;
  bytes: number;
  local: string[];
  titles: [string, string][];
  running: boolean;
}
export interface SyncProgress { share: string; step: "fetch" | "check" | "profile" | "download" | "apply" | "done" | "error" | "cancelled"; done: number; total: number; profile?: string; message?: string }
export const mcSyncShare = (id: string, configs: boolean, share?: string) => invoke<McShared>("mc_sync_share", { id, configs, share });
export const mcSyncShares = () => invoke<McShareCard[]>("mc_sync_shares");
export const mcSyncCard = (share: string) => invoke<McShareCard>("mc_sync_card", { share });
export const mcSyncUnshare = (share: string) => invoke<void>("mc_sync_unshare", { share });
export const mcSyncPreview = (share: string) => invoke<SyncPreview>("mc_sync_preview", { share });
export const mcSyncApply = (share: string) => invoke<string>("mc_sync_apply", { share });
export const mcSyncCancel = (share: string) => invoke<void>("mc_sync_cancel", { share });
export const partyMc = (share: string | null, server: string | null) => invoke<PartyState>("party_mc", { share, server });
export const onSyncProgress = (f: (p: SyncProgress) => void) => listen<SyncProgress>("mc-sync-progress", (e) => f(e.payload));

// Save backups (roadmap 28)
export interface SaveSettings { auto: boolean; folders: string[]; max_count: number; max_mb: number }
export interface SaveRoot { label: string; path: string }
export interface SaveGame {
  id: string;
  name: string;
  /** false: found on this PC, not in the library */
  in_library: boolean;
  /** on the built-in list of save places */
  known: boolean;
  roots: SaveRoot[];
  settings: SaveSettings;
  configured: boolean;
  /** Steam Cloud may put its own copy back over a restore */
  steam_cloud: boolean;
  count: number;
  /** history size on disk */
  bytes: number;
  last: number | null;
  running: boolean;
}
export type SaveReason = "manual" | "before_launch" | "after_exit" | "before_restore" | "imported";
export interface SaveBackup {
  file: string;
  created: number;
  /** null: the backup can't be read */
  reason: SaveReason | null;
  size: number;
  bytes: number;
  files: number;
  labels: string[];
  favorite: boolean;
  readable: boolean;
}
export interface SaveProgress { id: string; name: string; reason: SaveReason; step: "start" | "done" | "error"; message?: string | null }
export const savesList = () => invoke<SaveGame[]>("saves_list");
export const savesHistory = (id: string) => invoke<SaveBackup[]>("saves_history", { id });
export const savesBackup = (id: string) => invoke<{ made: boolean; entry: SaveBackup; pruned: string[] }>("saves_backup", { id });
export const savesRestore = (id: string, file: string) => invoke<{ safety: string | null }>("saves_restore", { id, file });
export const savesVerify = (id: string, file: string) => invoke<void>("saves_verify", { id, file });
export const savesFavorite = (id: string, file: string, on: boolean) => invoke<void>("saves_favorite", { id, file, on });
export const savesDelete = (id: string, file: string) => invoke<void>("saves_delete", { id, file });
export const savesSettings = (id: string, settings: SaveSettings) => invoke<SaveGame>("saves_settings", { id, settings });
export const savesImport = (id: string, path: string) => invoke<SaveBackup>("saves_import", { id, path });
export const savesExport = (id: string, file: string, folder: string) => invoke<string>("saves_export", { id, file, folder });
export const savesOpen = (id: string, which?: string) => invoke<void>("saves_open", { id, which });
export const onSaveProgress = (f: (p: SaveProgress) => void) => listen<SaveProgress>("saves-progress", (e) => f(e.payload));
