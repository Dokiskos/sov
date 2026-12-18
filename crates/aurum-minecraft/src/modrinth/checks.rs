use super::{loader_names, Loader, McError, Modrinth, Version};
use crate::mods::ModEntry;
use serde::Serialize;
use std::collections::HashMap;

#[derive(Serialize, Default)]
pub struct Report {
    pub updates: Vec<Update>,
    pub warnings: Vec<Warning>,
}

#[derive(Serialize)]
pub struct Update {
    pub project: String,
    pub version: String,
    pub number: String,
}

#[derive(Serialize)]
pub struct Warning {
    pub project: String,
    pub kind: &'static str,
    pub related: String,
}

impl Modrinth {
    pub(super) fn installed_metadata(&self, mods: &[ModEntry]) -> Result<Vec<Version>, McError> {
        let ids: Vec<_> = mods
            .iter()
            .filter(|m| {
                m.enabled
                    && !m.version_id.is_empty()
                    && m.version_id.bytes().all(|b| b.is_ascii_alphanumeric())
            })
            .map(|m| &m.version_id)
            .collect();
        let mut all = Vec::new();
        for chunk in ids.chunks(80) {
            let mut batch: Vec<Version> = self.get_json(
                "/versions",
                &[("ids", serde_json::json!(chunk).to_string())],
            )?;
            all.append(&mut batch);
        }
        Ok(all)
    }

    pub fn check_mods(
        &self,
        mods: &[ModEntry],
        mc: &str,
        loader: Loader,
    ) -> Result<Report, McError> {
        let loader = loader_names(loader)?;
        let versions = self.installed_metadata(mods)?;
        let hashes: Vec<_> = mods
            .iter()
            .filter(|m| {
                m.enabled
                    && !m.bundled
                    && m.sha512.len() == 128
                    && m.sha512.bytes().all(|b| b.is_ascii_hexdigit())
            })
            .map(|m| &m.sha512)
            .collect();
        let mut latest = HashMap::new();
        for batch in hashes.chunks(100) {
            let updates: HashMap<String, Version> = self.meta.post(format!("{}/version_files/update", self.base))
                .json(&serde_json::json!({"hashes":batch,"algorithm":"sha512","loaders":loader,"game_versions":[mc],"version_types":["release"]}))
                .send()?.error_for_status()?.json()?;
            latest.extend(updates);
        }
        Ok(report(mods, &versions, &latest, mc, loader))
    }
}

fn compatible(v: &Version, mc: &str, loader: &[&str]) -> bool {
    v.game_versions.iter().any(|s| s == mc) && v.loaders.iter().any(|s| loader.contains(&s.as_str()))
}

fn report(
    mods: &[ModEntry],
    versions: &[Version],
    latest: &HashMap<String, Version>,
    mc: &str,
    loader: &[&str],
) -> Report {
    let mut out = Report::default();
    for m in mods.iter().filter(|m| m.enabled) {
        let mut warn = |kind, related: &str| {
            out.warnings.push(Warning {
                project: m.project_id.clone(),
                kind,
                related: related.into(),
            })
        };
        let Some(current) = versions
            .iter()
            .find(|v| v.id == m.version_id && v.project_id == m.project_id)
        else {
            warn("unknown", "");
            continue;
        };
        if !compatible(current, mc, loader) {
            warn("unsupported", "");
        }
        for dep in &current.dependencies {
            let Some(project) = &dep.project_id else {
                continue;
            };
            let found = mods.iter().any(|d| {
                d.enabled
                    && &d.project_id == project
                    && dep.version_id.as_ref().is_none_or(|id| id == &d.version_id)
            });
            match dep.dependency_type.as_str() {
                "required" if !found => warn("required", project),
                "incompatible" if found => warn("incompatible", project),
                _ => {}
            }
        }
        let Some(v) = latest.get(&m.sha512) else {
            continue;
        };
        if !m.bundled
            && v.project_id == m.project_id
            && v.id != m.version_id
            && v.version_type == "release"
            && !current.date_published.is_empty()
            && v.date_published > current.date_published
            && compatible(v, mc, loader)
        {
            out.updates.push(Update {
                project: m.project_id.clone(),
                version: v.id.clone(),
                number: v.version_number.clone(),
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn respects_disabled_dependencies_conflicts_and_release_compatibility() {
        let local = ModEntry {
            project_id: "A".into(),
            version_id: "1".into(),
            file_name: "a.jar".into(),
            sha512: "hash".into(),
            enabled: true,
            bundled: false,
        };
        let dependency = ModEntry {
            project_id: "B".into(),
            enabled: false,
            ..local.clone()
        };
        let v = json!({"id":"1","project_id":"A","date_published":"2025","loaders":["fabric"],"game_versions":["1.20"],
            "dependencies":[{"project_id":"B","dependency_type":"required"},{"project_id":"A","dependency_type":"incompatible"}]});
        let old: Version = serde_json::from_value(v.clone()).unwrap();
        let mut new: Version = serde_json::from_value(v).unwrap();
        new.id = "2".into();
        new.date_published = "2026".into();
        let latest = HashMap::from([("hash".to_owned(), new)]);
        let installed = [local, dependency];
        let versions = [old];
        let result = report(&installed, &versions, &latest, "1.20", "fabric");
        assert_eq!(result.updates.len(), 1);
        assert_eq!(
            result.warnings.iter().map(|w| w.kind).collect::<Vec<_>>(),
            ["required", "incompatible"]
        );
        let other = report(&installed, &versions, &latest, "1.21", "fabric");
        assert!(other.updates.is_empty());
        assert_eq!(other.warnings[0].kind, "unsupported");
    }
}
