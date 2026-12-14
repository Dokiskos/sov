# SOV

A lightweight Windows game launcher that puts all your PC games in one place, with a full Minecraft client on its other half. Built with Rust and Tauri 2.

**[Download the latest version](https://github.com/Dokiskos/sov/releases/latest)** · Windows 10 and 11 (x64)

> SOV by Sovereign is open source under GPL-3.0.

## Games

- **One library for all your games.** Finds installed games from Steam, Epic Games, GOG, EA, Ubisoft Connect, Battle.net, Xbox, Riot and Roblox automatically. Other games can be added by hand, and any game can be hidden.
- **Cover art** from the Steam cache and store, or the game's own icon.
- **Stays out of the way.** When a game starts, the window closes and the app waits in the tray, freeing its memory. It comes back when the game ends.
- **Discord Rich Presence** shows what you play (can be turned off).

## Minecraft

- Separate profiles for any version, with vanilla, Fabric, Forge or NeoForge, launched through the official Minecraft Launcher.
- **SOV** profiles: a ready-made Fabric performance and HUD bundle.
- Browse and install mods, resource packs and shaders from Modrinth, with dependency handling and one-click undo.
- Import Modrinth modpacks (`.mrpack`) and instances of the CurseForge app.
- Requires a legitimate copy of Minecraft: Java Edition.

## Updates

The app checks this repository's releases and installs signed updates (can be turned off in Settings).

## Free, private

Social uses an optional SOV account for friends, chats and clip sharing. See the [Privacy Policy](PRIVACY.md) and [Terms](TERMS.md).

## Not affiliated

SOV is not affiliated with Mojang, Microsoft, CurseForge, Overwolf, Modrinth, Valve, Epic Games, Discord or any other platform it supports.

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

- Committers and reviewers: [Dokiskos](https://github.com/Dokiskos)
- Approvers: [Dokiskos](https://github.com/Dokiskos)

The updater checks a signed release manifest and the SHA-256 hash of the installer.

Privacy: see the [Privacy Policy](PRIVACY.md). SOV does not send information to other networked systems unless the user asks for it.
