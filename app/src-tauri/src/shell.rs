//! Hand Windows the target directly. Explorer's command line can silently fall back to Documents.
use std::path::Path;
use windows::{
    core::{w, HSTRING, PCWSTR},
    Win32::{
        System::Com::{CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED},
        UI::{
            Shell::{SHOpenFolderAndSelectItems, SHParseDisplayName, ShellExecuteW},
            WindowsAndMessaging::SW_SHOWNORMAL,
        },
    },
};

fn open(target: HSTRING) -> Result<(), String> {
    let code = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            &target,
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    }
    .0 as isize;
    if code <= 32 {
        return Err(format!("Could not open target (Windows error {code})"));
    }
    Ok(())
}

pub fn link(url: &str) -> Result<(), String> {
    open(HSTRING::from(url))
}

fn path(target: &Path) -> Result<HSTRING, String> {
    let absolute = dunce::canonicalize(target).map_err(|e| format!("{}: {e}", target.display()))?;
    Ok(HSTRING::from(absolute.as_os_str()))
}

pub fn folder(dir: &Path) -> Result<(), String> {
    if !dir.is_dir() {
        return Err(format!("Folder not found: {}", dir.display()));
    }
    open(path(dir)?)
}

pub fn reveal(file: &Path) -> Result<(), String> {
    let target = path(file)?;
    // An absolute item ID with zero children selects that item in its parent.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|e| e.to_string())?;
        let mut item = std::ptr::null_mut();
        let result = SHParseDisplayName(&target, None, &mut item, 0, None).and_then(|_| {
            let result = SHOpenFolderAndSelectItems(item, None, 0);
            CoTaskMemFree(Some(item.cast()));
            result
        });
        CoUninitialize();
        result.map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_missing_folders_and_files_as_folders() {
        assert!(folder(Path::new("missing-folder-21-test")).is_err());
        assert!(folder(Path::new("Cargo.toml")).is_err());
    }

    #[test]
    fn shell_path_is_absolute_and_uses_windows_separators() {
        let target = path(Path::new("./src/../Cargo.toml"))
            .unwrap()
            .to_string_lossy();
        assert!(Path::new(&target).is_absolute());
        assert!(!target.contains('/') && !target.starts_with(r"\\?\"));
    }
}
