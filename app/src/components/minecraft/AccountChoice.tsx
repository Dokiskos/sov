import { useEffect, useRef, useState } from "react";
import { t } from "../../i18n";
import { Landscape } from "./Landscape";
import "./account.css";
import { McIcon } from "./Catalog";
import { validPlayerName, type Accounts } from "./accounts";

export function AccountBadge({ player }: { player?: string | null }) {
  return <span className="mc-account-badge">
    {player ? <McIcon name="offline" /> : <i className="mc-ms" aria-hidden />}
    {player ? t("Offline") + " · " + player : "Microsoft"}
  </span>;
}

function Avatar({ player }: { player: string | null }) {
  if (!player) return <span className="identity-avatar"><i className="mc-ms" aria-hidden /></span>;
  const seed = [...player].reduce((v, c) => v * 31 + c.charCodeAt(0) | 0, 0);
  const tint = ["#f6c867", "#92dad4", "#e6a0a9", "#b5b2ff"][seed & 3];
  return (
    <span className="identity-avatar" aria-hidden>
      <svg viewBox="0 0 16 16" shapeRendering="crispEdges">
        <path fill={tint} d="M0 0h16v16H0z" />
        <path fill="#000" opacity=".17" d="M0 0h3v3H0zm11 1h3v2h-3zM0 11h16v5H0z" />
        <path fill="#fff" opacity=".45" d="M4 1h6v1H4zM1 4h1v4H1z" />
        <path fill="#292834" d="M2 6h12v5H2zM1 7h1v3H1zm13 0h1v3h-1zM6 12h4v1H6z" />
        <path fill="#fffce1" d="M4 7h2v2H4zm6 0h2v2h-2z" />
        <path fill="#101019" d="M3 10h10v1H3zM2 15h12v1H2z" />
      </svg>
    </span>
  );
}

type Step = "list" | "add" | "manage";

export function AccountSwitcher({ accounts: a, disabled }: { accounts: Accounts; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("list");
  const [removing, setRemoving] = useState<string>();
  const [draft, setDraft] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const others = [null, ...a.names].filter(name => name !== a.active);
  const removable = a.names.filter(name => !a.legacy.includes(name));
  const duplicate = a.names.includes(draft);
  const valid = validPlayerName(draft) && !duplicate;

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  function show(next: Step) {
    setRemoving(undefined);
    setStep(next);
  }

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (removing) setRemoving(undefined);
      else if (step !== "list") show("list");
      else close();
    };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key);
    box.current?.querySelector<HTMLElement>("[data-account-focus]")?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", key);
    };
  }, [open, step, removing]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

  const label = (name: string | null) => (
    <span className="identity-name">
      <b>{name ?? "Microsoft"}</b>
      <small>{name ? t("Offline") : t("Official Minecraft Launcher")}</small>
    </span>
  );
  const note = (
    <div className="identity-tip">
      <svg viewBox="0 0 24 24" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-9v.5" /></svg>
      {t("Inventory and progress can vary by account. Profiles stay the same.")}
    </div>
  );

  return (
    <div className="mc-acct" ref={box} onBlur={e => {
      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    }}>
      <button ref={trigger} className="identity-trigger" aria-haspopup="dialog" aria-expanded={open}
        aria-label={t("Account")} disabled={disabled} title={disabled ? t("Wait for the game to finish starting") : t("Account")}
        onClick={() => { show("list"); setOpen(!open); }}>
        <Avatar player={a.active} />
        <span>{a.active && <span className="identity-mode">{t("Offline")} · </span>}{a.active ?? "Microsoft"}</span>
        <svg viewBox="0 0 20 20" aria-hidden><path d="m5 8 5 5 5-5" /></svg>
      </button>
      {open && <div className="identity-pop" role="dialog" aria-label={t("Account")}>
        <div className="identity-title">
          {step !== "list" && <button aria-label={t("Back")} onClick={() => show("list")}><McIcon name="back" /></button>}
          <h2>{step === "add" ? t("Add offline account") : step === "manage" ? t("Manage accounts") : t("Minecraft accounts")}</h2>
          {step === "list" && removable.length > 0 &&
            <button aria-label={t("Manage accounts")} title={t("Manage accounts")} onClick={() => show("manage")}><McIcon name="settings" /></button>}
          <button aria-label={t("Close")} onClick={close}>
            <svg viewBox="0 0 20 20" aria-hidden><path d="m5 5 10 10M5 15 15 5" /></svg>
          </button>
        </div>
        {step === "list" ? <>
          <div className="identity-current" data-account-focus tabIndex={-1}>
            <Landscape seed={a.active ?? "Microsoft"} />
            <Avatar player={a.active} />
            {label(a.active)}
            <span className="identity-check" title={t("Active account")} aria-label={t("Active account")} role="img"><McIcon name="check" /></span>
          </div>
          {others.length > 0 && <div className="identity-options">
            {others.map(name => (
              <button key={name ?? ""} onClick={() => { a.select(name); close(); }}>
                <Avatar player={name} />
                {label(name)}
                <svg viewBox="0 0 20 20" aria-hidden><path d="m8 5 5 5-5 5" /></svg>
              </button>
            ))}
          </div>}
          <button className="identity-add" onClick={() => show("add")}>
            <svg viewBox="0 0 20 20" aria-hidden><path d="M10 3v14M3 10h14" /></svg>
            {t("Add offline account")}
          </button>
          {note}
        </> : step === "add" ? (
          <form onSubmit={e => {
            e.preventDefault();
            if (valid && a.add(draft)) { setDraft(""); close(); }
          }}>
            <label>{t("Player name")}
              <span className="identity-input">
                <Avatar player={draft || "SOV"} />
                <input data-account-focus aria-label={t("Player name")} placeholder={t("Offline player name")} value={draft}
                  maxLength={16} spellCheck={false} aria-invalid={!!draft && !valid} onChange={e => setDraft(e.target.value)} />
                <small>{draft.length}/16</small>
              </span>
            </label>
            <p aria-live="polite">{duplicate ? t("This account is already listed.") : t("Use 3–16 letters (A–Z), digits or underscores")}</p>
            <button className="btn-primary" type="submit" disabled={!valid}>{t("Add")}</button>
            {note}
          </form>
        ) : removing ? (
          <div className="identity-confirm">
            <p>{t("Remove {name} from this device? Your worlds and profiles will stay.", { name: removing })}</p>
            <button className="btn" data-account-focus onClick={() => setRemoving(undefined)}>{t("Cancel")}</button>
            <button className="btn" onClick={() => { a.remove(removing); show("list"); }}>{t("Remove")}</button>
          </div>
        ) : (
          <div className="identity-options">
            {removable.map((name, i) => (
              <button key={name} data-account-focus={i === 0 ? "" : undefined}
                aria-label={t("Remove {name}", { name })} onClick={() => setRemoving(name)}>
                <Avatar player={name} />
                {label(name)}
                <svg viewBox="0 0 20 20" aria-hidden><path d="M3 5h14M7 5V3h6v2M5 5l1 12h8l1-12M9 8v6m2-6v6" /></svg>
              </button>
            ))}
          </div>
        )}
      </div>}
    </div>
  );
}
