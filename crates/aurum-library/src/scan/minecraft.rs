use std::path::PathBuf;

use crate::model::{Art, Game, GameId, LaunchTarget, Source};
use crate::scan::{ScanError, Scanner};

pub struct MinecraftScanner {
    pub appdata: PathBuf,
    pub program_files_x86: PathBuf,
}

impl Scanner for MinecraftScanner {
    fn source(&self) -> Source {
        Source::Minecraft
    }

    fn scan(&self) -> Result<Vec<Game>, ScanError> {
        let install_dir = self.appdata.join(".minecraft");
        if !install_dir.is_dir() {
            return Ok(vec![]);
        }
        let legacy = self.program_files_x86.join("Minecraft Launcher/MinecraftLauncher.exe");
        let launch = if legacy.is_file() {
            LaunchTarget::Exe { path: legacy, args: vec![] }
        } else {
            LaunchTarget::Uri { uri: r"shell:AppsFolder\Microsoft.4297127D64EC6_8wekyb3d8bbwe!Minecraft".into() }
        };
        Ok(vec![Game {
            id: GameId::new(Source::Minecraft, "java"),
            name: "Minecraft".into(),
            source: Source::Minecraft,
            install_dir,
            launch,
            art: Art::default(),
        }])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scan(d: &std::path::Path) -> Vec<Game> {
        MinecraftScanner { appdata: d.join("appdata"), program_files_x86: d.join("pf86") }.scan().unwrap()
    }

    #[test]
    fn minecraft_present_with_legacy_launcher() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("appdata/.minecraft")).unwrap();
        let exe = d.path().join("pf86/Minecraft Launcher/MinecraftLauncher.exe");
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::write(&exe, "").unwrap();
        let g = &scan(d.path())[0];
        assert_eq!(g.id.0, "minecraft:java");
        assert_eq!(g.name, "Minecraft");
        assert_eq!(g.install_dir, d.path().join("appdata/.minecraft"));
        assert_eq!(g.launch, LaunchTarget::Exe { path: exe, args: vec![] });
    }

    #[test]
    fn minecraft_present_store_fallback() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("appdata/.minecraft")).unwrap();
        assert_eq!(
            scan(d.path())[0].launch,
            LaunchTarget::Uri { uri: r"shell:AppsFolder\Microsoft.4297127D64EC6_8wekyb3d8bbwe!Minecraft".into() }
        );
    }

    #[test]
    fn minecraft_absent_returns_empty() {
        assert!(scan(tempfile::tempdir().unwrap().path()).is_empty());
    }
}
