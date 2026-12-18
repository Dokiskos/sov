package dev.sov.skin;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import javax.imageio.ImageIO;

/** Plain-JDK tests (no Minecraft, no JUnit): run with build.ps1. Exits non-zero on failure. */
public final class SkinTest {
    private static int failed;

    /** equals() says everything is equal: proves the guard uses identity, not equality. */
    static final class Player {
        @Override public boolean equals(Object o) { return o instanceof Player; }
        @Override public int hashCode() { return 1; }
    }

    static void check(String name, boolean ok) {
        System.out.println((ok ? "ok   " : "FAIL ") + name);
        if (!ok) failed++;
    }

    static byte[] png(int w, int h) throws Exception {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB), "png", o);
        return o.toByteArray();
    }

    static HudConfig hud(String... kv) {
        java.util.Map<String, String> m = new java.util.HashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put(kv[i], kv[i + 1]);
        return HudConfig.parse(m::get);
    }

    static void hudTests() {
        check("hud off by default", hud() == null && HudConfig.parse(null) == null);
        check("hud flag must be exactly true", hud("sov.hud", "TRUE", "sov.hud.fps", "true") == null);
        check("hud without any line is off", hud("sov.hud", "true", "sov.hud.background", "true") == null);
        HudConfig all = hud("sov.hud", "true", "sov.hud.fps", "true", "sov.hud.coords", "true", "sov.hud.direction", "true",
                "sov.hud.clock", "true", "sov.hud.ping", "true", "sov.hud.corner", "br", "sov.hud.background", "true");
        check("hud parses every option", all != null && all.fps && all.coords && all.direction && all.clock && all.ping
                && all.background && all.corner == HudConfig.Corner.BR);
        check("bad corner falls back to top-left", hud("sov.hud", "true", "sov.hud.fps", "true", "sov.hud.corner", "zz").corner == HudConfig.Corner.TL);
        check("non-true option values are off", !hud("sov.hud", "true", "sov.hud.fps", "true", "sov.hud.clock", "1").clock);

        java.time.LocalTime t = java.time.LocalTime.of(7, 5);
        check("all lines in order", HudLines.build(all, 144, 23, 1, -2, 3, "north", t)
                .equals(java.util.List.of("144 FPS", "23 ms", "XYZ 1 -2 3", "North", "07:05")));
        check("unknown ping is hidden (singleplayer)", !HudLines.build(all, 60, null, 0, 0, 0, "east", t).contains("null ms")
                && HudLines.build(all, 60, null, 0, 0, 0, "east", t).size() == 4);
        check("negative ping hidden", HudLines.build(all, 60, -1, 0, 0, 0, "east", t).size() == 4);
        check("negative fps clamped", HudLines.build(hud("sov.hud", "true", "sov.hud.fps", "true"), -5, null, 0, 0, 0, null, null)
                .equals(java.util.List.of("0 FPS")));
        check("missing direction and time are skipped", HudLines.build(all, 1, 1, 0, 0, 0, null, null).size() == 3);
        check("null config gives no lines", HudLines.build(null, 1, 1, 0, 0, 0, "north", t).isEmpty());

        int[] tl = HudLines.origin(HudConfig.Corner.TL, 400, 300, 50, 20);
        int[] br = HudLines.origin(HudConfig.Corner.BR, 400, 300, 50, 20);
        int[] bl = HudLines.origin(HudConfig.Corner.BL, 400, 300, 50, 20);
        int[] tr = HudLines.origin(HudConfig.Corner.TR, 400, 300, 50, 20);
        check("corners place the box inside the gui", tl[0] == 4 && tl[1] == 4 && br[0] == 346 && br[1] == 276
                && bl[0] == 4 && bl[1] == 276 && tr[0] == 346 && tr[1] == 4);
        int[] tiny = HudLines.origin(HudConfig.Corner.BR, 10, 10, 50, 20);
        check("oversized box is clamped to the screen origin", tiny[0] == 0 && tiny[1] == 0);
    }

    public static void main(String[] args) throws Exception {
        Player me = new Player(), other = new Player();
        check("same object + matching account applies", SkinGuard.applies(me, me, "Doki", "Doki"));
        check("different object with same name/equals does not apply", !SkinGuard.applies(other, me, "Doki", "Doki"));
        check("null self", !SkinGuard.applies(null, me, "Doki", "Doki"));
        check("null local player", !SkinGuard.applies(me, null, "Doki", "Doki"));
        check("both null", !SkinGuard.applies(null, null, "Doki", "Doki"));
        check("account name mismatch", !SkinGuard.applies(me, me, "Other", "Doki"));
        check("absent account", !SkinGuard.applies(me, me, null, "Doki"));
        check("unconfigured name", !SkinGuard.applies(me, me, "Doki", null));
        check("empty configured name", !SkinGuard.applies(me, me, "", ""));
        check("name is case-sensitive", !SkinGuard.applies(me, me, "doki", "Doki"));

        hudTests();

        Path dir = Files.createTempDirectory("sov-skin-test").toRealPath();
        try {
            Path ok = dir.resolve("ok.png");
            Files.write(ok, png(64, 64));
            check("valid 64x64 png", SkinFile.read(ok.toString()) != null);

            Path legacy = dir.resolve("legacy.png");
            Files.write(legacy, png(64, 32));
            check("64x32 rejected", SkinFile.read(legacy.toString()) == null);

            Path text = dir.resolve("text.png");
            Files.writeString(text, "not a png at all, just text padding padding");
            check("non-png rejected", SkinFile.read(text.toString()) == null);

            byte[] big = new byte[SkinFile.MAX_BYTES + 1];
            System.arraycopy(png(64, 64), 0, big, 0, 33);
            Path huge = dir.resolve("huge.png");
            Files.write(huge, big);
            check("over 1MB rejected", SkinFile.read(huge.toString()) == null);

            check("relative path rejected", SkinFile.read("ok.png") == null);
            check("non-normalized path rejected", SkinFile.read(dir.resolve("x").resolve("..").resolve("ok.png").toString()) == null);
            check("missing file rejected", SkinFile.read(dir.resolve("nope.png").toString()) == null);
            check("directory rejected", SkinFile.read(dir.toString()) == null);
            check("null/blank rejected", SkinFile.read(null) == null && SkinFile.read("  ") == null);

            try {
                Path link = dir.resolve("link.png");
                Files.createSymbolicLink(link, ok);
                check("symlink file rejected", SkinFile.read(link.toString()) == null);
                Path sub = dir.resolve("sub");
                Files.createSymbolicLink(sub, dir);
                check("file under symlinked dir rejected", SkinFile.read(sub.resolve("ok.png").toString()) == null);
            } catch (Exception | Error e) {
                System.out.println("skip symlink tests (cannot create symlinks here): " + e);
            }

            if (System.getProperty("os.name").startsWith("Windows")) { // junctions need no privilege
                Path j = dir.resolve("junction");
                Process pr = new ProcessBuilder("cmd", "/c", "mklink", "/J", j.toString(), dir.toString()).redirectErrorStream(true).start();
                pr.getInputStream().readAllBytes();
                check("junction created", pr.waitFor() == 0);
                check("file under junction rejected", SkinFile.read(j.resolve("ok.png").toString()) == null);
                Files.delete(j); // removes the junction only, not its target
            }
        } finally {
            try (var s = Files.walk(dir)) {
                s.sorted(java.util.Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
            }
        }
        if (failed > 0) {
            System.out.println(failed + " FAILED");
            System.exit(1);
        }
        System.out.println("all passed");
    }
}
