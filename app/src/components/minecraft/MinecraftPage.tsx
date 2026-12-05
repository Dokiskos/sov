import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  artSrc,
  confirmDialog,
  mcDelete,
  mcLaunch,
  mcListMods,
  mcOpenFolder,
  mcProfiles,
  mcRetry,
  mcTakeCrash,
  mcToggleMod,
  mcUndo,
  type McCrashed,
  type McProfileView,
  type McProgress,
  type ModEntry,
} from "../../api";
import { Ambient } from "../Art";
import type { Notify } from "../Toast";
import { ModsPanel } from "./ModsPanel";
import { NewProfileModal } from "./NewProfileModal";
import { ProfileList } from "./ProfileList";
import { ProfileSettings } from "./ProfileSettings";
import { ProfileStage } from "./ProfileStage";
import "./minecraft.css";

const HINT_KEY = "mc-launcher-hint";

interface Props {
  /** id of the watched game (a profile id while Minecraft runs) */
  running: string | null;
  onLaunched: (id: string) => void;
  notify: Notify;
}

export function MinecraftPage({ running, onLaunched, notify }: Props) {
  const [profiles, setProfiles] = useState<McProfileView[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [panel, setPanel] = useState<"mods" | "settings" | null>(null);
  const [adding, setAdding] = useState(false);
  const [crash, setCrash] = useState<McCrashed | null>(null);

  const reload = useCallback(() => {
    mcProfiles().then(setProfiles).catch((e) => notify(String(e)));
  }, [notify]);

  useEffect(() => {
    const showCrash = (c: McCrashed | null) => {
      if (!c) return;
      setCrash(c);
      setSelectedId(c.id);
      setPanel(null);
    };
    const offs = Promise.all([
      listen<McProgress>("mc-progress", ({ payload: p }) => {
        setProgress((m) => ({ ...m, [p.id]: p.percent }));
        if (p.step === "done" || p.step === "error") reload();
        if (p.step === "error" && p.message) notify(p.message);
      }),
      listen("mc-art", reload),
      listen<McCrashed>("mc-crashed", (e) => showCrash(e.payload)),
    ]);
    offs
      .then(() => {
        reload();
        return mcTakeCrash(); // a crash may have been reported while this window was closed
      })
      .then(showCrash)
      .catch((e) => notify(String(e)));
    return () => {
      offs.then((l) => l.forEach((off) => off())).catch(() => {});
    };
  }, [reload, notify]);

  const selected = profiles.find((p) => p.id === selectedId) ?? profiles[0];

  async function run(task: Promise<unknown>, done?: string) {
    try {
      await task;
      if (done) notify(done, "info");
    } catch (e) {
      notify(String(e));
    }
    reload();
  }

  async function play(p: McProfileView) {
    if (!localStorage.getItem(HINT_KEY)) {
      localStorage.setItem(HINT_KEY, "1");
      notify("Resmî Minecraft Launcher açılacak, orada Oyna'ya bas", "info");
    }
    try {
      await mcLaunch(p.id);
      onLaunched(p.id);
      reload(); // last played
    } catch (e) {
      notify(String(e));
    }
  }

  async function remove(p: McProfileView) {
    if (!(await confirmDialog(`"${p.name}" profili ve tüm dosyaları silinsin mi? Bu geri alınamaz.`))) return;
    setPanel(null);
    await run(mcDelete(p.id), "Profil silindi");
  }

  return (
    <div className={`mc${panel ? " with-panel" : ""}`}>
      <Ambient src={artSrc(selected?.art_src ?? null) ?? ""} />
      <ProfileList
        profiles={profiles}
        selectedId={selected?.id}
        progress={progress}
        onSelect={(id) => {
          setSelectedId(id);
          setPanel(null);
        }}
        onNew={() => setAdding(true)}
        onRetry={(id) => run(mcRetry(id))}
      />

      {selected ? (
        <ProfileStage
          key={selected.id}
          profile={selected}
          running={running === selected.id}
          percent={progress[selected.id]}
          onPlay={() => play(selected)}
          onMods={() => setPanel(panel === "mods" ? null : "mods")}
          onSettings={() => setPanel(panel === "settings" ? null : "settings")}
          onOpenFolder={() => run(mcOpenFolder(selected.id))}
          onUndo={() => run(mcUndo(selected.id), "Son değişiklik geri alındı")}
          onDelete={() => remove(selected)}
        >
          {crash?.id === selected.id && (
            <CrashBox
              crash={crash}
              notify={notify}
              onUndo={() => run(mcUndo(crash.id), "Son değişiklik geri alındı")}
              onDisable={(m) => run(mcToggleMod(crash.id, m.project_id, false), "Mod kapatıldı")}
              onOpenFolder={() => run(mcOpenFolder(crash.id))}
              onClose={() => setCrash(null)}
            />
          )}
        </ProfileStage>
      ) : (
        <section className="mc-stage mc-empty">
          <p className="empty-title">Henüz profil yok</p>
          <p className="empty-sub">Doki Client ile hazır bir profil kurun ya da kendi modpack'inizi getirin.</p>
          <button className="btn-primary" onClick={() => setAdding(true)}>+ Yeni profil</button>
        </section>
      )}

      {selected && panel && (
        <aside className="mc-panel" aria-label={panel === "mods" ? "Modlar" : "Ayarlar"}>
          <header>
            <h2>{panel === "mods" ? "Modlar" : "Ayarlar"}</h2>
            <button className="mc-x" aria-label="Kapat" onClick={() => setPanel(null)}>×</button>
          </header>
          {panel === "mods" ? (
            <ModsPanel key={selected.id} profile={selected} notify={notify} onChange={reload} />
          ) : (
            <ProfileSettings key={selected.id} profile={selected} notify={notify} onSaved={reload} onDelete={() => remove(selected)} />
          )}
        </aside>
      )}

      {adding && (
        <NewProfileModal
          notify={notify}
          onClose={() => setAdding(false)}
          onCreated={(p) => {
            setAdding(false);
            setProfiles((list) => [...list.filter((x) => x.id !== p.id), p]);
            setSelectedId(p.id);
            setPanel(null);
          }}
        />
      )}
    </div>
  );
}

// shortcut: crash reports name mods by display name and the index keeps only file names, so the
// suspect is matched by a normalized substring; upgrade when the mod index stores titles.
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

interface CrashProps {
  crash: McCrashed;
  notify: Notify;
  onUndo: () => void;
  onDisable: (mod: ModEntry) => void;
  onOpenFolder: () => void;
  onClose: () => void;
}

function CrashBox({ crash, notify, onUndo, onDisable, onOpenFolder, onClose }: CrashProps) {
  const [mods, setMods] = useState<ModEntry[]>([]);
  useEffect(() => {
    if (crash.suspects.length === 1) mcListMods(crash.id).then(setMods).catch((e) => notify(String(e)));
  }, [crash, notify]);
  const one = crash.suspects.length === 1 ? norm(crash.suspects[0]) : "";
  const suspect = one ? mods.find((m) => m.enabled && norm(m.file_name).includes(one)) : undefined;

  return (
    <div className="mc-crash" role="alert">
      <div className="mc-crash-head">
        <b>Oyun çöktü</b>
        <button className="mc-x" aria-label="Kapat" onClick={onClose}>×</button>
      </div>
      <p>{crash.description}</p>
      {crash.suspects.length > 0 && <p className="mc-crash-sus">Şüpheli modlar: {crash.suspects.join(", ")}</p>}
      <div className="field-row">
        <button className="btn" onClick={() => { onClose(); onUndo(); }}>Son değişikliği geri al</button>
        {suspect && <button className="btn" onClick={() => { onClose(); onDisable(suspect); }}>Modu kapat</button>}
        <button className="btn" onClick={onOpenFolder}>Klasörü aç</button>
      </div>
    </div>
  );
}
