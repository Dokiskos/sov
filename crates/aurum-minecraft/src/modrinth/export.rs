//! Portable profiles contain public download references only. No jars, accounts, saves or configs.
use super::{check_file_name, McError, Modrinth, Version};
use crate::{mods::ModEntry, Loader, McProfile};
use serde_json::json;
use std::io::{Cursor, Write};

impl Modrinth {
    pub fn export_profile(&self, p: &McProfile, mods: &[ModEntry]) -> Result<Vec<u8>, McError> {
        archive(p, mods, &self.installed_metadata(mods)?)
    }
}

fn archive(p: &McProfile, mods: &[ModEntry], versions: &[Version]) -> Result<Vec<u8>, McError> {
    let mut dependencies = json!({"minecraft":p.mc_version});
    let key = match p.loader {
        Loader::Fabric => "fabric-loader",
        Loader::Forge => "forge",
        Loader::NeoForge => "neoforge",
        Loader::Quilt => "quilt-loader",
        Loader::Vanilla => "",
    };
    if !key.is_empty() {
        let loader = p
            .loader_version
            .as_ref()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| McError::Invalid("Missing loader version".into()))?;
        dependencies[key] = json!(loader);
    }
    let mut files = Vec::new();
    for m in mods.iter().filter(|m| m.enabled) {
        let f = versions
            .iter()
            .find(|v| v.id == m.version_id && v.project_id == m.project_id)
            .and_then(|v| {
                v.files
                    .iter()
                    .find(|f| f.hashes.sha512.eq_ignore_ascii_case(&m.sha512))
            })
            .filter(|f| {
                f.url.starts_with("https://cdn.modrinth.com/data/")
                    && f.hashes.sha512.len() == 128
                    && f.hashes.sha1.len() == 40
                    && f.filename.ends_with(".jar")
            })
            .ok_or_else(|| {
                McError::Invalid(format!("No verified Modrinth file for {}", m.file_name))
            })?;
        check_file_name(&f.filename)?;
        files.push(json!({
            "path":format!("mods/{}",f.filename), "fileSize":f.size, "downloads":[f.url],
            "hashes":{"sha1":f.hashes.sha1,"sha512":f.hashes.sha512}
        }));
    }
    let index = json!({
        "formatVersion":1,"game":"minecraft","versionId":"1.0.0",
        "name":format!("SOV {}",p.mc_version),"dependencies":dependencies,"files":files
    });
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    zip.start_file(
        "modrinth.index.json",
        zip::write::SimpleFileOptions::default(),
    )
    .map_err(|e| McError::Invalid(e.to_string()))?;
    zip.write_all(index.to_string().as_bytes())?;
    Ok(zip
        .finish()
        .map_err(|e| McError::Invalid(e.to_string()))?
        .into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exported_pack_round_trips_without_private_fields_or_disabled_mods() {
        let p = serde_json::from_value(json!({"id":"p1","name":"Private","kind":"custom","created":0,
            "mc_version":"1.21.1","loader":"fabric","loader_version":"0.16.10","offline_name":"NotShared"})).unwrap();
        let m = ModEntry {
            project_id: "project".into(),
            version_id: "version".into(),
            file_name: "renamed.jar".into(),
            enabled: true,
            bundled: false,
            sha512: "b".repeat(128),
        };
        let v = serde_json::from_value(json!({"id":"version","project_id":"project",
            "files":[{"filename":"mod.jar","size":500,"url":"https://cdn.modrinth.com/data/project/versions/version/mod.jar",
                "hashes":{"sha512":m.sha512,"sha1":"a".repeat(40)}}]})).unwrap();
        assert!(archive(&p, std::slice::from_ref(&m), &[]).is_err());
        let bytes = archive(
            &p,
            &[
                m.clone(),
                ModEntry {
                    enabled: false,
                    ..m
                },
            ],
            &[v],
        )
        .unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("pack.mrpack");
        std::fs::write(&path, &bytes).unwrap();
        let pack = crate::mrpack::read_pack(&path).unwrap();
        assert_eq!(pack.name, "SOV 1.21.1");
        assert_eq!(pack.loader_version.as_deref(), Some("0.16.10"));
        assert_eq!(pack.files.len(), 1);
        assert_eq!(pack.files[0].path, "mods/mod.jar");
        let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        assert_eq!(zip.len(), 1);
        let index: serde_json::Value = serde_json::from_reader(zip.by_index(0).unwrap()).unwrap();
        assert!(!index.to_string().contains("NotShared"));
    }
}
