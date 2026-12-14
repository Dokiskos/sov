import { t } from "../../i18n";
import { McIcon } from "./Catalog";

export function AccountBadge({ player }: { player?: string | null }) {
  return <span className="mc-account-badge">
    {player ? <McIcon name="offline" /> : <i className="mc-ms" aria-hidden />}
    {player ? t("Offline") + " · " + player : "Microsoft"}
  </span>;
}

export function AccountChoice({ offline, onChange }: { offline: boolean; onChange: (local: boolean) => void }) {
  return <div role="group" aria-label={t("Account type")} className="mc-accounts">
    <button type="button" aria-pressed={!offline} aria-label="Microsoft" onClick={() => onChange(false)}>
      <i className="mc-ms" aria-hidden />
      <span><b>Microsoft</b><small>{t("Sign in through Minecraft Launcher")}</small></span>
      {!offline && <McIcon name="check" />}
    </button>
    <button type="button" aria-pressed={offline} aria-label={t("Offline")} onClick={() => onChange(true)}>
      <McIcon name="offline" />
      <span><b>{t("Offline")}</b><small>{t("Local name and installed versions")}</small></span>
      {offline && <McIcon name="check" />}
    </button>
  </div>;
}
