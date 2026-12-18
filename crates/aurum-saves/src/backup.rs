//! A game's backups: one folder of `<unix>-<reason>.zip` files plus `meta.json` (the starred ones).
//!
//! Each zip holds the save folders under their labels and a manifest with every file's size and
//! SHA-256. A backup is written to a temporary file, read back and checked against its manifest, and
//! only then given its name, so a crash or a full disk never leaves something that looks like a
//! backup. Restore checks the zip the same way first, backs up what's there now, unpacks next to
//! each save folder and swaps the folders only once everything unpacked.

use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::db::Root;
use crate::{Result, SaveError};

pub const MANIFEST: &str = "sov-backup.json";
const META: &str = "meta.json";
/// files in one backup
pub const MAX_FILES: usize = 100_000;
const MAX_DEPTH: usize = 32;
const MAX_MANIFEST: u64 = 32 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    Manual,
    BeforeLaunch,
    AfterExit,
    BeforeRestore,
    Imported,
}

impl Reason {
    fn slug(self) -> &'static str {
        match self {
            Reason::Manual => "manual",
            Reason::BeforeLaunch => "before-launch",
            Reason::AfterExit => "after-exit",
            Reason::BeforeRestore => "before-restore",
            Reason::Imported => "imported",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RootInfo {
    pub label: String,
    /// where it was on the PC that made the backup (shown, never used to restore)
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileInfo {
    /// `<label>/<path inside the folder>`
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifest {
    pub v: u32,
    pub game: String,
    pub name: String,
    pub created: u64,
    pub reason: Reason,
    pub roots: Vec<RootInfo>,
    pub files: Vec<FileInfo>,
    /// what [`fingerprint`] gave for the saves when this was made
    pub fingerprint: String,
}

/// One backup in the history.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Entry {
    pub file: String,
    pub created: u64,
    /// None: the manifest couldn't be read
    pub reason: Option<Reason>,
    /// the zip's size
    pub size: u64,
    /// the saves' size unpacked
    pub bytes: u64,
    pub files: usize,
    pub labels: Vec<String>,
    pub favorite: bool,
    /// the zip opens and has its manifest; a full check happens before every restore and on demand
    pub readable: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Made {
    New(Entry),
    /// nothing changed since this, the newest backup
    Unchanged(Entry),
}

/// A file in the save folders right now.
struct Found {
    label: String,
    rel: String,
    abs: PathBuf,
    len: u64,
    modified: u128,
}

fn is_link(p: &Path) -> bool {
    std::fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_symlink() || is_junction(&m))
}

#[cfg(windows)]
fn is_junction(m: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    m.file_attributes() & 0x400 != 0 // FILE_ATTRIBUTE_REPARSE_POINT
}
#[cfg(not(windows))]
fn is_junction(_: &std::fs::Metadata) -> bool {
    false
}

fn walk(label: &str, root: &Path, dir: &Path, depth: usize, out: &mut Vec<Found>) -> Result<()> {
    if depth > MAX_DEPTH {
        return Err(SaveError::Unsafe("The save folder is nested too deep to back up".into()));
    }
    let mut entries: Vec<_> = std::fs::read_dir(dir)?.collect::<std::io::Result<_>>()?;
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let p = e.path();
        // Links point outside the saves; a backup copies only what's really there.
        if is_link(&p) {
            continue;
        }
        let t = e.file_type()?;
        if t.is_dir() {
            walk(label, root, &p, depth + 1, out)?;
        } else if t.is_file() {
            if out.len() >= MAX_FILES {
                return Err(SaveError::Unsafe("The save folder has too many files to back up".into()));
            }
            let rel = p.strip_prefix(root).map_err(|_| SaveError::Unsafe("Odd file path".into()))?;
            let rel = rel.to_str().ok_or_else(|| SaveError::Unsafe("A save file has a name that can't be backed up".into()))?.replace('\\', "/");
            let m = e.metadata()?;
            let modified = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos());
            out.push(Found { label: label.to_owned(), rel, abs: p, len: m.len(), modified });
        }
    }
    Ok(())
}

fn check_label(l: &str) -> Result<()> {
    if l.is_empty() || l.len() > 120 || l.contains(['/', '\\', ':']) || l == "." || l == ".." {
        return Err(SaveError::Unsafe("Odd save folder name".into()));
    }
    Ok(())
}

/// Every file in the save folders, in a fixed order. Folders that don't exist are skipped.
fn scan(roots: &[Root]) -> Result<Vec<Found>> {
    let mut out = Vec::new();
    for r in roots {
        check_label(&r.label)?;
        if is_link(&r.path) {
            return Err(SaveError::Unsafe("The save folder is a link, so it can't be backed up safely".into()));
        }
        if r.path.is_dir() {
            walk(&r.label, &r.path, &r.path, 0, &mut out)?;
        }
    }
    Ok(out)
}

fn fingerprint_of(found: &[Found]) -> String {
    let mut h = Sha256::new();
    for f in found {
        h.update(format!("{}\0{}\0{}\0{}\n", f.label, f.rel, f.len, f.modified));
    }
    hex(&h.finalize())
}

/// Changes when any save file is added, removed, resized or written (by name, size and time).
pub fn fingerprint(roots: &[Root]) -> Result<String> {
    Ok(fingerprint_of(&scan(roots)?))
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// A name inside the zip that unpacks only inside its folder.
fn safe_entry(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 1024
        && !name.starts_with('/')
        && !name.contains(['\\', ':', '\0'])
        && name.split('/').all(|c| !c.is_empty() && c != "." && c != "..")
}

fn split_entry(name: &str) -> Option<(&str, &str)> {
    name.split_once('/')
}

fn meta_favorites(dir: &Path) -> HashSet<String> {
    #[derive(Deserialize, Default)]
    struct Meta {
        #[serde(default)]
        favorites: Vec<String>,
    }
    std::fs::read(dir.join(META)).ok().and_then(|b| serde_json::from_slice::<Meta>(&b).ok()).unwrap_or_default().favorites.into_iter().collect()
}

fn write_favorites(dir: &Path, fav: &HashSet<String>) -> Result<()> {
    let mut list: Vec<_> = fav.iter().cloned().collect();
    list.sort();
    let text = serde_json::to_vec_pretty(&serde_json::json!({ "favorites": list })).map_err(|e| SaveError::Io(e.to_string()))?;
    let mut t = tempfile::NamedTempFile::new_in(dir)?;
    t.write_all(&text)?;
    t.as_file().sync_all()?;
    t.persist(dir.join(META)).map_err(|e| SaveError::Io(e.error.to_string()))?;
    Ok(())
}

/// A backup file name this folder made: `<digits>-<reason>.zip`.
fn backup_name(file: &str) -> Option<u64> {
    let stem = file.strip_suffix(".zip")?;
    let (time, reason) = stem.split_once('-')?;
    if !["manual", "before-launch", "after-exit", "before-restore", "imported"].contains(&reason) {
        return None;
    }
    time.parse().ok().filter(|_| time.bytes().all(|b| b.is_ascii_digit()))
}

fn read_manifest(z: &mut zip::ZipArchive<std::fs::File>) -> Result<Manifest> {
    let entry = z.by_name(MANIFEST).map_err(|_| SaveError::Corrupt("no manifest".into()))?;
    if entry.size() > MAX_MANIFEST {
        return Err(SaveError::Corrupt("manifest too big".into()));
    }
    let mut text = Vec::new();
    entry.take(MAX_MANIFEST).read_to_end(&mut text)?;
    let m: Manifest = serde_json::from_slice(&text).map_err(|e| SaveError::Corrupt(e.to_string()))?;
    if m.v != 1 {
        return Err(SaveError::Corrupt("unknown backup version".into()));
    }
    Ok(m)
}

fn entry_of(dir: &Path, file: &str, fav: &HashSet<String>) -> Option<Entry> {
    let created = backup_name(file)?;
    let path = dir.join(file);
    let size = std::fs::metadata(&path).ok()?.len();
    let m = std::fs::File::open(&path).ok().and_then(|f| zip::ZipArchive::new(f).ok()).and_then(|mut z| read_manifest(&mut z).ok());
    Some(Entry {
        file: file.to_owned(),
        created: m.as_ref().map_or(created, |m| m.created),
        reason: m.as_ref().map(|m| m.reason),
        size,
        bytes: m.as_ref().map_or(0, |m| m.files.iter().map(|f| f.size).sum()),
        files: m.as_ref().map_or(0, |m| m.files.len()),
        labels: m.as_ref().map(|m| m.roots.iter().map(|r| r.label.clone()).collect()).unwrap_or_default(),
        favorite: fav.contains(file),
        readable: m.is_some(),
    })
}

/// The history, newest first.
pub fn list(dir: &Path) -> Vec<Entry> {
    let fav = meta_favorites(dir);
    let mut v: Vec<Entry> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| entry_of(dir, e.file_name().to_str()?, &fav))
        .collect();
    v.sort_by(|a, b| b.created.cmp(&a.created).then(b.file.cmp(&a.file)));
    v
}

fn known(dir: &Path, file: &str) -> Result<PathBuf> {
    if backup_name(file).is_none() {
        return Err(SaveError::NotFound);
    }
    let p = dir.join(file);
    if !p.is_file() {
        return Err(SaveError::NotFound);
    }
    Ok(p)
}

/// The full check: every file the manifest lists is there with its size and SHA-256, nothing else
/// is in the zip, and every name unpacks inside its own save folder.
pub fn verify(path: &Path) -> Result<Manifest> {
    let file = std::fs::File::open(path)?;
    // A read error inside the zip (bad compressed data) is damage too, not a disk problem.
    check(file).map_err(|e| match e {
        SaveError::Corrupt(_) => e,
        other => SaveError::Corrupt(other.to_string()),
    })
}

fn check(file: std::fs::File) -> Result<Manifest> {
    let mut z = zip::ZipArchive::new(file)?;
    let m = read_manifest(&mut z)?;
    let labels: HashSet<&str> = m.roots.iter().map(|r| r.label.as_str()).collect();
    let mut listed: HashMap<&str, &FileInfo> = HashMap::new();
    for f in &m.files {
        let ok = safe_entry(&f.path) && split_entry(&f.path).is_some_and(|(l, _)| labels.contains(l));
        if !ok || listed.insert(f.path.as_str(), f).is_some() {
            return Err(SaveError::Corrupt(format!("bad file name {}", f.path)));
        }
    }
    let mut seen = 0usize;
    for i in 0..z.len() {
        let mut e = z.by_index(i)?;
        let name = e.name().to_owned();
        if name == MANIFEST {
            continue;
        }
        if e.is_dir() {
            continue;
        }
        let Some(info) = listed.get(name.as_str()) else { return Err(SaveError::Corrupt(format!("{name} isn't in the manifest"))) };
        let mut h = Sha256::new();
        let n = std::io::copy(&mut e, &mut HashWriter(&mut h))?;
        if n != info.size || hex(&h.finalize()) != info.sha256 {
            return Err(SaveError::Corrupt(format!("{name} doesn't match")));
        }
        seen += 1;
    }
    if seen != m.files.len() {
        return Err(SaveError::Corrupt("files missing".into()));
    }
    Ok(m)
}

struct HashWriter<'a>(&'a mut Sha256);
impl Write for HashWriter<'_> {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        self.0.update(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Writes to `out` and hashes what it wrote.
struct Tee<'a, W: Write> {
    out: &'a mut W,
    hash: Sha256,
    n: u64,
}
impl<W: Write> Write for Tee<'_, W> {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        let n = self.out.write(b)?;
        self.hash.update(&b[..n]);
        self.n += n as u64;
        Ok(n)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.out.flush()
    }
}

/// A free `<time>-<reason>.zip` name at or after `time`.
fn free_name(dir: &Path, mut time: u64, reason: Reason) -> String {
    loop {
        let name = format!("{time}-{}.zip", reason.slug());
        if !dir.join(&name).exists() {
            return name;
        }
        time += 1;
    }
}

/// What's needed to make a backup.
pub struct Game<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub roots: &'a [Root],
}

/// The backup file in `dir` that name stands for, if it's one this history made.
pub fn backup_file(dir: &Path, file: &str) -> Option<PathBuf> {
    known(dir, file).ok()
}

/// The saves differ from the newest backup (or there's none yet). Cheap: names, sizes and times.
pub fn changed(dir: &Path, game: &Game) -> Result<bool> {
    let found = scan(game.roots)?;
    if found.is_empty() && !game.roots.iter().any(|r| r.path.is_dir()) {
        return Err(SaveError::NoSaves);
    }
    Ok(newest_print(dir, game.id).as_deref() != Some(fingerprint_of(&found).as_str()))
}

/// The fingerprint in the newest readable backup of this game.
fn newest_print(dir: &Path, game: &str) -> Option<String> {
    let newest = list(dir).into_iter().find(|e| e.readable)?;
    let m = std::fs::File::open(dir.join(&newest.file)).ok().and_then(|f| zip::ZipArchive::new(f).ok()).and_then(|mut z| read_manifest(&mut z).ok())?;
    (m.game == game).then_some(m.fingerprint)
}

/// Backs up the save folders into `dir`, unless nothing changed since the newest backup there.
pub fn backup(dir: &Path, game: &Game, reason: Reason, now: u64) -> Result<Made> {
    let found = scan(game.roots)?;
    if found.is_empty() && !game.roots.iter().any(|r| r.path.is_dir()) {
        return Err(SaveError::NoSaves);
    }
    let print = fingerprint_of(&found);
    std::fs::create_dir_all(dir)?;
    if newest_print(dir, game.id).as_deref() == Some(print.as_str()) {
        if let Some(newest) = list(dir).into_iter().find(|e| e.readable) {
            return Ok(Made::Unchanged(newest));
        }
    }
    let part = tempfile::Builder::new().prefix(".backup-").suffix(".zip.part").tempfile_in(dir)?;
    let mut z = zip::ZipWriter::new(part.reopen()?);
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).large_file(true);
    let mut files = Vec::with_capacity(found.len());
    for f in &found {
        let name = format!("{}/{}", f.label, f.rel);
        if !safe_entry(&name) {
            return Err(SaveError::Unsafe(format!("A save file has a name that can't be backed up: {}", f.rel)));
        }
        z.start_file(name.as_str(), opts)?;
        let mut src = std::fs::File::open(&f.abs)?;
        let mut tee = Tee { out: &mut z, hash: Sha256::new(), n: 0 };
        std::io::copy(&mut src, &mut tee)?;
        let (n, hash) = (tee.n, tee.hash.finalize());
        files.push(FileInfo { path: name, size: n, sha256: hex(&hash) });
    }
    let m = Manifest {
        v: 1,
        game: game.id.to_owned(),
        name: game.name.to_owned(),
        created: now,
        reason,
        roots: game.roots.iter().map(|r| RootInfo { label: r.label.clone(), path: r.path.to_string_lossy().into_owned() }).collect(),
        files,
        fingerprint: print,
    };
    z.start_file(MANIFEST, zip::write::SimpleFileOptions::default())?;
    z.write_all(&serde_json::to_vec(&m).map_err(|e| SaveError::Io(e.to_string()))?)?;
    z.finish()?.sync_all()?;
    verify(part.path()).map_err(|_| SaveError::Io("The new backup didn't check out; try again".into()))?;
    let name = free_name(dir, now, reason);
    part.persist_noclobber(dir.join(&name)).map_err(|e| SaveError::Io(e.error.to_string()))?;
    entry_of(dir, &name, &meta_favorites(dir)).map(Made::New).ok_or(SaveError::NotFound)
}

/// Removes the oldest backups that aren't starred until at most `max_count` are left and they
/// take at most `max_bytes`. The newest one always stays. Returns the removed files.
pub fn prune(dir: &Path, max_count: usize, max_bytes: u64) -> Vec<String> {
    let all = list(dir);
    let mut count = all.len();
    let mut bytes: u64 = all.iter().map(|e| e.size).sum();
    let mut removed = Vec::new();
    for e in all.iter().skip(1).rev() {
        if count <= max_count && bytes <= max_bytes {
            break;
        }
        if e.favorite {
            continue;
        }
        if std::fs::remove_file(dir.join(&e.file)).is_ok() {
            count -= 1;
            bytes = bytes.saturating_sub(e.size);
            removed.push(e.file.clone());
        }
    }
    removed
}

pub fn set_favorite(dir: &Path, file: &str, on: bool) -> Result<()> {
    known(dir, file)?;
    let mut fav = meta_favorites(dir);
    let changed = if on { fav.insert(file.to_owned()) } else { fav.remove(file) };
    if changed {
        write_favorites(dir, &fav)?;
    }
    Ok(())
}

/// Deletes one backup; a starred one has to be unstarred first.
pub fn delete(dir: &Path, file: &str) -> Result<()> {
    let p = known(dir, file)?;
    if meta_favorites(dir).contains(file) {
        return Err(SaveError::Protected);
    }
    std::fs::remove_file(p)?;
    Ok(())
}

/// Which current save folder each of the backup's folders goes back into.
pub fn fit<'a>(m: &Manifest, roots: &'a [Root]) -> Result<Vec<(String, &'a Root)>> {
    let mut out = Vec::new();
    for r in &m.roots {
        if let Some(cur) = roots.iter().find(|c| c.label == r.label) {
            out.push((r.label.clone(), cur));
        } else if m.roots.len() == 1 && roots.len() == 1 {
            out.push((r.label.clone(), &roots[0]));
        } else {
            return Err(SaveError::Mismatch);
        }
    }
    if out.is_empty() {
        return Err(SaveError::Mismatch);
    }
    Ok(out)
}

pub struct Restored {
    /// the backup now holding what was there before (None: there were no saves)
    pub safety: Option<String>,
}

fn sibling(path: &Path, tag: &str, now: u64) -> PathBuf {
    let parent = path.parent().unwrap_or(Path::new("."));
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("saves");
    let mut n = 0;
    loop {
        let p = parent.join(format!(".{name}.sov-{tag}-{now}-{n}"));
        if !p.exists() {
            return p;
        }
        n += 1;
    }
}

/// Puts a backup back. Checks it fully, backs up the current saves (into this history), unpacks
/// beside each save folder, then swaps the folders; if a swap fails, the ones already swapped
/// go back. Folders the backup doesn't have stay as they are.
pub fn restore(dir: &Path, file: &str, game: &Game, now: u64) -> Result<Restored> {
    let path = known(dir, file)?;
    let m = verify(&path)?;
    let map = fit(&m, game.roots)?;
    for (_, r) in &map {
        if is_link(&r.path) {
            return Err(SaveError::Unsafe("The save folder is a link, so it can't be replaced safely".into()));
        }
    }
    let safety = match backup(dir, game, Reason::BeforeRestore, now) {
        Ok(Made::New(e) | Made::Unchanged(e)) => Some(e.file),
        Err(SaveError::NoSaves) => None,
        Err(e) => return Err(e),
    };
    // Unpack everything first: nothing is touched until every folder is ready.
    let mut fresh = Vec::new();
    for (label, root) in &map {
        let parent = root.path.parent().ok_or_else(|| SaveError::Unsafe("Odd save folder".into()))?;
        std::fs::create_dir_all(parent)?;
        let tmp = tempfile::Builder::new().prefix(".sov-restore-").tempdir_in(parent)?;
        fresh.push((label.clone(), *root, tmp));
    }
    let mut z = zip::ZipArchive::new(std::fs::File::open(&path)?)?;
    for f in &m.files {
        let (label, rel) = split_entry(&f.path).ok_or_else(|| SaveError::Corrupt(f.path.clone()))?;
        let Some((_, _, tmp)) = fresh.iter().find(|(l, _, _)| l == label) else { continue };
        let target = tmp.path().join(rel);
        if let Some(p) = target.parent() {
            std::fs::create_dir_all(p)?;
        }
        let mut e = z.by_name(&f.path)?;
        let mut out = std::fs::File::create(&target)?;
        std::io::copy(&mut e, &mut out)?;
        out.sync_all()?;
    }
    // Swap. `done` holds (folder, where its old content went) to undo on failure.
    let mut done: Vec<(PathBuf, Option<PathBuf>)> = Vec::new();
    let mut fail = None;
    for (_, root, tmp) in &fresh {
        let old = if root.path.exists() {
            let to = sibling(&root.path, "old", now);
            if let Err(e) = std::fs::rename(&root.path, &to) {
                fail = Some(e);
                break;
            }
            Some(to)
        } else {
            None
        };
        if let Err(e) = std::fs::rename(tmp.path(), &root.path) {
            if let Some(o) = &old {
                let _ = std::fs::rename(o, &root.path);
            }
            fail = Some(e);
            break;
        }
        done.push((root.path.clone(), old));
    }
    if let Some(e) = fail {
        for (path, old) in done.into_iter().rev() {
            let back = sibling(&path, "failed", now);
            if std::fs::rename(&path, &back).is_ok() {
                if let Some(o) = old {
                    let _ = std::fs::rename(o, &path);
                }
                let _ = std::fs::remove_dir_all(back);
            }
        }
        return Err(e.into());
    }
    for (_, old) in done {
        if let Some(o) = old {
            let _ = std::fs::remove_dir_all(o);
        }
    }
    // the temp dirs were renamed into place; dropping them now finds nothing to delete
    drop(fresh);
    Ok(Restored { safety })
}

/// Adds a backup made elsewhere (checked first) as `<its time>-imported.zip`.
pub fn import(dir: &Path, src: &Path) -> Result<(Manifest, Entry)> {
    let m = verify(src)?;
    std::fs::create_dir_all(dir)?;
    let name = free_name(dir, m.created, Reason::Imported);
    let mut part = tempfile::Builder::new().prefix(".import-").suffix(".zip.part").tempfile_in(dir)?;
    std::io::copy(&mut std::fs::File::open(src)?, &mut part)?;
    part.as_file().sync_all()?;
    part.persist_noclobber(dir.join(&name)).map_err(|e| SaveError::Io(e.error.to_string()))?;
    let e = entry_of(dir, &name, &meta_favorites(dir)).ok_or(SaveError::NotFound)?;
    Ok((m, e))
}

/// Copies a backup to `dest` (written beside it first, then renamed).
pub fn export(dir: &Path, file: &str, dest: &Path) -> Result<()> {
    let src = known(dir, file)?;
    let parent = dest.parent().ok_or(SaveError::NotFound)?;
    let mut part = tempfile::Builder::new().prefix(".sov-export-").tempfile_in(parent)?;
    std::io::copy(&mut std::fs::File::open(src)?, &mut part)?;
    part.as_file().sync_all()?;
    part.persist(dest).map_err(|e| SaveError::Io(e.error.to_string()))?;
    Ok(())
}

/// `<folder>/<name> saves <yyyy-mm-dd hh-mm>.zip`, with characters Windows forbids replaced.
pub fn export_path(folder: &Path, name: &str, created: u64) -> PathBuf {
    let clean: String = name.chars().map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { ' ' } else { c }).collect::<String>().trim().trim_end_matches('.').chars().take(60).collect();
    let base = format!("{} saves {}", if clean.is_empty() { "Game" } else { &clean }, stamp(created));
    let mut p = folder.join(format!("{base}.zip"));
    let mut n = 2;
    while p.exists() {
        p = folder.join(format!("{base} ({n}).zip"));
        n += 1;
    }
    p
}

/// UTC `yyyy-mm-dd hh-mm` (the file name only needs to sort and read well).
fn stamp(t: u64) -> String {
    let days = (t / 86_400) as i64;
    let (h, m) = ((t % 86_400) / 3600, (t % 3600) / 60);
    // civil-from-days (Howard Hinnant)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(mo <= 2);
    format!("{y:04}-{mo:02}-{d:02} {h:02}-{m:02}")
}

/// The whole history's size on disk.
pub fn total(dir: &Path) -> u64 {
    list(dir).iter().map(|e| e.size).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(p: &Path, text: &str) {
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }
    fn read(p: &Path) -> String {
        std::fs::read_to_string(p).unwrap()
    }

    struct Setup {
        _tmp: tempfile::TempDir,
        dir: PathBuf,
        roots: Vec<Root>,
    }
    impl Setup {
        fn new() -> Setup {
            let tmp = tempfile::tempdir().unwrap();
            let players = tmp.path().join("game/Players");
            let worlds = tmp.path().join("game/Worlds");
            write(&players.join("Doki.plr"), "hero v1");
            write(&worlds.join("Home.wld"), "world v1");
            write(&worlds.join("sub/deep.bak"), "old world");
            let dir = tmp.path().join("backups");
            Setup { dir, roots: vec![Root { label: "Players".into(), path: players }, Root { label: "Worlds".into(), path: worlds }], _tmp: tmp }
        }
        fn game(&self) -> Game<'_> {
            Game { id: "steam:105600", name: "Terraria", roots: &self.roots }
        }
        fn backup(&self, reason: Reason, now: u64) -> Made {
            backup(&self.dir, &self.game(), reason, now).unwrap()
        }
    }
    fn new_file(m: Made) -> String {
        match m {
            Made::New(e) => e.file,
            Made::Unchanged(e) => panic!("unchanged: {}", e.file),
        }
    }
    /// Bumps a file's content and time, so the fingerprint sees it.
    fn touch(p: &Path, text: &str) {
        std::thread::sleep(std::time::Duration::from_millis(20));
        write(p, text);
    }

    #[test]
    fn backup_skips_unchanged_saves_and_checks_out() {
        let s = Setup::new();
        let first = new_file(s.backup(Reason::BeforeLaunch, 1_000));
        assert_eq!(first, "1000-before-launch.zip");
        let m = verify(&s.dir.join(&first)).unwrap();
        assert_eq!(m.files.len(), 3);
        assert_eq!(m.roots.iter().map(|r| r.label.as_str()).collect::<Vec<_>>(), ["Players", "Worlds"]);
        assert!(matches!(s.backup(Reason::AfterExit, 1_100), Made::Unchanged(e) if e.file == first));
        assert_eq!(changed(&s.dir, &s.game()), Ok(false));
        touch(&s.roots[0].path.join("Doki.plr"), "hero v2");
        assert_eq!(changed(&s.dir, &s.game()), Ok(true));
        let second = new_file(s.backup(Reason::AfterExit, 1_100));
        let l = list(&s.dir);
        assert_eq!(l.iter().map(|e| e.file.as_str()).collect::<Vec<_>>(), [second.as_str(), first.as_str()]);
        assert_eq!(l[0].reason, Some(Reason::AfterExit));
        assert!(l.iter().all(|e| e.readable && e.files == 3));
        // same second: the next free name
        touch(&s.roots[0].path.join("Doki.plr"), "hero v3");
        assert_eq!(new_file(s.backup(Reason::AfterExit, 1_100)), "1101-after-exit.zip");
        // nothing there: no backup
        let empty = Game { id: "x", name: "x", roots: &[Root { label: "Saves".into(), path: s.dir.join("missing") }] };
        assert_eq!(backup(&s.dir.join("other"), &empty, Reason::Manual, 1), Err(SaveError::NoSaves));
    }

    #[test]
    fn damaged_backups_are_caught() {
        let s = Setup::new();
        let file = new_file(s.backup(Reason::Manual, 2_000));
        let path = s.dir.join(&file);
        // flip bytes in the middle of the zip
        let mut bytes = std::fs::read(&path).unwrap();
        let mid = bytes.len() / 3;
        for b in &mut bytes[mid..mid + 8] {
            *b ^= 0xff;
        }
        std::fs::write(&path, &bytes).unwrap();
        assert!(matches!(verify(&path), Err(SaveError::Corrupt(_))));
        // a zip with no manifest is unreadable in the list and can't be restored
        std::fs::write(s.dir.join("2100-manual.zip"), b"not a zip").unwrap();
        let l = list(&s.dir);
        assert!(!l.iter().find(|e| e.file == "2100-manual.zip").unwrap().readable);
        let before = read(&s.roots[0].path.join("Doki.plr"));
        assert!(matches!(restore(&s.dir, "2100-manual.zip", &s.game(), 2_200), Err(SaveError::Corrupt(_))));
        assert_eq!(read(&s.roots[0].path.join("Doki.plr")), before);
        // files the manifest doesn't list, or that unpack outside their folder, fail the check
        let evil = s.dir.join("2300-imported.zip");
        let mut z = zip::ZipWriter::new(std::fs::File::create(&evil).unwrap());
        let m = Manifest { v: 1, game: "g".into(), name: "g".into(), created: 1, reason: Reason::Manual, roots: vec![RootInfo { label: "Saves".into(), path: String::new() }], files: vec![FileInfo { path: "Saves/../../x".into(), size: 1, sha256: String::new() }], fingerprint: String::new() };
        z.start_file("Saves/../../x", zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(b"x").unwrap();
        z.start_file(MANIFEST, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(&serde_json::to_vec(&m).unwrap()).unwrap();
        z.finish().unwrap();
        assert!(matches!(verify(&evil), Err(SaveError::Corrupt(_))));
        assert!(!s.dir.parent().unwrap().join("x").exists());
    }

    #[test]
    fn restore_saves_the_current_state_first_and_replaces_whole_folders() {
        let s = Setup::new();
        let v1 = new_file(s.backup(Reason::Manual, 3_000));
        touch(&s.roots[0].path.join("Doki.plr"), "hero broken");
        write(&s.roots[1].path.join("New.wld"), "new world");
        std::fs::remove_file(s.roots[1].path.join("sub/deep.bak")).unwrap();
        let r = restore(&s.dir, &v1, &s.game(), 3_100).unwrap();
        assert_eq!(r.safety.as_deref(), Some("3100-before-restore.zip"));
        assert_eq!(read(&s.roots[0].path.join("Doki.plr")), "hero v1");
        assert_eq!(read(&s.roots[1].path.join("sub/deep.bak")), "old world");
        assert!(!s.roots[1].path.join("New.wld").exists());
        // no leftovers next to the save folders
        let leftovers: Vec<_> = std::fs::read_dir(s.roots[0].path.parent().unwrap()).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).collect();
        assert_eq!({ let mut l = leftovers; l.sort(); l }, ["Players", "Worlds"]);
        // and the safety backup puts the broken state back
        restore(&s.dir, "3100-before-restore.zip", &s.game(), 3_200).unwrap();
        assert_eq!(read(&s.roots[0].path.join("Doki.plr")), "hero broken");
        assert_eq!(read(&s.roots[1].path.join("New.wld")), "new world");
        // restoring when the folder is gone brings it back, with no safety backup needed
        let solo = Setup::new();
        let file = new_file(solo.backup(Reason::Manual, 10));
        for r in &solo.roots {
            std::fs::remove_dir_all(&r.path).unwrap();
        }
        assert_eq!(restore(&solo.dir, &file, &solo.game(), 20).unwrap().safety, None);
        assert_eq!(read(&solo.roots[1].path.join("Home.wld")), "world v1");
    }

    #[test]
    fn restore_needs_matching_folders() {
        let s = Setup::new();
        let file = new_file(s.backup(Reason::Manual, 4_000));
        let other = vec![Root { label: "Saves".into(), path: s.roots[0].path.clone() }];
        let g = Game { id: "steam:105600", name: "Terraria", roots: &other };
        assert!(matches!(restore(&s.dir, &file, &g, 4_100), Err(SaveError::Mismatch)));
        assert_eq!(read(&s.roots[0].path.join("Doki.plr")), "hero v1");
        // one folder each side: a renamed folder still fits
        let m = Manifest { v: 1, game: "g".into(), name: "g".into(), created: 1, reason: Reason::Manual, roots: vec![RootInfo { label: "Old".into(), path: String::new() }], files: vec![], fingerprint: String::new() };
        assert_eq!(fit(&m, &other).unwrap()[0].1.label, "Saves");
        assert!(restore(&s.dir, "../4000-manual.zip", &s.game(), 1).is_err());
    }

    #[test]
    fn prune_keeps_the_newest_and_starred_backups() {
        let s = Setup::new();
        let mut files = Vec::new();
        for i in 0..5u64 {
            touch(&s.roots[0].path.join("Doki.plr"), &format!("hero {i}"));
            files.push(new_file(s.backup(Reason::AfterExit, 5_000 + i)));
        }
        set_favorite(&s.dir, &files[0], true).unwrap();
        assert_eq!(delete(&s.dir, &files[0]), Err(SaveError::Protected));
        let removed = prune(&s.dir, 3, u64::MAX);
        assert_eq!(removed, vec![files[1].clone(), files[2].clone()]);
        let left: Vec<_> = list(&s.dir).into_iter().map(|e| (e.file, e.favorite)).collect();
        assert_eq!(left, vec![(files[4].clone(), false), (files[3].clone(), false), (files[0].clone(), true)]);
        // a storage limit smaller than one backup still keeps the newest (and the starred one)
        let removed = prune(&s.dir, 100, 1);
        assert_eq!(removed, vec![files[3].clone()]);
        assert_eq!(list(&s.dir).len(), 2);
        set_favorite(&s.dir, &files[0], false).unwrap();
        delete(&s.dir, &files[0]).unwrap();
        assert_eq!(list(&s.dir).len(), 1);
        assert_eq!(set_favorite(&s.dir, "nope.zip", true), Err(SaveError::NotFound));
    }

    #[test]
    fn export_names_are_dated_and_safe() {
        assert_eq!(stamp(0), "1970-01-01 00-00");
        assert_eq!(stamp(1_797_000_000), "2026-12-11 14-40");
        let tmp = tempfile::tempdir().unwrap();
        let p = export_path(tmp.path(), "The Witcher 3: Wild Hunt", 0);
        assert_eq!(p.file_name().unwrap(), "The Witcher 3  Wild Hunt saves 1970-01-01 00-00.zip");
        std::fs::write(&p, b"x").unwrap();
        assert_eq!(export_path(tmp.path(), "The Witcher 3: Wild Hunt", 0).file_name().unwrap(), "The Witcher 3  Wild Hunt saves 1970-01-01 00-00 (2).zip");
    }

    #[test]
    fn export_then_import_round_trips_and_rejects_junk() {
        let s = Setup::new();
        let file = new_file(s.backup(Reason::Manual, 6_000));
        let out = s.dir.parent().unwrap().join("export/terraria.zip");
        std::fs::create_dir_all(out.parent().unwrap()).unwrap();
        export(&s.dir, &file, &out).unwrap();
        let other = s.dir.parent().unwrap().join("other-pc");
        let (m, e) = import(&other, &out).unwrap();
        assert_eq!((m.game.as_str(), e.file.as_str(), e.files), ("steam:105600", "6000-imported.zip", 3));
        assert!(fit(&m, &s.roots).is_ok());
        let junk = s.dir.parent().unwrap().join("junk.zip");
        std::fs::write(&junk, b"PK nope").unwrap();
        assert!(matches!(import(&other, &junk), Err(SaveError::Corrupt(_))));
        assert_eq!(list(&other).len(), 1);
    }

    #[test]
    fn linked_save_folders_are_refused() {
        #[cfg(unix)]
        {
            let s = Setup::new();
            let link = s.dir.parent().unwrap().join("linked");
            std::os::unix::fs::symlink(&s.roots[0].path, &link).unwrap();
            let roots = vec![Root { label: "Players".into(), path: link }];
            let g = Game { id: "g", name: "g", roots: &roots };
            assert!(matches!(backup(&s.dir, &g, Reason::Manual, 1), Err(SaveError::Unsafe(_))));
            // a link inside a save folder is left out
            std::os::unix::fs::symlink("/etc", s.roots[1].path.join("etc")).unwrap();
            let file = new_file(s.backup(Reason::Manual, 2));
            assert_eq!(verify(&s.dir.join(file)).unwrap().files.len(), 3);
        }
    }
}
