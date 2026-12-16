package dev.sov.skin;

/** Pure decision: may the local skin replace this player's skin? No Minecraft types, so it is unit-testable. */
public final class SkinGuard {
    private SkinGuard() {}

    /**
     * True only when {@code self} is the very same object as the local player (identity, never equals/name)
     * and the active account name equals the offline name SOV configured.
     */
    public static boolean applies(Object self, Object localPlayer, String accountName, String configuredName) {
        return self != null
                && self == localPlayer
                && configuredName != null
                && !configuredName.isEmpty()
                && configuredName.equals(accountName);
    }
}
