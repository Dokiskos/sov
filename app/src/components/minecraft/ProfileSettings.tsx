import { useState } from "react";
import { mcUpdate, pickImage, type McProfileView, type McSettingsPatch } from "../../api";
import type { Notify } from "../Toast";

interface Props {
  profile: McProfileView;
  notify: Notify;
  onSaved: () => void;
  onDelete: () => void;
}

const num = (s: string) => (/^\d+$/.test(s) ? Number(s) : 0);

export function ProfileSettings({ profile: p, notify, onSaved, onDelete }: Props) {
  const [name, setName] = useState(p.name);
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
      notify(String(e));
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
      "Ayarlar kaydedildi",
    );

  return (
    <div className="mc-panel-body mc-settings">
      <label className="mc-field">
        <span className="field-label">Ad</span>
        <input className="input" value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
      </label>

      <div className="mc-field">
        <label className="toggle">
          <span className="field-label">RAM: otomatik</span>
          <input type="checkbox" role="switch" className="switch" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
        </label>
        <p className="field-help">Otomatik: bilgisayarın belleğine ve mod sayısına göre her açılışta hesaplanır.</p>
        {!auto && (
          <label className="mc-ram">
            <input type="range" min={1024} max={16384} step={512} value={ram} aria-label="RAM (MB)" onChange={(e) => setRam(Number(e.target.value))} />
            <span>{ram} MB</span>
          </label>
        )}
      </div>

      <div className="mc-field">
        <span className="field-label">Çözünürlük</span>
        <div className="mc-res">
          <input className="input" inputMode="numeric" aria-label="Genişlik" placeholder="Genişlik" value={width} onChange={(e) => setWidth(e.target.value)} />
          <span>×</span>
          <input className="input" inputMode="numeric" aria-label="Yükseklik" placeholder="Yükseklik" value={height} onChange={(e) => setHeight(e.target.value)} />
        </div>
        <p className="field-help">Boş bırakılırsa oyunun varsayılanı kullanılır.</p>
      </div>

      <details className="mc-field">
        <summary className="field-label">Gelişmiş</summary>
        <label className="mc-field">
          <span className="field-help">Ek JVM argümanları</span>
          <textarea className="input mc-jvm" spellCheck={false} value={jvm} onChange={(e) => setJvm(e.target.value)} />
        </label>
      </details>

      <div className="field-row">
        <button className="btn-primary" onClick={save}>Kaydet</button>
      </div>

      <div className="mc-field">
        <span className="field-label">Görsel</span>
        <div className="field-row">
          <button className="btn" onClick={chooseArt}>Görsel seç</button>
          {p.art && <button className="btn" onClick={() => update({ art: null })}>Varsayılana dön</button>}
        </div>
      </div>

      <div className="mc-field">
        <button className="btn mc-danger" onClick={onDelete}>Profili sil</button>
      </div>
    </div>
  );
}
