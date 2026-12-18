import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import {
  confirmDialog,
  LAUNCHER_MISSING,
  mcAutoBackup,
  mcDelete,
  mcInstallLauncher,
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
import { AccountSwitcher } from "./AccountChoice";
import { useAccounts } from "./accounts";
import { JoinServer, type ServerLink } from "./JoinServer";
import { HudPanel } from "./HudPanel";
import { hudFor } from "./hud";
import { ModsPanel } from "./ModsPanel";
import { ServerPanel } from "./ServerPanel";
import { autoBackupOn, WorldsPanel } from "./WorldsPanel";
import { LaunchToast, type LaunchInfo } from "./LaunchToast";
import { NewProfileModal } from "./NewProfileModal";
import { HOME_NAV, ProfileList, type ListNav } from "./ProfileList";
import { ProfileSettings } from "./ProfileSettings";
import { profileArt, ProfileStage } from "./ProfileStage";
import "./minecraft.css";
import "./home.css";
import { Wardrobe } from "./Wardrobe";
import { t } from "../../i18n";

const HINT_KEY = "mc-launcher-hint";

interface Props {
  /** id of the watched game (a profile id while Minecraft runs) */
  running: string | null;
  onLaunched: (id: string) => void;
  notify: Notify;
  /** a crash App already took from the backend (mc_take_crash hands it out once) */
  initialCrash?: McCrashed | null;
  invite?: ServerLink | null;
  onInviteTaken?: () => void;
}

const PANEL_TITLE = { mods: "Mods", settings: "Settings", server: "Server", worlds: "Worlds", hud: "In-game HUD" } as const;

export function MinecraftPage({ running, onLaunched, notify, initialCrash = null, invite, onInviteTaken }: Props) {
  const [join, setJoin] = useState<ServerLink | null>(null);
  useEffect(() => {
    if (invite) { setJoin(invite); onInviteTaken?.(); }
  }, [invite, onInviteTaken]);
  const [profiles, setProfiles] = useState<McProfileView[]>([]);
  const [selectedId, setSelectedId] = useState<string | undefined>(initialCrash?.id);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [listNav, setListNav] = useState<ListNav>(HOME_NAV);
  const [wardrobeId, setWardrobeId] = useState<string>();
  const wardrobe = profiles.find(p => p.id === wardrobeId);
  const [panel, setPanel] = useState<"mods" | "settings" | "server" | "worlds" | "hud" | null>(null);
  const [adding, setAdding] = useState<"new" | "packs" | null>(null);
  const [crash, setCrash] = useState<McCrashed | null>(initialCrash);
  const [tookCrash] = useState(initialCrash !== null); // read once at mount
  /** profile whose launch found no official launcher (install dialog open) */
  const [missing, setMissing] = useState<McProfileView | null>(null);
  /** a launch is being prepared (the first offline launch can download files); blocks a second one */
  const [starting, setStarting] = useState(false);
  const startLock = useRef(false);
  const [launching, setLaunching] = useState<LaunchInfo | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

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
      // A friend's profile synced from a chat or the party: a new profile or new mods to show.
      listen("mc-profile-added", () => reload()),
      listen<{ step: string }>("mc-sync-progress", ({ payload: p }) => { if (p.step === "done") reload(); }),
      listen<McCrashed>("mc-crashed", (e) => showCrash(e.payload)),
      // Real launch stages; ignored unless this page started a launch (setup uses "mc-progress").
      listen<LaunchInfo>("mc-launch-progress", ({ payload: p }) => { if (startLock.current) setLaunching(p); }),
    ]);
    offs
      .then(() => {
        reload();
        // A crash may have been reported while this page was closed (unless App already took it).
        return tookCrash ? null : mcTakeCrash();
      })
      .then(showCrash)
      .catch((e) => notify(String(e)));
    return () => {
      offs.then((l) => l.forEach((off) => off())).catch(() => {});
    };
  }, [reload, notify, tookCrash]);

  const selected = profiles.find((p) => p.id === selectedId);
  const accounts = useAccounts(profiles);
  const player = accounts.active;
  const account = <AccountSwitcher accounts={accounts} disabled={starting || !!running} />;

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
    if (!player && !localStorage.getItem(HINT_KEY)) {
      localStorage.setItem(HINT_KEY, "1");
      notify(t("The official Minecraft Launcher will open; press Play there"), "info");
    }
    await launch(p, false);
  }

  /** `retried`: the launcher was just installed, so a missing one is not offered again. */
  async function launch(p: McProfileView, retried: boolean, address?: string) {
    if (startLock.current) return;
    startLock.current = true;
    setStarting(true);
    clearTimeout(toastTimer.current);
    setLaunching({ id: p.id, stage: "checking" });
    try {
      if (autoBackupOn(p.id)) {
        try {
          await mcAutoBackup(p.id);
        } catch (e) {
          setLaunching(null);
          const msg = t("Launch stopped: the automatic world backup failed ({reason}). Turn it off in Worlds to play without it.", { reason: t(String(e)) });
          if (address) throw msg;
          notify(msg);
          return;
        }
      }
      await mcLaunch(p.id, address, player, hudFor(p, player));
      setJoin(null);
      onLaunched(p.id);
      reload(); // last played
      setLaunching({ id: p.id, stage: "done" });
      toastTimer.current = setTimeout(() => setLaunching(null), 2500); // only how long the success note stays
    } catch (e) {
      setLaunching(null);
      if (address) throw e;
      if (e === LAUNCHER_MISSING) setJoin(null);
      if (e !== LAUNCHER_MISSING) notify(t(String(e)));
      else if (!retried) setMissing(p);
      else notify(t("Minecraft Launcher was installed but could not be found; try restarting SOV"));
    } finally {
      startLock.current = false;
      setStarting(false);
    }
  }

  async function remove(p: McProfileView) {
    if (!(await confirmDialog(t('Delete the "{name}" profile and all its files (including worlds)? This cannot be undone.', { name: p.name })))) return;
    setPanel(null);
    await run(mcDelete(p.id), "Profile deleted");
  }

  return (
    <div className={`mc${panel && panel !== "mods" ? " with-panel" : ""}`}>
      <Ambient src={(selected && profileArt(selected)) ?? ""} />
      {selected && panel === "mods" ? (
        <ModsPanel onPacks={() => setAdding("packs")} key={selected.id} profile={selected} running={running === selected.id} notify={notify} onChange={reload} onBack={() => setPanel(null)} />
      ) : selected ? (
        <ProfileStage
          key={selected.id}
          profile={selected}
          running={running === selected.id}
          percent={progress[selected.id]}
          player={player}
          starting={starting}
          account={account}
          onPlay={() => play(selected)}
          onMods={() => setPanel(panel === "mods" ? null : "mods")}
          onSettings={() => setPanel(panel === "settings" ? null : "settings")}
          onServer={() => setPanel(panel === "server" ? null : "server")}
          onSkins={() => setWardrobeId(selected.id)}
          onWorlds={() => setPanel(panel === "worlds" ? null : "worlds")}
          onHud={() => setPanel(panel === "hud" ? null : "hud")}
          onOpenFolder={() => run(mcOpenFolder(selected.id))}
          onUndo={() => run(mcUndo(selected.id), "Last change undone")}
          onDelete={() => remove(selected)}
          onBack={() => {
            setSelectedId(undefined);
            setPanel(null);
          }}
        >
          {crash?.id === selected.id && (
            <CrashBox
              crash={crash}
              notify={notify}
              onUndo={() => run(mcUndo(crash.id), "Last change undone")}
              onDisable={(m) => run(mcToggleMod(crash.id, m.project_id, false), "Mod disabled")}
              onOpenFolder={() => run(mcOpenFolder(crash.id))}
              onClose={() => setCrash(null)}
            />
          )}
        </ProfileStage>
      ) : (
        <ProfileList
          profiles={profiles}
          nav={listNav}
          onNav={setListNav}
          progress={progress}
          onSelect={(id) => {
            setSelectedId(id);
            setPanel(null);
          }}
          onJoin={() => setJoin({ name: "", address: "" })}
          onNew={() => setAdding("new")}
          onPacks={() => setAdding("packs")}
          onPanel={(id, section) => {
            if (section === "skins") setWardrobeId(id);
            else { setSelectedId(id); setPanel(section); }
          }}
          onManage={(id) => { setSelectedId(id); setPanel("mods"); }}
          onPlay={play}
          running={running}
          starting={starting}
          account={account}
          onRetry={(id) => run(mcRetry(id))}
        />
      )}

      {selected && panel && panel !== "mods" && (
        <aside className="mc-panel" aria-label={t(PANEL_TITLE[panel])}>
          <header>
            <h2>{t(PANEL_TITLE[panel])}</h2>
            <button className="mc-x" aria-label={t("Close")} onClick={() => setPanel(null)}>×</button>
          </header>
          {panel === "worlds" ? (
            <WorldsPanel key={selected.id} profile={selected} running={running === selected.id} notify={notify} />
          ) : panel === "hud" ? (
            <HudPanel key={selected.id} profile={selected} player={player} />
          ) : panel === "server" ? (
            <ServerPanel key={selected.id} id={selected.id} worldsOf={selected.id} notify={notify} />
          ) : (
            <ProfileSettings key={selected.id} profile={selected} player={player} onSkins={() => setWardrobeId(selected.id)} notify={notify} onSaved={reload} onDelete={() => remove(selected)} />
          )}
        </aside>
      )}

      {launching && <LaunchToast info={launching} name={profiles.find((x) => x.id === launching.id)?.name ?? ""} />}
      {wardrobe && <Wardrobe key={JSON.stringify([wardrobe.id, player])} profile={wardrobe} player={player}
        blocked={starting || !!running} onClose={() => setWardrobeId(undefined)} onSaved={() => {
          setWardrobeId(undefined);
          reload();
          notify(t("Skin saved. Restart the game to see it."), "info");
        }} />}
      {join && <JoinServer initial={join} profiles={profiles} player={player} running={!!running || starting} onClose={() => setJoin(null)}
        onJoin={(p, address) => launch(p, false, address)} />}
      {missing && (
        <InstallLauncherModal
          onClose={() => setMissing(null)}
          onInstalled={() => {
            setMissing(null);
            notify(t("Launcher installed. Sign in with your Microsoft account the first time it opens."), "info");
            launch(missing, true);
          }}
        />
      )}

      {adding && createPortal(
        <NewProfileModal
          browsePacks={adding === "packs"}
          player={player}
          notify={notify}
          onClose={() => setAdding(null)}
          onCreated={(p) => {
            setAdding(null);
            setProfiles((list) => [...list.filter((x) => x.id !== p.id), p]);
            setSelectedId(p.id);
            setPanel(null);
          }}
        />, document.body,
      )}
    </div>
  );
}

/** Offers to install the official launcher with winget (mc_install_launcher). */
function InstallLauncherModal({ onClose, onInstalled }: { onClose: () => void; onInstalled: () => void }) {
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function install() {
    setInstalling(true);
    setError(null);
    try {
      await mcInstallLauncher();
      onInstalled();
    } catch (e) {
      setError(String(e));
      setInstalling(false);
    }
  }

  return (
    <div className="mc-backdrop" onPointerDown={(e) => e.target === e.currentTarget && !installing && onClose()}>
      <div className="mc-modal mc-modal-narrow" role="dialog" aria-modal="true" aria-labelledby="mc-launcher-title">
        <h1 id="mc-launcher-title">{t("Minecraft Launcher is not installed")}</h1>
        <p className="mc-modal-sub">
          {t("SOV can install Microsoft's official, free Minecraft Launcher for you. By installing it you accept the Microsoft license terms for the Minecraft Launcher.")}
        </p>
        {installing && <p role="status">{t("Installing Minecraft Launcher…")}</p>}
        {error && <p className="mc-modal-error" role="alert">{error}</p>}
        <div className="mc-foot">
          <button className="btn" disabled={installing} onClick={onClose}>{t("Cancel")}</button>
          <button className="btn-primary" disabled={installing} onClick={install}>{t("Install")}</button>
        </div>
      </div>
    </div>
  );
}

// shortcut: crash reports name mods by display name and the index keeps only file names, so the
// suspect is matched by its normalized name; upgrade when the mod index stores titles.
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The one enabled mod whose file starts with the suspect, else the only one containing it; none if ambiguous. */
function suspectMod(mods: ModEntry[], suspect: string): ModEntry | undefined {
  const s = norm(suspect);
  if (!s) return undefined;
  const on = mods.filter((m) => m.enabled);
  const starts = on.filter((m) => norm(m.file_name).startsWith(s));
  const contains = on.filter((m) => norm(m.file_name).includes(s));
  const pick = starts.length > 0 ? starts : contains;
  return pick.length === 1 ? pick[0] : undefined;
}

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
  const suspect = crash.suspects.length === 1 ? suspectMod(mods, crash.suspects[0]) : undefined;

  return (
    <div className="mc-crash" role="alert">
      <div className="mc-crash-head">
        <b>{t("The game crashed")}</b>
        <button className="mc-x" aria-label={t("Close")} onClick={onClose}>×</button>
      </div>
      <p>{crash.description}</p>
      {crash.suspects.length > 0 && <p className="mc-crash-sus">Suspected mods: {crash.suspects.join(", ")}</p>}
      <div className="field-row">
        <button className="btn" onClick={() => { onClose(); onUndo(); }}>{t("Undo last change")}</button>
        {suspect && <button className="btn" onClick={() => { onClose(); onDisable(suspect); }}>Disable: {suspect.file_name}</button>}
        <button className="btn" onClick={onOpenFolder}>{t("Open folder")}</button>
      </div>
    </div>
  );
}
