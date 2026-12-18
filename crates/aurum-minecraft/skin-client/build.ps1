# Reproducible build of sov-skin.jar (Fabric client mod). Needs JDK 25 on PATH and the installed
# fabric-loader-0.20.1-26.2 / -26.3 versions plus .minecraft/libraries. Reads them only; downloads nothing.
#   powershell -File build.ps1
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$mc = Join-Path $env:APPDATA '.minecraft'
$lib = Join-Path $mc 'libraries'
$jars = @{ '26.2' = "$mc\versions\fabric-loader-0.20.1-26.2\fabric-loader-0.20.1-26.2.jar"
           '26.3' = "$mc\versions\fabric-loader-0.20.1-26.3\fabric-loader-0.20.1-26.3.jar" }
$libs = @('net/fabricmc/sponge-mixin/0.17.5+mixin.0.8.7/sponge-mixin-0.17.5+mixin.0.8.7.jar',
          'com/mojang/authlib/10.0.77/authlib-10.0.77.jar', 'com/mojang/brigadier/1.3.11/brigadier-1.3.11.jar',
          'com/mojang/datafixerupper/10.0.21/datafixerupper-10.0.21.jar',
          'io/netty/netty-buffer/4.2.16.Final/netty-buffer-4.2.16.Final.jar',
          'com/google/code/gson/gson/2.14.0/gson-2.14.0.jar', 'org/slf4j/slf4j-api/2.0.17/slf4j-api-2.0.17.jar',
          'org/joml/joml/1.10.9/joml-1.10.9.jar', 'it/unimi/dsi/fastutil/8.5.18/fastutil-8.5.18.jar',
          'org/lwjgl/lwjgl-freetype/3.4.3-mojang-2.15.0/lwjgl-freetype-3.4.3-mojang-2.15.0.jar') |
        ForEach-Object { Join-Path $lib $_ }
# Unique per run; pre-existing temp folders are never touched.
$tmpRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$work = Join-Path $tmpRoot ('sov-skin-build-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $work | Out-Null
try {
$src = Get-ChildItem "$here\src\main\java" -Recurse -Filter *.java | ForEach-Object FullName

foreach ($v in '26.2', '26.3') {
    $out = "$work\classes-$v"
    $cp = (@($jars[$v]) + $libs) -join ';'
    javac -proc:none --release 25 -encoding UTF-8 -Xlint:all,-classfile -Werror -cp $cp -d $out $src
    if ($LASTEXITCODE) { throw "compile against $v failed" }
    # The injection target must exist with exactly this descriptor in both game versions.
    $sig = javap -cp $jars[$v] -s -public net.minecraft.client.player.AbstractClientPlayer | Out-String
    if ($sig -notmatch 'getSkin\(\);\s+descriptor: \(\)Lnet/minecraft/world/entity/player/PlayerSkin;') { throw "getSkin() shape differs in $v" }
    # The HUD injection target (TAIL of Hud.extractRenderState) and the hidden check, both versions.
    $hud = javap -cp $jars[$v] -s -public net.minecraft.client.gui.Hud | Out-String
    if ($hud -notmatch 'extractRenderState\(net\.minecraft\.client\.gui\.GuiGraphicsExtractor, net\.minecraft\.client\.DeltaTracker\);\s+descriptor: \(Lnet/minecraft/client/gui/GuiGraphicsExtractor;Lnet/minecraft/client/DeltaTracker;\)V') { throw "Hud.extractRenderState shape differs in $v" }
    if ($hud -notmatch 'isHidden\(\);\s+descriptor: \(\)Z') { throw "Hud.isHidden() shape differs in $v" }
    Write-Host "compiled + javap ok against $v"
}

# Tests: only the pure classes are loaded, so no Minecraft on the classpath.
javac -proc:none --release 25 -d "$work\test" -cp "$work\classes-26.3" "$here\src\test\java\dev\sov\skin\SkinTest.java"
if ($LASTEXITCODE) { throw 'test compile failed' }
java -cp "$work\test;$work\classes-26.3" dev.sov.skin.SkinTest
if ($LASTEXITCODE) { throw 'tests failed' }

# The fabric.mod.json "minecraft" constraint must accept 26.2 / 26.3 (and patch releases) and nothing else, per the real loader.
$mod = Get-Content -Raw "$here\src\main\resources\fabric.mod.json" | ConvertFrom-Json
New-Item -ItemType Directory "$work\pred" | Out-Null
@'
import net.fabricmc.loader.api.SemanticVersion;
import net.fabricmc.loader.api.metadata.version.VersionPredicate;
import java.util.*;
public class Pred {
    public static void main(String[] a) throws Exception {
        List<VersionPredicate> ps = new ArrayList<>();
        for (String s : a[0].split(",")) ps.add(VersionPredicate.parse(s));
        for (String v : "26.2 26.2.0 26.2.1 26.2.9 26.3 26.3.0 26.3.4".split(" ")) check(ps, v, true);
        for (String v : "26.1 26.1.9 26.4 26.4.0 27.0 25.9".split(" ")) check(ps, v, false);
    }
    static void check(List<VersionPredicate> ps, String v, boolean want) throws Exception {
        SemanticVersion sv = SemanticVersion.parse(v);
        boolean got = ps.stream().anyMatch(p -> p.test(sv));
        if (got != want) throw new AssertionError(v + " expected " + want);
    }
}
'@ | Set-Content -Encoding utf8NoBOM "$work\pred\Pred.java"
$loader = Join-Path $lib 'net\fabricmc\fabric-loader\0.20.1\fabric-loader-0.20.1.jar'
javac -proc:none -d "$work\pred" -cp $loader "$work\pred\Pred.java"
if ($LASTEXITCODE) { throw 'predicate check compile failed' }
java -cp "$work\pred;$loader" Pred ($mod.depends.minecraft -join ',')
if ($LASTEXITCODE) { throw 'minecraft version predicate check failed' }
Write-Host 'minecraft predicate ok'

# Jar: classes (from 26.3) + resources only, sorted, fixed timestamp, no manifest.
Copy-Item "$here\src\main\resources\*" "$work\classes-26.3"
$files = Get-ChildItem "$work\classes-26.3" -Recurse -File | ForEach-Object { $_.FullName.Substring("$work\classes-26.3\".Length).Replace('\', '/') } | Sort-Object { $_ } -CaseSensitive
$target = "$here\sov-skin.jar"
$built = "$work\sov-skin.jar"   # the committed jar is replaced only after every check passed
Push-Location "$work\classes-26.3"
try { jar --create --file $built --no-manifest --date 2024-01-01T00:00:00Z @($files) } finally { Pop-Location }
if ($LASTEXITCODE) { throw 'jar failed' }
$names = jar tf $built
if ($names -match 'Test|\.java$' -or $names -match '^(net|com)/') { throw 'unexpected entries in jar' }
Move-Item -LiteralPath $built -Destination $target -Force
Write-Host "built $target"
$names
} finally {
    # Remove only our own folder, and only if it still resolves to a direct child of the temp root.
    $full = [IO.Path]::GetFullPath($work)
    if ((Split-Path $full -Parent) -eq $tmpRoot -and (Split-Path $full -Leaf) -like 'sov-skin-build-*') {
        Remove-Item -LiteralPath $full -Recurse -Force
    }
}
