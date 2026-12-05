# OneClient showcase notes (video: "Is OneClient Better Than Lunar Client?", 26mph, youtu.be/7SH3gKK-td4)

Watched 0:21–10:10 locally (frames). Reference for ideas only; nothing copied.

## Launcher (desktop app)
- Window floats over the desktop wallpaper (translucent/blurred backdrop). Top nav: Home · Versions · Browse · Wardrobe; right: friends, notifications (badge), account avatar, window buttons.
- **Home:** big hero of the last-played instance ("26.3 Fabric · OneClient · Wilderness Bound", "Folder in use"), row of recent instance tiles with art + a grid button for all.
- **Versions:** tabs All / OneClient / Custom / Modpacks, search, filter, list/grid toggle; cards grouped by MC version; right detail panel (art, name, Minecraft/Loader/Last played, update description, Launch + settings + folder buttons).
- **Launch progress toast** top-right: "Launching 1.8.9 Fabric — Downloading Minecraft" with a progress bar → "Complete".
- **Settings sidebar:** Launcher settings, Java, Storage, Appearance, APIs, Language · Game: Minecraft settings, Accounts · About: Developer options, Changelog. Footer shows client version, Windows build, CPU, total RAM. Search box for settings.
  - Launcher settings rows (icon + title + description + control + per-row reset): Crash Reporting (On), Start Maximized, Terms & Privacy (Review), While Playing (Keep visible ▾), Open Game Log on Launch, When Closed (Exit ▾), Show Tray Icon.
  - Appearance: accent color themes (seen switching to a full green theme).
- **Accounts:** 3D skin preview ("Drag to rotate"), active account card, Add Microsoft / Add offline, account list with default badge, refresh/edit/delete.
- **Wardrobe:** Cosmetics / Outfits / Skins tabs, categories (Popular, New, Cape, Back, Wings, Glove, Hat, Aura, Boots, Shoulder), sort, cart, outfit presets (Outfit #1 ◀ ▶ +), large 3D preview; "ANIMATED" tags; free items.

## In-game
- **First-run setup wizard inside Minecraft** ("Continuing with Mods"): one card per feature with a preview image, one-line description, sliders/toggles (e.g. Fire Overlay height/fade, Wavey Capes on/off, 3D Skin Layers depth), an FPS-cost badge, step dots, Back / Skip setup / Next, and "Where to change this later" screens showing the exact settings path.
- **Custom main menu:** top nav Play · Wardrobe · Marketplace · Social · Stats · News; Discord, notifications, settings, account. Left column: FPS + frame time, **music widget controlling the system's now-playing media**, "Press Enter to open Social", profile. Right: Singleplayer/Multiplayer switch, featured server card (icon, online players, ping), big Play button, Recent servers row, "All 36". Prompt "Prefer vanilla Minecraft? Keep OneClient / Use vanilla".
- **Toasts:** "Welcome to OneConfig! Press Right Shift…", **party invite with Accept/Deny**.
- **HUD editor:** drag-and-drop previews of every HUD element (screenshot preview, party list, inventory HUD, title/subtitle, chat preview, keyboard shortcuts, sound subtitles, keystrokes WASD/LMB/RMB, FPS, CPS, scoreboard).
- Showcase FPS ~1000 on 1.8.9 with a strong PC.

## Ideas for Doki (to discuss)
1. Launch progress toast with steps (downloading / installing / launching / complete).
2. Settings page restructure: sidebar categories + search + per-row reset + system info footer.
3. Appearance: accent/theme picker (ties into the aurora / sunset theme request).
4. Home hero = last played + recent tiles (Doki library already close).
5. In-game first-run wizard and HUD editor → needs our own Fabric mod (Doki Client mod), later phase.
6. Music widget (system media controls) → fits the Spotify roadmap item.
7. Party invites / social in-game → social phase.
8. Wardrobe/cosmetics → needs server; social phase.
