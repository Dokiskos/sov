//! Game save backups. Pure logic and plain file work, so it builds and tests on any OS:
//! the app hands it the user's folders (Documents, AppData…) and the library's games.
//!
//! - [`db`]: where popular games keep their saves, and which use Steam Cloud.
//! - [`backup`]: zipped backups with a checked manifest, skipping unchanged saves,
//!   history limits that never touch favorites, and a restore that saves the current state first
//!   and swaps folders only once everything unpacked.

pub mod backup;
pub mod db;

use serde::{Deserialize, Serialize};

/// What went wrong, in words the app can show (and translate) as they are.
#[derive(Debug, PartialEq, Eq)]
pub enum SaveError {
    /// Nothing to back up: no save folder exists yet.
    NoSaves,
    /// The backup can't be read or its files don't match its own checksums.
    Corrupt(String),
    NotFound,
    /// A folder or file that can't be handled safely (links, odd names).
    Unsafe(String),
    /// The backup's folders don't fit this game's save folders.
    Mismatch,
    Protected,
    Io(String),
}

impl std::fmt::Display for SaveError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SaveError::NoSaves => f.write_str("No saves found for this game yet"),
            SaveError::Corrupt(_) => f.write_str("This backup is damaged, so it can't be restored"),
            SaveError::NotFound => f.write_str("Backup not found"),
            SaveError::Unsafe(why) => f.write_str(why),
            SaveError::Mismatch => f.write_str("This backup's folders don't match this game's save folders"),
            SaveError::Protected => f.write_str("Remove the star before deleting this backup"),
            SaveError::Io(e) => write!(f, "Couldn't read or write the save files: {e}"),
        }
    }
}

impl From<std::io::Error> for SaveError {
    fn from(e: std::io::Error) -> Self {
        SaveError::Io(e.to_string())
    }
}

impl From<zip::result::ZipError> for SaveError {
    fn from(e: zip::result::ZipError) -> Self {
        SaveError::Corrupt(e.to_string())
    }
}

pub type Result<T> = std::result::Result<T, SaveError>;

/// A game's backup settings, kept in the library store per game.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct SaveSettings {
    /// back up before the game starts and after it closes
    pub auto: bool,
    /// folders the user picked; when set they replace the known locations
    pub folders: Vec<String>,
    /// backups kept (favorites count, but are never removed)
    pub max_count: u32,
    /// storage for this game's backups, in MB
    pub max_mb: u32,
}

pub const MIN_COUNT: u32 = 1;
pub const MAX_COUNT: u32 = 200;
pub const MIN_MB: u32 = 50;
pub const MAX_MB: u32 = 200_000;
pub const MAX_FOLDERS: usize = 8;

impl Default for SaveSettings {
    fn default() -> Self {
        SaveSettings { auto: true, folders: Vec::new(), max_count: 10, max_mb: 2048 }
    }
}

impl SaveSettings {
    /// Limits in range; custom folders trimmed, absolute, unique, at most [`MAX_FOLDERS`].
    pub fn sanitized(mut self) -> Self {
        self.max_count = self.max_count.clamp(MIN_COUNT, MAX_COUNT);
        self.max_mb = self.max_mb.clamp(MIN_MB, MAX_MB);
        let mut seen = Vec::<String>::new();
        for f in self.folders {
            let f = f.trim().trim_end_matches(['/', '\\']).to_owned();
            if f.is_empty() || !is_absolute(&f) || f.split(['/', '\\']).any(|c| c == "..") {
                continue;
            }
            if !seen.iter().any(|s| s.eq_ignore_ascii_case(&f)) && seen.len() < MAX_FOLDERS {
                seen.push(f);
            }
        }
        self.folders = seen;
        self
    }
}

/// `C:\…`, `\\server\…` or `/…`.
fn is_absolute(p: &str) -> bool {
    let b = p.as_bytes();
    p.starts_with('/') || p.starts_with("\\\\") || (b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_are_clamped_and_folders_cleaned() {
        let s = SaveSettings {
            auto: false,
            folders: vec![
                "C:\\Games\\Saves\\".into(),
                "c:\\games\\saves".into(),
                "relative\\path".into(),
                "C:\\x\\..\\Windows".into(),
                "  ".into(),
                "/home/me/saves".into(),
            ],
            max_count: 0,
            max_mb: 10_000_000,
        }
        .sanitized();
        assert_eq!(s.folders, vec!["C:\\Games\\Saves".to_owned(), "/home/me/saves".to_owned()]);
        assert_eq!((s.max_count, s.max_mb), (MIN_COUNT, MAX_MB));
        assert!(!s.auto);
        let parsed: SaveSettings = serde_json::from_str("{\"max_count\": 3}").unwrap();
        assert_eq!(parsed, SaveSettings { max_count: 3, ..SaveSettings::default() });
    }
}
