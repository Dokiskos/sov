import { useEffect, useState } from "react";
import { LOADER_LABEL, type Loader, type VersionChoice } from "../../api";
import { LANG, t } from "../../i18n";

const loc = LANG === "tr" ? "tr-TR" : "en-US";
const date = (iso: string) => (iso ? new Date(iso).toLocaleDateString(loc, { dateStyle: "medium" }) : "");
const loaders = (v: VersionChoice) => v.loaders.map((l) => LOADER_LABEL[l as Loader] ?? l).join(" / ");

/** "Beta" / "Alpha" for a version that isn't a full release. */
export function Stability({ type }: { type: string }) {
  if (!type || type === "release") return null;
  return <span className={`mc-vtype ${type}`}>{type === "beta" ? "Beta" : "Alpha"}</span>;
}

/** One line for a version in a select: number, game versions, loaders, stability. */
export const versionLabel = (v: VersionChoice) =>
  [v.version_number || v.name, v.game_versions.slice(-3).join(", "), loaders(v), v.version_type !== "release" ? (v.version_type === "beta" ? "Beta" : "Alpha") : ""]
    .filter(Boolean)
    .join(" · ");

/** A version list (newest first) to install one of; `current` is marked. */
export function VersionList({ load, current, onPick, disabled }: { load: () => Promise<VersionChoice[]>; current?: string; onPick: (v: VersionChoice) => void; disabled: boolean }) {
  const [vs, setVs] = useState<VersionChoice[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    load()
      .then(setVs)
      .catch((e) => setErr(String(e)));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [query, setQuery] = useState("");
  const matches = vs?.filter((v) => versionLabel(v).toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="mc-vers">
      <div className="mc-vers-head">
        <b>{t("Versions")}</b>
        {vs && vs.length > 7 && <input type="search" className="input" placeholder={t("Filter versions")} aria-label={t("Filter versions")} value={query} onChange={(e) => setQuery(e.target.value)} />}
      </div>
      {err ? (
        <p className="mc-warn">{t(err)}</p>
      ) : !vs ? (
        <span className="spinner" />
      ) : !vs.length ? (
        <p className="field-help">{t("No version runs on this profile's game and loader.")}</p>
      ) : (
        <ul>
          {!matches?.length && <li>{t("No matches")}</li>}
          {matches?.map((v) => (
            <li key={v.id}>
              <button className={v.id === current ? "on" : ""} disabled={disabled || v.id === current} onClick={() => onPick(v)}>
                <b>{v.version_number || v.name}</b>
                <Stability type={v.version_type} />
                <small>
                  {[v.game_versions.slice(-3).join(", "), loaders(v), date(v.date_published)].filter(Boolean).join(" · ")}
                  {v.id === current && ` · ${t("Installed")}`}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
