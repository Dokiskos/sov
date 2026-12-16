package dev.sov.skin;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;

/** Reads and validates the local skin PNG. Pure JDK, unit-testable. */
public final class SkinFile {
    public static final int MAX_BYTES = 1024 * 1024;
    private static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'};

    private SkinFile() {}

    /** The file's bytes, or null if it is not an absolute, symlink-free, regular, <=1MB, 64x64 PNG. */
    public static byte[] read(String raw) {
        if (raw == null || raw.isBlank()) return null;
        try {
            Path p = Path.of(raw);
            if (!p.isAbsolute() || !p.equals(p.normalize())) return null;
            // Every component must be a plain file/dir: no symlinks, no junctions (isOther).
            for (Path q = p; q != null; q = q.getParent()) {
                if (q.getFileName() == null) continue; // root
                BasicFileAttributes a = Files.readAttributes(q, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
                if (a.isSymbolicLink() || a.isOther()) return null;
            }
            if (!Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS)) return null;
            byte[] b;
            try (InputStream in = Files.newInputStream(p, LinkOption.NOFOLLOW_LINKS)) {
                b = in.readNBytes(MAX_BYTES + 1);
            }
            return b.length <= MAX_BYTES && is64Png(b) ? b : null;
        } catch (IOException | InvalidPathException | SecurityException e) {
            return null;
        }
    }

    static boolean is64Png(byte[] b) {
        if (b.length < 24) return false;
        for (int i = 0; i < PNG.length; i++) if (b[i] != PNG[i]) return false;
        return be32(b, 16) == 64 && be32(b, 20) == 64; // IHDR width, height
    }

    private static int be32(byte[] b, int o) {
        return (b[o] & 255) << 24 | (b[o + 1] & 255) << 16 | (b[o + 2] & 255) << 8 | (b[o + 3] & 255);
    }
}
