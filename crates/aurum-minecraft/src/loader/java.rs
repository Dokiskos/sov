use std::path::{Path, PathBuf};

/// Resmî launcher'ın indirdiği Java çalışma zamanlarını bulur. Doki 1. aşamada Java indirmez.
pub struct JavaFinder {
    pub candidates: Vec<PathBuf>,
}

impl JavaFinder {
    /// İlk var olan `java.exe`.
    pub fn find(&self) -> Option<PathBuf> {
        self.candidates.iter().find(|p| p.is_file()).cloned()
    }

    /// Her `runtime` klasöründe `*/windows-x64/*/bin/java.exe` yollarını tarar (bileşen adı ters
    /// sırada: yeni Java önce).
    pub fn from_runtime_dirs(dirs: &[PathBuf]) -> Self {
        let mut candidates = Vec::new();
        for root in dirs {
            for comp in sorted_subdirs(root) {
                for inner in sorted_subdirs(&comp.join("windows-x64")) {
                    let java = inner.join("bin").join("java.exe");
                    if java.is_file() {
                        candidates.push(java);
                    }
                }
            }
        }
        Self { candidates }
    }

    /// Resmî launcher'ın Java klasörleri, sırayla: `.minecraft`, Store sürümü, eski MSI sürümü.
    pub fn default_windows() -> Self {
        let mut dirs = Vec::new();
        if let Some(a) = std::env::var_os("APPDATA") {
            dirs.push(PathBuf::from(a).join(".minecraft").join("runtime"));
        }
        if let Some(l) = std::env::var_os("LOCALAPPDATA") {
            dirs.push(
                PathBuf::from(l)
                    .join("Packages")
                    .join("Microsoft.4297127D64EC6_8wekyb3d8bbwe")
                    .join("LocalCache")
                    .join("Local")
                    .join("runtime"),
            );
        }
        dirs.push(PathBuf::from(r"C:\Program Files (x86)\Minecraft Launcher\runtime"));
        Self::from_runtime_dirs(&dirs)
    }
}

fn sorted_subdirs(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> =
        std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    v.sort_by(|a, b| b.cmp(a));
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn java_finder_picks_first_existing() {
        let d = tempfile::tempdir().unwrap();
        let a = d.path().join("a").join("java.exe");
        let b = d.path().join("b").join("java.exe");
        let c = d.path().join("c").join("java.exe");
        for p in [&b, &c] {
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, b"").unwrap();
        }
        let f = JavaFinder { candidates: vec![a, b.clone(), c] };
        assert_eq!(f.find(), Some(b));
        assert_eq!(JavaFinder { candidates: vec![] }.find(), None);
    }

    #[test]
    fn scan_finds_runtime_layout() {
        let d = tempfile::tempdir().unwrap();
        let j = d.path().join("runtime/java-runtime-delta/windows-x64/java-runtime-delta/bin/java.exe");
        std::fs::create_dir_all(j.parent().unwrap()).unwrap();
        std::fs::write(&j, b"").unwrap();
        let f = JavaFinder::from_runtime_dirs(&[d.path().join("runtime")]);
        assert_eq!(f.find(), Some(j));
    }
}
