use super::profile::{is_protected_process, Priority};
use std::io;
use std::path::{Path, PathBuf};

/// Everything the engine changes on the system; tests use a fake.
pub trait SystemOps {
    /// Active power plan GUID.
    fn active_power_plan(&self) -> io::Result<String>;
    fn set_power_plan(&self, guid: &str) -> io::Result<()>;
    fn available_power_plans(&self) -> io::Result<Vec<String>>;
    fn set_priority(&self, pid: u32, p: Priority) -> io::Result<()>;
    /// Process creation time (FILETIME ticks); None if gone or unreadable.
    fn process_start_time(&self, pid: u32) -> Option<u64>;
    fn find_processes(&self, name: &str) -> Vec<u32>;
    fn suspend(&self, pid: u32) -> io::Result<()>;
    fn resume(&self, pid: u32) -> io::Result<()>;
    /// HKCU AppCompatFlags\Layers value for this exe.
    fn get_layer(&self, exe: &Path) -> io::Result<Option<String>>;
    /// None deletes the value.
    fn set_layer(&self, exe: &Path, value: Option<&str>) -> io::Result<()>;
}

/// The real system: powercfg, Win32 process APIs and the HKCU registry. Needs no admin rights.
pub struct WindowsOps;

const LAYERS: &str = r"Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Layers";

fn windows_dir() -> PathBuf {
    std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| r"C:\Windows".into())
}

fn lower(p: &Path) -> PathBuf {
    PathBuf::from(p.to_string_lossy().to_lowercase())
}

/// GUIDs (lowercase) in the order they appear in powercfg output; the text around them is localized.
pub(crate) fn parse_guids(text: &str) -> Vec<String> {
    let is_guid = |w: &str| {
        w.len() == 36
            && w.char_indices().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { c == '-' } else { c.is_ascii_hexdigit() })
    };
    text.split(|c: char| !(c.is_ascii_hexdigit() || c == '-')).filter(|w| is_guid(w)).map(str::to_lowercase).collect()
}

/// Last line of defence before NtSuspendProcess: system pids, Doki itself and its parent,
/// protected names and anything under the Windows directory. Unknown parent or exe -> refuse.
pub(crate) fn suspend_forbidden(pid: u32, me: u32, parent: Option<u32>, exe: Option<&Path>, windir: &Path) -> bool {
    let Some(exe) = exe else { return true };
    pid == 0
        || pid == 4
        || pid == me
        || parent.is_none_or(|p| p == pid)
        || lower(exe).starts_with(lower(windir))
        || exe.file_name().is_none_or(|n| is_protected_process(&n.to_string_lossy()))
}

fn powercfg(args: &[&str]) -> io::Result<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = std::process::Command::new(windows_dir().join(r"System32\powercfg.exe"))
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    if out.status.success() {
        Ok(text)
    } else {
        Err(io::Error::other(format!("powercfg {}: {}", args.join(" "), text.trim())))
    }
}

mod win {
    use std::io;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_ACCESS_RIGHTS, PROCESS_SUSPEND_RESUME};

    pub struct Handle(pub HANDLE);

    impl Drop for Handle {
        fn drop(&mut self) {
            // SAFETY: the handle came from a successful OpenProcess and is closed once.
            unsafe { CloseHandle(self.0) };
        }
    }

    pub fn open(access: PROCESS_ACCESS_RIGHTS, pid: u32) -> io::Result<Handle> {
        // SAFETY: plain Win32 call; a null result is checked below.
        let h = unsafe { OpenProcess(access, 0, pid) };
        if h.is_null() {
            Err(io::Error::last_os_error())
        } else {
            Ok(Handle(h))
        }
    }

    /// Calls ntdll's NtSuspendProcess / NtResumeProcess (not in the Win32 headers, so looked up at runtime).
    pub fn nt_process_call(func: &std::ffi::CStr, pid: u32) -> io::Result<()> {
        let h = open(PROCESS_SUSPEND_RESUME, pid)?;
        let ntdll: Vec<u16> = "ntdll.dll\0".encode_utf16().collect();
        // SAFETY: ntdll is mapped into every process; both strings are NUL-terminated.
        let f = unsafe { GetProcAddress(GetModuleHandleW(ntdll.as_ptr()), func.as_ptr().cast()) }
            .ok_or_else(|| io::Error::other(format!("{func:?} not found in ntdll")))?;
        // SAFETY: both functions take one process HANDLE and return an NTSTATUS.
        let f: unsafe extern "system" fn(HANDLE) -> i32 = unsafe { std::mem::transmute(f) };
        // SAFETY: `h` is a valid handle with PROCESS_SUSPEND_RESUME access.
        let status = unsafe { f(h.0) };
        if status < 0 {
            Err(io::Error::other(format!("NTSTATUS {status:#010x}")))
        } else {
            Ok(())
        }
    }
}

/// Parent pid of this process and exe path of `pid`, for `suspend_forbidden`.
fn guard_info(pid: u32) -> (Option<u32>, Option<PathBuf>) {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
    let me = Pid::from_u32(std::process::id());
    let mut sys = System::new();
    sys.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[Pid::from_u32(pid), me]),
        false, // true would drop the freshly listed entries (sysinfo 0.37)
        ProcessRefreshKind::nothing().with_exe(UpdateKind::Always),
    );
    let parent = sys.process(me).and_then(|p| p.parent()).map(|p| p.as_u32());
    (parent, sys.process(Pid::from_u32(pid)).and_then(|p| p.exe()).map(Path::to_path_buf))
}

impl SystemOps for WindowsOps {
    fn active_power_plan(&self) -> io::Result<String> {
        parse_guids(&powercfg(&["/getactivescheme"])?)
            .into_iter()
            .next()
            .ok_or_else(|| io::Error::other("could not read active power plan"))
    }

    fn set_power_plan(&self, guid: &str) -> io::Result<()> {
        powercfg(&["/setactive", guid]).map(drop)
    }

    fn available_power_plans(&self) -> io::Result<Vec<String>> {
        Ok(parse_guids(&powercfg(&["/list"])?))
    }

    fn set_priority(&self, pid: u32, p: Priority) -> io::Result<()> {
        use windows_sys::Win32::System::Threading::{
            SetPriorityClass, ABOVE_NORMAL_PRIORITY_CLASS, HIGH_PRIORITY_CLASS, NORMAL_PRIORITY_CLASS,
            PROCESS_SET_INFORMATION,
        };
        // No realtime class on purpose: it can starve input and audio.
        let class = match p {
            Priority::Normal => NORMAL_PRIORITY_CLASS,
            Priority::AboveNormal => ABOVE_NORMAL_PRIORITY_CLASS,
            Priority::High => HIGH_PRIORITY_CLASS,
        };
        let h = win::open(PROCESS_SET_INFORMATION, pid)?;
        // SAFETY: valid handle with PROCESS_SET_INFORMATION access.
        if unsafe { SetPriorityClass(h.0, class) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    fn process_start_time(&self, pid: u32) -> Option<u64> {
        use windows_sys::Win32::Foundation::FILETIME;
        use windows_sys::Win32::System::Threading::{GetProcessTimes, PROCESS_QUERY_LIMITED_INFORMATION};
        let h = win::open(PROCESS_QUERY_LIMITED_INFORMATION, pid).ok()?;
        let [mut created, mut exited, mut kernel, mut user] = [FILETIME::default(); 4];
        // SAFETY: valid handle; all four out-pointers are live locals.
        let ok = unsafe { GetProcessTimes(h.0, &mut created, &mut exited, &mut kernel, &mut user) };
        (ok != 0).then(|| (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime))
    }

    fn find_processes(&self, name: &str) -> Vec<u32> {
        use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};
        let mut sys = System::new();
        sys.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
        sys.processes()
            .iter()
            .filter(|(_, p)| p.name().to_string_lossy().eq_ignore_ascii_case(name))
            .map(|(pid, _)| pid.as_u32())
            .collect()
    }

    fn suspend(&self, pid: u32) -> io::Result<()> {
        let (parent, exe) = guard_info(pid);
        if suspend_forbidden(pid, std::process::id(), parent, exe.as_deref(), &windows_dir()) {
            return Err(io::Error::new(io::ErrorKind::PermissionDenied, "protected process"));
        }
        win::nt_process_call(c"NtSuspendProcess", pid)
    }

    fn resume(&self, pid: u32) -> io::Result<()> {
        win::nt_process_call(c"NtResumeProcess", pid)
    }

    fn get_layer(&self, exe: &Path) -> io::Result<Option<String>> {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let not_found = |r: io::Result<String>| match r {
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            r => r.map(Some),
        };
        match RegKey::predef(HKEY_CURRENT_USER).open_subkey(LAYERS) {
            Ok(key) => not_found(key.get_value(exe.as_os_str())),
            Err(e) => not_found(Err(e)),
        }
    }

    fn set_layer(&self, exe: &Path, value: Option<&str>) -> io::Result<()> {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(LAYERS)?;
        match value {
            Some(v) => key.set_value(exe.as_os_str(), &v.to_string()),
            None => match key.delete_value(exe.as_os_str()) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
                r => r,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HIGH: &str = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";

    #[test]
    fn parses_powercfg_guids() {
        let list = "Varolan Güç Düzenleri (* Etkin)\r\n-----\r\n\
            Güç Düzeni GUID'si: 381B4222-F694-41F0-9685-FF5BB260DF2E  (Dengeli) *\r\n\
            Güç Düzeni GUID'si: 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c  (Yüksek performans)\r\n\
            not a guid: 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635\r\n";
        assert_eq!(parse_guids(list), ["381b4222-f694-41f0-9685-ff5bb260df2e", HIGH]);
        assert!(parse_guids("").is_empty());
    }

    #[test]
    fn suspend_guard_refuses_system_and_self() {
        let windir = Path::new(r"C:\Windows");
        let app = Path::new(r"C:\Program Files\Discord\Discord.exe");
        assert!(!suspend_forbidden(500, 100, Some(50), Some(app), windir));
        assert!(suspend_forbidden(0, 100, Some(50), Some(app), windir));
        assert!(suspend_forbidden(4, 100, Some(50), Some(app), windir));
        assert!(suspend_forbidden(100, 100, Some(50), Some(app), windir));
        assert!(suspend_forbidden(50, 100, Some(50), Some(app), windir));
        assert!(suspend_forbidden(500, 100, None, Some(app), windir));
        assert!(suspend_forbidden(500, 100, Some(50), None, windir));
        assert!(suspend_forbidden(500, 100, Some(50), Some(Path::new(r"c:\WINDOWS\System32\notepad.exe")), windir));
        assert!(suspend_forbidden(500, 100, Some(50), Some(Path::new(r"D:\Riot\vgc.exe")), windir));
    }

    /// Reads only: never changes the plan. Run with `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn smoke_reads_power_plans_and_process_info() {
        let ops = WindowsOps;
        let active = ops.active_power_plan().unwrap();
        let plans = ops.available_power_plans().unwrap();
        println!("active {active}, plans {plans:?}");
        assert!(plans.contains(&active));
        let me = std::process::id();
        assert!(ops.process_start_time(me).is_some());
        let exe = std::env::current_exe().unwrap();
        assert!(ops.find_processes(&exe.file_name().unwrap().to_string_lossy()).contains(&me));
        let (parent, own_exe) = guard_info(me);
        println!("parent {parent:?} exe {own_exe:?}");
        assert!(parent.is_some() && own_exe.is_some());
    }
}
