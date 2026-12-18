# sov-skin (Fabric client mod)

Shows the launcher's local skin on the **local player only** (Minecraft 26.2 / 26.3, Fabric). `sov-skin.jar` is
committed and embedded by Rust with `include_bytes!`.

Mixin: `AbstractClientPlayer.getSkin` at RETURN (`remap=false`). The skin is replaced only when the player object
is *identical* to `Minecraft.getInstance().player` and `-Dsov.skin.player` equals the active account name.
PlayerInfo, world, server and remote textures are never touched. The mixin calls `setReturnValue` only when the
replacement is a different object than the original, so remote players (and any no-change case) are left alone for
other mods. The replacement keeps the original cape/elytra and is marked **not** secure (`false`), since the texture
is locally supplied.

`fabric.mod.json` requires `"minecraft": ["~26.2.0", "~26.3.0"]` (array = OR), i.e. any 26.2.x or 26.3.x release;
no prerelease support. `build.ps1` checks this against the real loader's `VersionPredicate`.

JVM properties (set by the launcher, offline accounts only, loaded via `-Dfabric.addMods`):

| Property | Meaning |
|---|---|
| `-Dsov.skin.player=<name>` | offline name; must equal `Minecraft.getUser().getName()` |
| `-Dsov.skin.path=<abs path>` | absolute 64x64 PNG, <= 1 MB, no symlinks/junctions |
| `-Dsov.skin.slim=true\|false` | slim (Alex) or wide (Steve) model |

Invalid/missing file: the normal skin is kept (one warning in the game log, no crash).

## HUD

Optional in-game overlay (FPS, ping, coordinates, facing, clock). Mixin: `net.minecraft.client.gui.Hud.extractRenderState(GuiGraphicsExtractor, DeltaTracker)` at TAIL
(`remap=false`, `require=0`, so a changed game only loses the HUD, never the skin). Nothing is drawn without a player, while `Hud.isHidden()`, or after
a render error (one warning, then off for the run). Ping is hidden in singleplayer or when the player is not in the tab list yet.

| Property | Meaning |
|---|---|
| `-Dsov.hud=true` | master switch; anything else (or missing) = off |
| `-Dsov.hud.fps` / `coords` / `direction` / `clock` / `ping` = `true` | which lines to show; none on = off |
| `-Dsov.hud.corner=tl\|tr\|bl\|br` | anchor (unknown value: `tl`) |
| `-Dsov.hud.background=true` | translucent box behind the text |

The launcher sets them only for offline Fabric 26.2 / 26.3 launches, through the same single `-Dfabric.addMods` entry as the skin (skin is optional).
`build.ps1` also checks the `Hud` descriptors with `javap` against both game jars. **`sov-skin.jar` must be rebuilt** to contain the HUD.

## Rebuild

Needs JDK 25 on `PATH` and the installed `fabric-loader-0.20.1-26.2` / `-26.3` versions plus `.minecraft/libraries`
(read-only; nothing is downloaded):

```
powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1
```

It compiles with `javac -proc:none` against **both** game jars, checks the `getSkin()` descriptor with `javap`, runs
`src/test` (guard identity/account cases, PNG/size/symlink/junction validation), verifies the Minecraft version constraint, then writes a deterministic jar
(sorted entries, fixed timestamp, no manifest, no test or game classes). The work folder is unique per run under the temp dir and only that folder is removed
afterwards; the committed jar is replaced only after everything passed. Rebuilds give the same SHA-256.
