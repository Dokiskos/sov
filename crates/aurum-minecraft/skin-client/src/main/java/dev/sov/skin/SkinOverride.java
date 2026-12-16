package dev.sov.skin;

import com.mojang.blaze3d.platform.NativeImage;
import java.util.Objects;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.renderer.texture.DynamicTexture;
import net.minecraft.core.ClientAsset;
import net.minecraft.resources.Identifier;
import net.minecraft.world.entity.player.PlayerModelType;
import net.minecraft.world.entity.player.PlayerSkin;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** Called by the mixin. Public so the mixin class (another package) can reach it. Client/render thread only. */
public final class SkinOverride {
    private static final Logger LOG = LoggerFactory.getLogger("sov-skin");
    private static final String NAME = System.getProperty("sov.skin.player");
    private static final String PATH = System.getProperty("sov.skin.path");
    private static final PlayerModelType MODEL =
            Boolean.parseBoolean(System.getProperty("sov.skin.slim")) ? PlayerModelType.SLIM : PlayerModelType.WIDE;

    private static boolean tried;
    private static ClientAsset.Texture body;
    private static ClientAsset.Texture lastCape, lastElytra;
    private static PlayerSkin lastResult;

    private SkinOverride() {}

    public static PlayerSkin apply(AbstractClientPlayer self, PlayerSkin original) {
        if (NAME == null || original == null) return original;
        Minecraft mc = Minecraft.getInstance();
        // Identity first (cheap, runs for every player); texture work only on the render thread.
        if (mc == null || self != mc.player || !mc.isSameThread()) return original;
        if (!SkinGuard.applies(self, mc.player, mc.getUser() == null ? null : mc.getUser().getName(), NAME)) return original;
        if (!tried) {
            tried = true;
            body = load(mc);
        }
        if (body == null) return original;
        if (lastResult == null || !Objects.equals(lastCape, original.cape()) || !Objects.equals(lastElytra, original.elytra())) {
            lastCape = original.cape();
            lastElytra = original.elytra();
            lastResult = new PlayerSkin(body, lastCape, lastElytra, MODEL, false); // locally supplied, so never "secure"
        }
        return lastResult;
    }

    private static ClientAsset.Texture load(Minecraft mc) {
        byte[] bytes = SkinFile.read(PATH);
        if (bytes == null) {
            LOG.warn("local skin missing or invalid; keeping the normal skin");
            return null;
        }
        try {
            NativeImage img = NativeImage.read(bytes);
            if (img.getWidth() != 64 || img.getHeight() != 64) {
                img.close();
                return null;
            }
            Identifier id = Identifier.fromNamespaceAndPath("sov_skin", "local/player");
            mc.getTextureManager().register(id, new DynamicTexture(() -> "sov_skin/local", img));
            return new ClientAsset.ResourceTexture(id, id);
        } catch (Exception e) {
            LOG.warn("local skin failed to load: {}", e.toString());
            return null;
        }
    }
}
