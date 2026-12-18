//! Shader sources, with their `#include` lines filled in at build time so the
//! runtime compiler needs no file access.
const FRAMEGEN: &str = include_str!("win/shaders/framegen.hlsl");
const FSR: &str = include_str!("win/shaders/fsr.hlsl");
const NIS: &str = include_str!("win/shaders/nis.hlsl");
const FFX_A: &str = include_str!("win/shaders/third_party/fsr1/ffx_a.h");
const FFX_FSR1: &str = include_str!("win/shaders/third_party/fsr1/ffx_fsr1.h");
const NIS_SCALER: &str = include_str!("win/shaders/third_party/nis/NIS_Scaler.h");

const FILES: &[(&str, &str)] = &[
    ("third_party/fsr1/ffx_a.h", FFX_A),
    ("third_party/fsr1/ffx_fsr1.h", FFX_FSR1),
    ("third_party/nis/NIS_Scaler.h", NIS_SCALER),
];

/// Replaces `#include "name"` lines with the named file. Unknown names are an error,
/// so a missing file shows up in tests rather than at runtime on the user's PC.
pub fn expand(src: &str, files: &[(&str, &str)]) -> Result<String, String> {
    let mut out = String::with_capacity(src.len());
    for line in src.lines() {
        let t = line.trim_start();
        if let Some(rest) = t.strip_prefix("#include") {
            let name = rest.trim().trim_matches('"');
            let body = files.iter().find(|(n, _)| *n == name).map(|(_, b)| *b).ok_or_else(|| format!("unknown include {name}"))?;
            out.push_str(&expand(body, files)?);
        } else {
            out.push_str(line);
        }
        out.push('\n');
    }
    Ok(out)
}

pub fn framegen() -> String {
    expand(FRAMEGEN, FILES).expect("framegen shader")
}

pub fn fsr() -> String {
    expand(FSR, FILES).expect("fsr shader")
}

pub fn nis() -> String {
    expand(NIS, FILES).expect("nis shader")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_includes_resolve() {
        for s in [framegen(), fsr(), nis()] {
            assert!(!s.lines().any(|l| l.trim_start().starts_with("#include")));
        }
        assert!(fsr().contains("FsrEasuF"));
        assert!(nis().contains("NVScaler"));
    }

    #[test]
    fn unknown_include_is_an_error() {
        assert!(expand("#include \"nope.h\"\n", &[]).is_err());
    }

    #[test]
    fn entry_points_exist() {
        let fg = framegen();
        for e in ["CSLuma", "CSDown", "CSFlow", "CSSmooth", "CSSynth", "CSCopy"] {
            assert!(fg.contains(&format!("void {e}(")), "{e}");
        }
        assert!(fsr().contains("void CSEasu(") && fsr().contains("void CSRcas("));
        assert!(nis().contains("void CSNis("));
    }
}
