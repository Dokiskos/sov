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
