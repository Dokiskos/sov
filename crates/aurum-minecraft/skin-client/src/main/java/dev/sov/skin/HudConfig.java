package dev.sov.skin;

import java.util.function.UnaryOperator;

/** In-game HUD options from the launcher's -Dsov.hud.* properties. Pure: no Minecraft classes. */
public final class HudConfig {
    public enum Corner { TL, TR, BL, BR }

    public final boolean fps, coords, direction, clock, ping, background;
    public final Corner corner;

    private HudConfig(boolean fps, boolean coords, boolean direction, boolean clock, boolean ping, boolean background, Corner corner) {
        this.fps = fps;
        this.coords = coords;
        this.direction = direction;
        this.clock = clock;
        this.ping = ping;
        this.background = background;
        this.corner = corner;
    }

    /** Null (HUD off) unless every option read is sane and at least one line is on. Unknown corner falls back to top-left. */
    public static HudConfig parse(UnaryOperator<String> get) {
        if (get == null || !"true".equals(get.apply("sov.hud"))) return null;
        boolean fps = flag(get, "fps"), coords = flag(get, "coords"), direction = flag(get, "direction");
        boolean clock = flag(get, "clock"), ping = flag(get, "ping");
        if (!(fps || coords || direction || clock || ping)) return null;
        return new HudConfig(fps, coords, direction, clock, ping, flag(get, "background"), corner(get.apply("sov.hud.corner")));
    }

    private static boolean flag(UnaryOperator<String> get, String key) {
        return "true".equals(get.apply("sov.hud." + key));
    }

    static Corner corner(String v) {
        if (v != null) {
            switch (v) {
                case "tr": return Corner.TR;
                case "bl": return Corner.BL;
                case "br": return Corner.BR;
                default: break;
            }
        }
        return Corner.TL;
    }
}
