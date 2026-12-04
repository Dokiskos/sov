import { useEffect, useState } from "react";
import { getSettings, setSettings, type Settings } from "../api";
import type { Notify } from "./Toast";

interface Props {
  onAddGame: () => void;
  onRescan: () => void;
  /** A scan (including its art fill) is running. */
  scanning: boolean;
  notify: Notify;
}

type Toggle = "hide_on_launch" | "restore_on_exit";

export function SettingsPage({ onAddGame, onRescan, scanning, notify }: Props) {
  const [key, setKey] = useState("");
  // What is stored: a toggle saves at once without also saving an unsaved, half-typed key.
  const [saved, setSaved] = useState<Settings>();

  useEffect(() => {
    getSettings()
      .then((s) => {
        setSaved(s);
        setKey(s.sgdb_api_key ?? "");
      })
      .catch((e) => notify(String(e)));
  }, [notify]);

  async function store(next: Settings, done?: string) {
    try {
      await setSettings(next);
      setSaved(next);
      if (done) notify(done, "info");
    } catch (e) {
      notify(String(e));
    }
  }

  const save = () => saved && store({ ...saved, sgdb_api_key: key.trim() || null }, "Ayarlar kaydedildi");

  function toggle(field: Toggle, label: string) {
    return (
      <label className="toggle">
        <span>{label}</span>
        <input
          type="checkbox"
          role="switch"
          className="switch"
          disabled={!saved}
          checked={saved?.[field] ?? true}
          onChange={(e) => saved && store({ ...saved, [field]: e.target.checked })}
        />
      </label>
    );
  }

  return (
    <section className="settings">
      <h1>Ayarlar</h1>

      <section className="set-card">
        <h2 className="field-label">Oyun sırasında</h2>
        <p className="field-help">
          Gizlenen Doki Launcher belleği oyuna bırakır; oyun açıkken görev çubuğundaki tepsi simgesinden açabilirsiniz.
        </p>
        {toggle("hide_on_launch", "Oyun açılınca Doki Launcher'ı gizle")}
        {toggle("restore_on_exit", "Oyun kapanınca Doki Launcher'ı geri aç")}
      </section>

      <section className="set-card">
        <label className="field-label" htmlFor="sgdb">SteamGridDB API anahtarı</label>
        <p className="field-help">Steam dışı oyunların logoları için. steamgriddb.com → Profil → Preferences → API</p>
        <div className="field-row">
          <input
            id="sgdb"
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
          />
          <button className="btn-primary" onClick={save}>Kaydet</button>
        </div>
      </section>

      <section className="set-card">
        <h2 className="field-label">Kütüphane</h2>
        <p className="field-help">Otomatik bulunmayan bir oyunu .exe dosyasıyla ekleyin ya da kurulu oyunları yeniden tarayın.</p>
        <div className="field-row">
          <button className="btn" onClick={onAddGame}>Oyun ekle (.exe)</button>
          <button className="btn" onClick={onRescan} disabled={scanning}>
            {scanning ? "Taranıyor…" : "Yeniden tara"}
          </button>
        </div>
      </section>
    </section>
  );
}
