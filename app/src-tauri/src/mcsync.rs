//! Minecraft Sync: share a profile (game version, loader, Modrinth mods, packs and, if chosen,
//! safe settings files) with friends, a group or the party, and make the same profile from
//! someone's share. A sync always goes into a separate profile: the one this PC made from the
//! same share before (when the game version and loader still match), or a new one.
//!
//! Every file comes from Modrinth's CDN with the sharer's exact sha512, checked against
//! Modrinth's own record before the download and against the file after it. Mods the sharer has
//! that aren't on Modrinth (CurseForge-only or their own jars) are listed, never fetched. A
//! sync downloads everything first; only then does it change the profile, after a snapshot,
//! and any failure puts the profile back as it was. A cancel stops before the next file.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use aurum_mcsync::{check, files, pick_configs, plan, Checked, Detail, Have, HavePack, Manifest, Plan, Problem};
use aurum_minecraft::modrinth::{ModFile, Modrinth};
use aurum_minecraft::mods::{self, ModIndex};
use aurum_minecraft::packs::{self, PackKind};
use aurum_minecraft::{Loader, McProfile, ProfileKind};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha512};
use tauri::{AppHandle, Emitter, Manager};

use crate::friends::{call, off};
use crate::minecraft::{self as mc, McState};

/// Shares being synced on this PC, and the ones asked to stop.
static RUNNING: Mutex<Option<(HashSet<String>, HashSet<String>)>> = Mutex::new(None);

fn with_running<T>(f: impl FnOnce(&mut HashSet<String>, &mut HashSet<String>) -> T) -> T {
    let mut g = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
    let (run, stop) = g.get_or_insert_with(Default::default);
    f(run, stop)
}

fn share_id(s: &str) -> bool {
    s.len() == 16 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn loader_text(l: Loader) -> &'static str {
    match l {
        Loader::Vanilla => "vanilla",
        Loader::Fabric => "fabric",
        Loader::Forge => "forge",
        Loader::NeoForge => "neo_forge",
        Loader::Quilt => "quilt",
    }
}

fn loader_of(s: &str) -> Option<Loader> {
    Some(match s {
        "vanilla" => Loader::Vanilla,
        "fabric" => Loader::Fabric,
        "forge" => Loader::Forge,
        "neo_forge" => Loader::NeoForge,
        "quilt" => Loader::Quilt,
        _ => return None,
    })
}

fn sha512_of(path: &Path) -> Result<String, String> {
    let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut h = Sha512::new();
    std::io::copy(&mut f, &mut h).map_err(|e| e.to_string())?;
    Ok(format!("{:x}", h.finalize()))
}

// ---------- sharing ----------

/// What went into a share, and what couldn't.
#[derive(Serialize)]
pub struct Shared {
    id: String,
    mods: usize,
    packs: usize,
    configs: usize,
    /// mod jars that aren't on Modrinth (friends see their names only)
    local: Vec<String>,
    /// packs and settings files left out
    skipped: Vec<String>,
}

/// Jars in `mods/` (on or off) that the mod list doesn't know: added by hand or imported.
fn loose_jars(instance: &Path, idx: &ModIndex) -> Vec<String> {
    let known: Vec<&str> = idx.mods.iter().map(|m| m.file_name.as_str()).collect();
    files::loose_jars(&instance.join("mods"), &known)
}

/// The manifest of a profile, as friends will see it. Asks Modrinth for pack versions and titles.
fn build(p: &McProfile, instance: &Path, with_configs: bool, modrinth: &Modrinth) -> Result<(Manifest, Vec<String>), String> {
    let idx = ModIndex::load(instance);
    let mut local = loose_jars(instance, &idx);
    let mut mods = Vec::new();
    for m in &idx.mods {
        if aurum_mcsync::modrinth_id(&m.project_id) && aurum_mcsync::modrinth_id(&m.version_id) && m.sha512.len() == 128 {
            mods.push(aurum_mcsync::Item {
                project: m.project_id.clone(),
                version: m.version_id.clone(),
                file: m.file_name.clone(),
                sha512: m.sha512.to_ascii_lowercase(),
                enabled: m.enabled,
                title: String::new(),
            });
        } else if aurum_mcsync::file_name(&m.file_name, &[".jar"]) {
            local.push(m.file_name.clone());
        }
    }
    // names make the card readable; without them the ids still sync
    let ids: Vec<String> = mods.iter().map(|m| m.project.clone()).collect();
    if let Ok(infos) = modrinth.project_infos(&ids) {
        for m in &mut mods {
            if let Some(i) = infos.iter().find(|i| i.id == m.project) {
                m.title = i.title.chars().take(100).collect();
            }
        }
    }
    let mut skipped = Vec::new();
    let mut found = Vec::new();
    for e in packs::list(instance) {
        match sha512_of(&e.kind.dir(instance).join(&e.file_name)) {
            Ok(h) => found.push((e, h)),
            Err(_) => skipped.push(e.file_name.clone()),
        }
    }
    let hashes: Vec<String> = found.iter().map(|(_, h)| h.clone()).collect();
    let known = modrinth.by_sha512(&hashes).map_err(mc::err)?;
    let mut packs_out = Vec::new();
    for (e, h) in found {
        match known.get(&h) {
            Some((project, version)) if *project == e.project_id && aurum_mcsync::modrinth_id(version) => packs_out.push(aurum_mcsync::Pack {
                kind: match e.kind {
                    PackKind::ResourcePack => "resourcepack".into(),
                    PackKind::Shader => "shader".into(),
                },
                project: e.project_id.clone(),
                version: version.clone(),
                file: e.file_name.clone(),
                sha512: h,
                title: e.title.chars().take(100).collect(),
            }),
            _ => skipped.push(e.file_name.clone()),
        }
    }
    let configs = if with_configs {
        let (keep, left) = pick_configs(files::config_files(instance));
        skipped.extend(left);
        keep
    } else {
        vec![]
    };
    local.sort();
    local.dedup();
    local.truncate(aurum_mcsync::LOCAL_MAX);
    let m = Manifest {
        v: 1,
        name: p.name.trim().chars().take(64).collect(),
        kind: if p.kind == ProfileKind::DokiClient { "sov".into() } else { "custom".into() },
        mc: p.mc_version.clone(),
        loader: loader_text(p.loader).into(),
        loader_version: p.loader_version.clone(),
        mods,
        packs: packs_out,
        configs,
        local,
    };
    aurum_mcsync::validate(&m).map_err(|e| {
        log::warn!("minecraft sync: manifest refused: {e}");
        "This profile can't be shared".to_string()
    })?;
    Ok((m, skipped))
}

/// Shares a profile (or updates a share of it); `configs`: include safe settings files.
#[tauri::command]
pub async fn mc_sync_share(id: String, configs: bool, share: Option<String>, app: AppHandle) -> Result<Shared, String> {
    off(move || {
        if share.as_deref().is_some_and(|s| !share_id(s)) {
            return Err("Unknown profile".into());
        }
        let st = app.state::<McState>();
        let p = st.profile(&id)?;
        if p.launcher_version_id.is_none() {
            return Err("Finish setting up this profile first".into());
        }
        let (m, skipped) = build(&p, &st.paths.instance(&id), configs, &Modrinth::new())?;
        let mut body = json!({ "manifest": m });
        if let Some(s) = &share {
            body["id"] = json!(s);
        }
        let r = call(&app, reqwest::Method::POST, "/mc/shares", Some(body))?;
        let sid = r["id"].as_str().filter(|s| share_id(s)).ok_or("Unknown profile")?.to_string();
        Ok(Shared { id: sid, mods: m.mods.len(), packs: m.packs.len(), configs: m.configs.len(), local: m.local, skipped })
    })
    .await
}

#[tauri::command]
pub async fn mc_sync_shares(app: AppHandle) -> Result<Value, String> {
    off(move || call(&app, reqwest::Method::GET, "/mc/shares", None)).await
}

/// A share's card for a chat message: name, owner, game version, loader and mod count.
#[tauri::command]
pub async fn mc_sync_card(share: String, app: AppHandle) -> Result<Value, String> {
    if !share_id(&share) {
        return Err("Unknown profile".into());
    }
    off(move || {
        let mut v = call(&app, reqwest::Method::GET, &format!("/mc/shares/{share}"), None)?;
        if let Some(o) = v.as_object_mut() {
            o.remove("manifest");
        }
        Ok(v)
    })
    .await
}

#[tauri::command]
pub async fn mc_sync_unshare(share: String, app: AppHandle) -> Result<(), String> {
    if !share_id(&share) {
        return Err("Unknown profile".into());
    }
    off(move || call(&app, reqwest::Method::DELETE, &format!("/mc/shares/{share}"), None).map(|_| ())).await
}

/// The party's Minecraft profile and server; leader only (the server checks).
#[tauri::command]
pub async fn party_mc(share: Option<String>, server: Option<String>, app: AppHandle) -> Result<Value, String> {
    if share.as_deref().is_some_and(|s| !share_id(s)) {
        return Err("Unknown profile".into());
    }
    let server = server.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    off(move || call(&app, reqwest::Method::POST, "/party/mc", Some(json!({ "share": share, "server": server })))).await
}

// ---------- syncing ----------

/// A share as the server gives it.
#[derive(Deserialize)]
struct Fetched {
    id: String,
    owner: Owner,
    #[serde(default)]
    mine: bool,
    updated: i64,
    manifest: Value,
}

#[derive(Deserialize, Serialize, Clone)]
struct Owner {
    id: String,
    #[serde(default)]
    name: Option<String>,
}

fn fetch(app: &AppHandle, share: &str) -> Result<(Fetched, Manifest), String> {
    if !share_id(share) {
        return Err("Unknown profile".into());
    }
    let v = call(app, reqwest::Method::GET, &format!("/mc/shares/{share}"), None)?;
    let f: Fetched = serde_json::from_value(v).map_err(|_| aurum_mcsync::BAD.to_string())?;
    if f.id != share {
        return Err(aurum_mcsync::BAD.into());
    }
    let m = aurum_mcsync::parse(&f.manifest.to_string()).map_err(|e| {
        log::warn!("minecraft sync: share {share} refused: {e}");
        aurum_mcsync::BAD.to_string()
    })?;
    Ok((f, m))
}

/// `<instance>/.doki/sync.json`: which share a profile was made from.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct Link {
    share: String,
    owner: String,
    updated: i64,
}

fn link_path(instance: &Path) -> PathBuf {
    instance.join(".doki").join("sync.json")
}

fn link_of(instance: &Path) -> Option<Link> {
    std::fs::read(link_path(instance)).ok().and_then(|b| serde_json::from_slice(&b).ok())
}

/// The profile made from this share before, if it still has the shared version and loader.
fn synced_profile(app: &AppHandle, share: &str, m: &Manifest) -> Option<McProfile> {
    let st = app.state::<McState>();
    let profiles: Vec<McProfile> = mc::all_profiles(app);
    profiles.into_iter().find(|p| {
        link_of(&st.paths.instance(&p.id)).is_some_and(|l| l.share == share)
            && p.mc_version == m.mc
            && loader_text(p.loader) == m.loader
            && (m.loader == "vanilla" || m.loader_version.is_none() || p.loader_version == m.loader_version)
            && p.launcher_version_id.is_some()
    })
}

fn have(instance: &Path) -> (Vec<Have>, Vec<HavePack>) {
    let mods = ModIndex::load(instance)
        .mods
        .into_iter()
        .map(|m| Have { project: m.project_id, version: m.version_id, file: m.file_name, enabled: m.enabled })
        .collect();
    let packs = packs::list(instance).into_iter().map(|p| HavePack { project: p.project_id, file: p.file_name }).collect();
    (mods, packs)
}

fn details(m: &Manifest, modrinth: &Modrinth) -> Result<Vec<Detail>, String> {
    let ids: Vec<String> = m.mods.iter().map(|i| i.version.clone()).chain(m.packs.iter().map(|p| p.version.clone())).collect();
    modrinth.versions_by_id(&ids).map_err(mc::err)
}

/// What a sync of this share would do, for the dialog.
#[derive(Serialize)]
pub struct Preview {
    share: String,
    owner: Owner,
    mine: bool,
    name: String,
    mc: String,
    loader: String,
    loader_version: Option<String>,
    mods: usize,
    packs: usize,
    /// the profile it would update; None: a new one
    target: Option<String>,
    target_name: Option<String>,
    plan: Plan,
    problems: Vec<Problem>,
    /// the sync can go ahead (nothing missing from Modrinth, every hash matches)
    ok: bool,
    /// download size in bytes, from Modrinth's record
    bytes: u64,
    local: Vec<String>,
    titles: Vec<(String, String)>,
    running: bool,
}

fn titles(m: &Manifest) -> Vec<(String, String)> {
    m.mods.iter().map(|i| (i.project.clone(), i.title.clone())).chain(m.packs.iter().map(|p| (p.project.clone(), p.title.clone()))).filter(|(_, t)| !t.is_empty()).collect()
}

#[tauri::command]
pub async fn mc_sync_preview(share: String, app: AppHandle) -> Result<Preview, String> {
    off(move || {
        let (f, m) = fetch(&app, &share)?;
        let target = synced_profile(&app, &share, &m);
        let (have_mods, have_packs) = target.as_ref().map(|p| have(&app.state::<McState>().paths.instance(&p.id))).unwrap_or_default();
        let pl = plan(&m, &have_mods, &have_packs);
        let checked = check(&m, &details(&m, &Modrinth::new())?, &pl.downloads());
        Ok(Preview {
            share: share.clone(),
            owner: f.owner,
            mine: f.mine,
            name: m.name.clone(),
            mc: m.mc.clone(),
            loader: m.loader.clone(),
            loader_version: m.loader_version.clone(),
            mods: m.mods.len(),
            packs: m.packs.len(),
            target: target.as_ref().map(|p| p.id.clone()),
            target_name: target.map(|p| p.name),
            ok: checked.ok(),
            bytes: checked.downloads.iter().map(|d| d.size).sum(),
            problems: checked.problems,
            plan: pl,
            local: m.local.clone(),
            titles: titles(&m),
            running: with_running(|run, _| run.contains(&share)),
        })
    })
    .await
}

#[derive(Serialize, Clone)]
struct SyncProgress<'a> {
    share: &'a str,
    /// fetch, check, profile, download, apply, done, error, cancelled
    step: &'a str,
    done: usize,
    total: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    profile: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

fn emit(app: &AppHandle, share: &str, step: &str, done: usize, total: usize, profile: Option<&str>, message: Option<String>) {
    let _ = app.emit("mc-sync-progress", SyncProgress { share, step, done, total, profile, message });
}

const CANCELLED: &str = "Sync cancelled";

/// Stops a running sync before its next file; nothing in the profile changes.
#[tauri::command]
pub fn mc_sync_cancel(share: String) {
    with_running(|run, stop| {
        if run.contains(&share) {
            stop.insert(share);
        }
    });
}

/// Syncs a share into its own profile; the profile's id when done.
#[tauri::command]
pub async fn mc_sync_apply(share: String, app: AppHandle) -> Result<String, String> {
    if !share_id(&share) {
        return Err("Unknown profile".into());
    }
    if !with_running(|run, stop| {
        stop.remove(&share);
        run.insert(share.clone())
    }) {
        return Err("This profile is already being synced".into());
    }
    let s = share.clone();
    let a = app.clone();
    let r = off(move || sync(&a, &s)).await;
    with_running(|run, stop| {
        run.remove(&share);
        stop.remove(&share);
    });
    match &r {
        Ok(id) => emit(&app, &share, "done", 1, 1, Some(id), None),
        Err(e) if e == CANCELLED => emit(&app, &share, "cancelled", 0, 0, None, None),
        Err(e) => emit(&app, &share, "error", 0, 0, None, Some(e.clone())),
    }
    r
}

fn stopped(share: &str) -> bool {
    with_running(|_, stop| stop.contains(share))
}

fn sync(app: &AppHandle, share: &str) -> Result<String, String> {
    emit(app, share, "fetch", 0, 0, None, None);
    let (f, m) = fetch(app, share)?;
    let loader = loader_of(&m.loader).ok_or(aurum_mcsync::BAD)?;
    if !mc::valid_token(&m.mc) || m.loader_version.as_deref().is_some_and(|v| !mc::valid_token(v)) {
        return Err(aurum_mcsync::BAD.into());
    }
    let modrinth = Modrinth::new();
    emit(app, share, "check", 0, 0, None, None);
    // check against Modrinth before anything is made: a share that can't sync makes no profile
    let all = details(&m, &modrinth)?;
    let whole = check(&m, &all, &plan(&m, &[], &[]).downloads());
    if !whole.ok() {
        return Err("Some files in this profile aren't on Modrinth any more or have changed; ask its owner to share it again".into());
    }
    if stopped(share) {
        return Err(CANCELLED.into());
    }
    let (id, fresh) = match synced_profile(app, share, &m) {
        Some(p) => (p.id, false),
        None => {
            emit(app, share, "profile", 0, 0, None, None);
            (mc::create_for_sync(app, &m.name, &m.mc, loader, m.loader_version.clone())?, true)
        }
    };
    let res = apply(app, share, &id, &f, &m, &all, &modrinth);
    if res.is_err() && fresh {
        // a new profile that never got its files goes again
        if let Ok((busy, _)) = mc::begin(app, &id)
            && let Err(e) = mc::delete_profile(app, &id, busy)
        {
            log::warn!("minecraft sync: could not remove the unfinished profile {id}: {e}");
        }
    }
    res.map(|_| id)
}

fn apply(app: &AppHandle, share: &str, id: &str, f: &Fetched, m: &Manifest, all: &[Detail], modrinth: &Modrinth) -> Result<(), String> {
    let (_busy, _p) = mc::begin(app, id)?;
    let instance = app.state::<McState>().paths.instance(id);
    let (have_mods, have_packs) = have(&instance);
    let pl = plan(m, &have_mods, &have_packs);
    let checked: Checked = check(m, all, &pl.downloads());
    if !checked.ok() {
        return Err("Some files in this profile aren't on Modrinth any more or have changed; ask its owner to share it again".into());
    }
    let staging = mods::staging_dir(&instance);
    let pack_staging = instance.join(".doki").join("sync-packs");
    let _ = std::fs::remove_dir_all(&pack_staging);
    let total = checked.downloads.len();
    let is_pack: HashSet<&str> = m.packs.iter().map(|p| p.project.as_str()).collect();
    let file_of = |d: &aurum_mcsync::Download| ModFile {
        project_id: d.project.clone(),
        version_id: d.version.clone(),
        file_name: d.file.clone(),
        url: d.url.clone(),
        sha512: d.sha512.clone(),
        size: d.size,
    };
    // 1) download everything; the profile isn't touched yet
    let downloaded = (|| -> Result<(), String> {
        for (n, d) in checked.downloads.iter().enumerate() {
            if stopped(share) {
                return Err(CANCELLED.into());
            }
            emit(app, share, "download", n, total, Some(id), Some(d.file.clone()));
            let dir = if is_pack.contains(d.project.as_str()) { &pack_staging } else { &staging };
            modrinth.download(&file_of(d), dir).map_err(mc::err)?;
        }
        Ok(())
    })();
    if let Err(e) = downloaded {
        let _ = std::fs::remove_dir_all(&staging);
        let _ = std::fs::remove_dir_all(&pack_staging);
        return Err(e);
    }
    if stopped(share) {
        let _ = std::fs::remove_dir_all(&staging);
        let _ = std::fs::remove_dir_all(&pack_staging);
        return Err(CANCELLED.into());
    }
    emit(app, share, "apply", total, total, Some(id), None);
    // 2) mods, after a snapshot (`guarded` undoes it on failure)
    let mut idx = ModIndex::load(&instance);
    let config_backup = instance.join(".doki").join("sync-config-backup");
    // a backup left by a sync that never finished must not be "restored" over today's files
    let _ = std::fs::remove_dir_all(&config_backup);
    let r = mc::guarded(&instance, || {
        mods::snapshot(&instance, "esitle")?;
        let files: Vec<ModFile> = checked.downloads.iter().filter(|d| !is_pack.contains(d.project.as_str())).map(file_of).collect();
        idx.add(files, false)?;
        for i in &m.mods {
            if !i.enabled {
                idx.set_enabled(&instance, &i.project, false)?;
            }
        }
        for (project, on) in &pl.toggle {
            idx.set_enabled(&instance, project, *on)?;
        }
        for h in &pl.remove {
            idx.retire(&instance, &h.project)?;
        }
        // 3) packs and settings; a failure here undoes the mods and these too
        let packs_done = (|| -> Result<(), aurum_minecraft::McError> {
            for k in &pl.packs_add {
                let kind = PackKind::parse(&k.kind).ok_or_else(|| aurum_minecraft::McError::Invalid(aurum_mcsync::BAD.into()))?;
                let file = checked.downloads.iter().find(|d| d.project == k.project).map(file_of).ok_or_else(|| aurum_minecraft::McError::Invalid(aurum_mcsync::BAD.into()))?;
                packs::install(&instance, kind, &k.title, &file, |f, dir| {
                    std::fs::create_dir_all(dir)?;
                    let to = dir.join(&f.file_name);
                    std::fs::rename(pack_staging.join(&f.file_name), &to)?;
                    Ok(to)
                })?;
            }
            files::write_configs(&instance, &m.configs, &config_backup)?;
            Ok(())
        })();
        if let Err(e) = packs_done {
            for k in &pl.packs_add {
                let _ = packs::remove(&instance, &k.project);
            }
            files::restore_configs(&instance, &config_backup);
            return Err(e);
        }
        Ok(())
    });
    let _ = std::fs::remove_dir_all(&pack_staging);
    r?;
    let _ = std::fs::remove_dir_all(&config_backup);
    // packs the share no longer has go last: nothing after this can fail the sync
    for h in &pl.packs_remove {
        if let Err(e) = packs::remove(&instance, &h.project) {
            log::warn!("minecraft sync: could not remove pack {}: {e}", h.project);
        }
    }
    let link = Link { share: share.to_string(), owner: f.owner.id.clone(), updated: f.updated };
    let json = serde_json::to_vec_pretty(&link).map_err(|e| e.to_string())?;
    aurum_library::write_atomic(&link_path(&instance), &json).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loader_names_round_trip() {
        for l in [Loader::Vanilla, Loader::Fabric, Loader::Forge, Loader::NeoForge, Loader::Quilt] {
            assert_eq!(loader_of(loader_text(l)), Some(l));
            assert!(aurum_mcsync::LOADERS.contains(&loader_text(l)));
        }
    }

    #[test]
    fn only_share_ids_pass() {
        assert!(share_id("0123456789abcdef"));
        assert!(!share_id("0123456789ABCDEF"));
        assert!(!share_id("../../etc/passwd"));
    }
}
