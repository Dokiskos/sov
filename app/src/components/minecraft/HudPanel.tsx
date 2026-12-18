import { useState } from "react";
import type { McProfileView } from "../../api";
import { t } from "../../i18n";
import { CORNERS, DEFAULT_HUD, HUD_ITEMS, hudCompatible, loadHud, saveHud, type HudCorner, type HudSetting } from "./hud";

const LABEL = { fps: "FPS", coords: "XYZ coordinates", direction: "Direction", clock: "Clock", ping: "Ping" } as const;
const SAMPLE = { fps: "FPS 144", coords: "XYZ 128.5 / 64.0 / -302.2", direction: "North (-Z)", clock: "14:32", ping: "38 ms" } as const;
const CORNER_LABEL: Record<HudCorner, string> = { tl: "Top left", tr: "Top right", bl: "Bottom left", br: "Bottom right" };

interface Props { profile: McProfileView; player: string | null }

/** In-game HUD editor for one profile. Saved on every change; sent to the game only at launch. */
export function HudPanel({ profile, player }: Props) {
  const [s, setS] = useState<HudSetting>(() => loadHud(profile.id));
  const ok = hudCompatible(profile, player);
  const set = (patch: Partial<HudSetting>) => {
    const next = { ...s, ...patch };
    setS(next);
    saveHud(profile.id, next);
  };
  const shown = HUD_ITEMS.filter((k) => s[k]);

  return (
    <div className="mc-panel-body mc-hud">
      <p className="field-help">{t("Show live info over the game while you play. Works with offline Fabric 26.2 and 26.3 (including patch versions like 26.2.1). Applied the next time you launch.")}</p>
      {!ok && <p className="mc-hud-warn" role="status">{t("Not available for this profile: it needs an offline account and the Fabric loader on Minecraft 26.2 or 26.3.")}</p>}

      <label className="toggle">
        <span className="field-label">{t("Enable HUD")}</span>
        <input type="checkbox" role="switch" className="switch" checked={s.enabled} disabled={!ok} onChange={(e) => set({ enabled: e.target.checked })} />
      </label>

      <fieldset className="mc-hud-set" disabled={!ok}>
        <legend className="field-label">{t("Show")}</legend>
        {HUD_ITEMS.map((k) => (
          <label key={k} className="toggle">
            <span>{t(LABEL[k])}</span>
            <input type="checkbox" role="switch" className="switch" checked={s[k]} onChange={(e) => set({ [k]: e.target.checked })} />
          </label>
        ))}
        <label className="toggle">
          <span>{t("Background")}</span>
          <input type="checkbox" role="switch" className="switch" checked={s.background} onChange={(e) => set({ background: e.target.checked })} />
        </label>
      </fieldset>

      <div className="mc-field" role="radiogroup" aria-label={t("Position")}>
        <span className="field-label">{t("Position")}</span>
        <div className="mc-hud-corners">
          {CORNERS.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={s.corner === c} disabled={!ok}
              className={`btn${s.corner === c ? " on" : ""}`} onClick={() => set({ corner: c })}>{t(CORNER_LABEL[c])}</button>
          ))}
        </div>
      </div>

      <div className="mc-field">
        <span className="field-label">{t("Preview")}</span>
        <div className="mc-hud-preview" role="img" aria-label={t("HUD preview with sample data")}>
          {shown.length > 0 && (
            <ul className={`mc-hud-box ${s.corner}${s.background ? " bg" : ""}`}>
              {shown.map((k) => <li key={k}>{SAMPLE[k]}</li>)}
            </ul>
          )}
        </div>
        <p className="field-help">{t("Sample data; real values appear in the game.")}</p>
      </div>

      <div className="field-row">
        <button className="btn" onClick={() => set({ ...DEFAULT_HUD })}>{t("Reset to default")}</button>
      </div>
    </div>
  );
}
