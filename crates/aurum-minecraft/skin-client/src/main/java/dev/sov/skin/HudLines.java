package dev.sov.skin;

import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;

/** Text and placement of the HUD. Pure: values come in as plain arguments. */
public final class HudLines {
    static final int MARGIN = 4, PAD = 2, LINE_GAP = 1;

    private HudLines() {}

    /** @param ping latency in ms, or null when unknown (singleplayer, no connection). */
    public static List<String> build(HudConfig c, int fps, Integer ping, int x, int y, int z, String direction, LocalTime now) {
        List<String> out = new ArrayList<>();
        if (c == null) return out;
        if (c.fps) out.add(Math.max(fps, 0) + " FPS");
        if (c.ping && ping != null && ping >= 0) out.add(ping + " ms");
        if (c.coords) out.add("XYZ " + x + " " + y + " " + z);
        if (c.direction && direction != null && !direction.isEmpty()) {
            out.add(Character.toUpperCase(direction.charAt(0)) + direction.substring(1).toLowerCase());
        }
        if (c.clock && now != null) out.add(String.format("%02d:%02d", now.getHour(), now.getMinute()));
        return out;
    }

    /** Top-left of a w x h box (padding included) in a gui of the given size; clamped so it never leaves the screen. */
    public static int[] origin(HudConfig.Corner corner, int guiW, int guiH, int w, int h) {
        boolean right = corner == HudConfig.Corner.TR || corner == HudConfig.Corner.BR;
        boolean bottom = corner == HudConfig.Corner.BL || corner == HudConfig.Corner.BR;
        int x = right ? guiW - MARGIN - w : MARGIN;
        int y = bottom ? guiH - MARGIN - h : MARGIN;
        return new int[] {Math.max(0, x), Math.max(0, y)};
    }
}
