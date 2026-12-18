package dev.sov.skin;

import java.time.LocalTime;
import java.util.List;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.Hud;
import net.minecraft.client.multiplayer.ClientPacketListener;
import net.minecraft.client.multiplayer.PlayerInfo;
import net.minecraft.core.BlockPos;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** Called by the Hud mixin each frame. Client/render thread only. */
public final class HudOverlay {
    private static final Logger LOG = LoggerFactory.getLogger("sov-hud");
    private static final HudConfig CONFIG = HudConfig.parse(System::getProperty);
    private static final int TEXT = 0xFFFFFFFF, BACK = 0x80000000;
    private static boolean broken;

    private HudOverlay() {}

    public static void render(Hud hud, GuiGraphicsExtractor g, DeltaTracker delta) {
        if (CONFIG == null || broken || hud == null || g == null) return;
        try {
            Minecraft mc = Minecraft.getInstance();
            if (mc == null || mc.player == null || hud.isHidden()) return;
            Font font = mc.font;
            if (font == null) return;
            BlockPos pos = mc.player.blockPosition();
            List<String> lines = HudLines.build(CONFIG, mc.getFps(), ping(mc), pos.getX(), pos.getY(), pos.getZ(),
                    String.valueOf(mc.player.getDirection()), LocalTime.now());
            if (lines.isEmpty()) return;
            int lineH = font.lineHeight + HudLines.LINE_GAP, textW = 0;
            for (String s : lines) textW = Math.max(textW, font.width(s));
            int w = textW + 2 * HudLines.PAD, h = lines.size() * lineH - HudLines.LINE_GAP + 2 * HudLines.PAD;
            int[] at = HudLines.origin(CONFIG.corner, g.guiWidth(), g.guiHeight(), w, h);
            if (CONFIG.background) g.fill(at[0], at[1], at[0] + w, at[1] + h, BACK);
            int y = at[1] + HudLines.PAD;
            for (String s : lines) {
                // Right corners align the text to the box edge.
                boolean right = CONFIG.corner == HudConfig.Corner.TR || CONFIG.corner == HudConfig.Corner.BR;
                int x = right ? at[0] + w - HudLines.PAD - font.width(s) : at[0] + HudLines.PAD;
                g.text(font, s, x, y, TEXT, true);
                y += lineH;
            }
        } catch (RuntimeException | LinkageError e) {
            broken = true; // one warning, then the HUD stays off for this run instead of failing every frame
            LOG.warn("HUD disabled: {}", e.toString());
        }
    }

    /** Null in singleplayer or when the server has not listed the player yet. */
    private static Integer ping(Minecraft mc) {
        if (!CONFIG.ping || mc.isLocalServer()) return null;
        ClientPacketListener conn = mc.getConnection();
        PlayerInfo info = conn == null ? null : conn.getPlayerInfo(mc.player.getUUID());
        return info == null ? null : info.getLatency();
    }
}
