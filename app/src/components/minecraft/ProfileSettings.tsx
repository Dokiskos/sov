import { useState } from "react";
import { mcExportProfile, mcUpdate, pickImage, type McProfileView, type McSettingsPatch } from "../../api";
import type { Notify } from "../Toast";
import { t } from "../../i18n";

interface Props {
  profile: McProfileView;
  /** the global offline name; null is Microsoft */
  player: string | null;
  notify: Notify;
  onSkins: () => void;
  onSaved: () => void;
  onDelete: () => void;
}

const num = (s: string) => (/^\d+$/.test(s) ? Number(s) : 0);

export function ProfileSettings({ profile: p, player, notify, onSkins, onSaved, onDelete }: Props) {
  const [exporting, setExporting] = useState(false);
  const [name, setName] = useState(p.name);
  const offline = !!player;
  const [auto, setAuto] = useState(p.ram_mb === null);
  const [ram, setRam] = useState(p.ram_mb ?? 4096);
  const [jvm, setJvm] = useState(p.jvm_args ?? "");
  const [width, setWidth] = useState(p.resolution ? String(p.resolution[0]) : "");
  const [height, setHeight] = useState(p.resolution ? String(p.resolution[1]) : "");

  async function update(patch: McSettingsPatch, done?: string) {
    try {
      await mcUpdate(p.id, patch);
      onSaved();
      if (done) notify(done, "info");
    } catch (e) {
      notify(t(String(e)));
    }
  }

  async function chooseArt() {
    try {
      const file = await pickImage();
      if (file) await update({ art: file });
    } catch (e) {
      notify(String(e));
    }
  }

  const [w, h] = [num(width), num(height)];
  const save = () =>
    update(
      {
        name: name.trim() || p.name,
        ram_mb: auto ? null : ram,
        jvm_args: jvm.trim() || null,
        resolution: w > 0 && h > 0 ? [w, h] : null,
      },
      "Settings saved",
    );

  return (
    <div className="mc-panel-body mc-settings">
      <label className="mc-field">
        <span className="field-label">{t("Name")}</span>
        <input className="input" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
      </label>

      <div className="mc-field">
        <label className="toggle">
          <span className="field-label">{t("RAM: automatic")}</span>
          <input type="checkbox" role="switch" className="switch" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
        </label>
        {!auto && (
          <label className="mc-ram">
            <input type="range" min={1024} max={16384} step={512} value={ram} aria-label="RAM (MB)" onChange={(e) => setRam(Number(e.target.value))} />
            <span>{ram} MB</span>
          </label>
        )}
      </div>

      <div className="mc-field">
        <span className="field-label">{t("Resolution")}</span>
        <div className="mc-res">
          <input className="input" inputMode="numeric" aria-label={t("Width")} placeholder={t("Width")} value={width} onChange={(e) => setWidth(e.target.value)} />
          <span>×</span>
          <input className="input" inputMode="numeric" aria-label={t("Height")} placeholder={t("Height")} value={height} onChange={(e) => setHeight(e.target.value)} />
        </div>
      </div>

      <details className="mc-field">
        <summary className="field-label">{t("Advanced")}</summary>
        <label className="mc-field">
          <span className="field-help">{t("Extra JVM arguments")}</span>
          <textarea className="input mc-jvm" disabled={offline} spellCheck={false} value={jvm} onChange={(e) => setJvm(e.target.value)} />
        </label>
        {offline && <p className="field-help">{t("Extra JVM arguments are only used by the official launcher.")}</p>}
      </details>

      <div className="field-row">
        <button className="btn-primary" onClick={save}>{t("Save")}</button>
      </div>

      <div className="mc-field">
        <span className="field-label">{t("Player skin")}</span>
        <button className="btn" onClick={onSkins}>{t("Skin wardrobe")}</button>
      </div>
      <div className="mc-field">
        <span className="field-label">{t("Image")}</span>
        <div className="field-row">
          <button className="btn" onClick={chooseArt}>{t("Choose image")}</button>
          {p.art && <button className="btn" onClick={() => update({ art: null })}>{t("Reset to default")}</button>}
        </div>
      </div>

      <div className="mc-field">
        <button className="btn" disabled={exporting || !p.launcher_version_id} onClick={async () => {
          setExporting(true);
          try {
            const path = await mcExportProfile(p.id);
            notify(t("Profile saved to {path}", { path }), "info");
          } catch (e) { notify(t(String(e))); }
          finally { setExporting(false); }
        }}>{exporting ? t("Exporting…") : t("Export .mrpack")}</button>
        <p className="field-help">{t("Share this file with a friend. It includes the game version, loader and enabled Modrinth mod links. Worlds, settings and accounts stay private.")}</p>
      </div>
      <div className="mc-field">
        <button className="btn mc-danger" onClick={onDelete}>{t("Delete profile")}</button>
      </div>
    </div>
  );
}
