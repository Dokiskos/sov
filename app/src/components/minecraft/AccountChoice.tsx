import { useEffect, useRef, useState } from "react";
import { t } from "../../i18n";
import { McIcon } from "./Catalog";
import { validPlayerName, type Accounts } from "./accounts";

export function AccountBadge({ player }: { player?: string | null }) {
  return <span className="mc-account-badge">
    {player ? <McIcon name="offline" /> : <i className="mc-ms" aria-hidden />}
    {player ? t("Offline") + " · " + player : "Microsoft"}
  </span>;
}

/** The global account picker: Microsoft (official launcher) or a saved offline name. */
export function AccountSwitcher({ accounts: a, disabled }: { accounts: Accounts; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); trigger.current?.focus(); } };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key);
    box.current?.querySelector<HTMLElement>(".mc-acct-pop button")?.focus(); // keyboard users land inside the list
    return () => { window.removeEventListener("pointerdown", away); window.removeEventListener("keydown", key); };
  }, [open]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  const pick = (name: string | null) => { a.select(name); setOpen(false); trigger.current?.focus(); };
  const add = () => { if (a.add(draft)) { setDraft(""); setOpen(false); trigger.current?.focus(); } };

  return <div className="mc-acct" ref={box}>
    <button ref={trigger} className="btn mc-acct-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={t("Account")} disabled={disabled}
      title={disabled ? t("Wait for the game to finish starting") : t("Account")} onClick={() => setOpen((o) => !o)}>
      <AccountBadge player={a.active} />
      <span aria-hidden>▾</span>
    </button>
    {open && <div className="mc-acct-pop" role="dialog" aria-label={t("Account")}>
      <button className="mc-acct-row" aria-pressed={!a.active} onClick={() => pick(null)}>
        <i className="mc-ms" aria-hidden />
        <span><b>Microsoft</b><small>{t("Official Minecraft Launcher")}</small></span>
        {!a.active && <McIcon name="check" />}
      </button>
      {a.names.map((n) => <div key={n} className="mc-acct-item">
        <button className="mc-acct-row" aria-pressed={a.active === n} onClick={() => pick(n)}>
          <McIcon name="offline" />
          <span><b>{n}</b><small>{t("Offline")}</small></span>
          {a.active === n && <McIcon name="check" />}
        </button>
        {!a.legacy.includes(n) && <button className="mc-x" aria-label={t("Remove {name}", { name: n })} onClick={() => a.remove(n)}>×</button>}
      </div>)}
      <form className="mc-acct-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input className="input" aria-label={t("Player name")} placeholder={t("Offline player name")} value={draft} maxLength={16} spellCheck={false}
          aria-invalid={!!draft && !validPlayerName(draft)} onChange={(e) => setDraft(e.target.value)} />
        <button className="btn" type="submit" disabled={!validPlayerName(draft)}>{t("Add")}</button>
      </form>
      <small className="field-help">{t("Use 3–16 letters (A–Z), digits or underscores")}</small>
      <p className="mc-warn">{t("Switching account can change the inventory and progress you see in existing worlds. Profiles are not changed.")}</p>
    </div>}
  </div>;
}
