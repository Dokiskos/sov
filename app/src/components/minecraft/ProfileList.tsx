import { LOADER_LABEL, type McProfileView } from "../../api";
import { ProfileArt } from "./ProfileStage";
import { t } from "../../i18n";

interface Props {
  profiles: McProfileView[];
  selectedId?: string;
  /** install percent by profile id (from "mc-progress") */
  progress: Record<string, number>;
  onSelect: (id: string) => void;
  onNew: () => void;
  onRetry: (id: string) => void;
}

/** Left column: "+ New profile", then Sovereign Client profiles and the user's own. */
export function ProfileList({ profiles, selectedId, progress, onSelect, onNew, onRetry }: Props) {
  const groups: [string, McProfileView[]][] = [
    ["Sovereign Client", profiles.filter((p) => p.kind === "doki_client")],
    ["My profiles", profiles.filter((p) => p.kind !== "doki_client")],
  ];
  return (
    <aside className="mc-list">
      <button className="btn-primary mc-new" onClick={onNew}>{t("+ New profile")}</button>
      {groups.map(
        ([title, list]) =>
          list.length > 0 && (
            <div key={title} role="group" aria-label={title}>
              <h2 className="mc-lh">{title}</h2>
              {list.map((p) => (
                <div key={p.id} className={`mc-li${p.id === selectedId ? " on" : ""}`}>
                  <button className="mc-li-main" aria-current={p.id === selectedId || undefined} onClick={() => onSelect(p.id)}>
                    <ProfileArt profile={p} className="mc-thumb" />
                    <span className="mc-li-text">
                      <span className="mc-li-name">{p.name}</span>
                      {p.kind === "rust" ? (
                        <small className="mc-sub mc-sub-rust">Rust engine · {p.mc_version}</small>
                      ) : (
                        <small className="mc-sub">{`${LOADER_LABEL[p.loader]} · ${p.mod_count === 1 ? t("1 mod") : t("{n} mods", { n: p.mod_count })}`}</small>
                      )}
                    </span>
                  </button>
                  {p.installing && (
                    <div className="mc-bar" role="progressbar" aria-label={t("Installing {name}", { name: p.name })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress[p.id] ?? 0}>
                      <i style={{ width: `${progress[p.id] ?? 0}%` }} />
                    </div>
                  )}
                  {!p.installing && p.error && (
                    <button className="mc-retry" title={p.error} onClick={() => onRetry(p.id)}>{t("Retry")}</button>
                  )}
                </div>
              ))}
            </div>
          ),
      )}
    </aside>
  );
}
