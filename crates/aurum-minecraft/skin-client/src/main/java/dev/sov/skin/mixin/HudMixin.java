package dev.sov.skin.mixin;

import dev.sov.skin.HudOverlay;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.Hud;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(Hud.class)
public abstract class HudMixin {
    // require = 0: if a future game changes this method, only the HUD is lost (the skin mixin must still load).
    @Inject(method = "extractRenderState", at = @At("TAIL"), remap = false, require = 0)
    private void sov$hud(GuiGraphicsExtractor graphics, DeltaTracker delta, CallbackInfo ci) {
        HudOverlay.render((Hud) (Object) this, graphics, delta);
    }
}
