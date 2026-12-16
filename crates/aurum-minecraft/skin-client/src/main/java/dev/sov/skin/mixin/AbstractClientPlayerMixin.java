package dev.sov.skin.mixin;

import dev.sov.skin.SkinOverride;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.world.entity.player.PlayerSkin;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(AbstractClientPlayer.class)
public abstract class AbstractClientPlayerMixin {
    @Inject(method = "getSkin", at = @At("RETURN"), cancellable = true, remap = false)
    private void sov$localSkin(CallbackInfoReturnable<PlayerSkin> cir) {
        PlayerSkin original = cir.getReturnValue();
        PlayerSkin replaced = SkinOverride.apply((AbstractClientPlayer) (Object) this, original);
        // Untouched (remote players, no change): leave the return alone so other mods' injections are not disturbed.
        if (replaced != original) cir.setReturnValue(replaced);
    }
}
