//! Monitor and window state for the game window.
use windows::core::PCWSTR;
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetCompositionTimingInfo, DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS, DWM_TIMING_INFO};
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
use windows::Win32::Graphics::Gdi::{
    ClientToScreen, EnumDisplaySettingsW, GetMonitorInfoW, MonitorFromWindow, DEVMODEW, ENUM_CURRENT_SETTINGS, MONITORINFO, MONITORINFOEXW,
    MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::UI::WindowsAndMessaging::{GetClientRect, GetForegroundWindow, IsIconic, IsWindow};

/// Refresh rate (Hz) of the monitor the window is mostly on. `None` if Windows
/// reports 0 or 1, which means "hardware default" and gives no real number.
pub fn refresh_rate_for_window(hwnd: HWND) -> Option<f64> {
    unsafe {
        let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if !GetMonitorInfoW(mon, &mut info as *mut MONITORINFOEXW as *mut MONITORINFO).as_bool() {
            return None;
        }
        let mut mode = DEVMODEW { dmSize: std::mem::size_of::<DEVMODEW>() as u16, ..Default::default() };
        if !EnumDisplaySettingsW(PCWSTR(info.szDevice.as_ptr()), ENUM_CURRENT_SETTINGS, &mut mode).as_bool() {
            return None;
        }
        (mode.dmDisplayFrequency > 1).then_some(mode.dmDisplayFrequency as f64)
    }
}

pub fn is_foreground(hwnd: HWND) -> bool {
    unsafe { GetForegroundWindow() == hwnd }
}

pub fn is_minimized(hwnd: HWND) -> bool {
    unsafe { IsIconic(hwnd).as_bool() }
}

/// Screen rectangle of the window's client area, in physical pixels.
pub fn client_rect_on_screen(hwnd: HWND) -> Option<RECT> {
    unsafe {
        let mut r = RECT::default();
        GetClientRect(hwnd, &mut r).ok()?;
        let mut p = POINT { x: 0, y: 0 };
        if !ClientToScreen(hwnd, &mut p).as_bool() {
            return None;
        }
        Some(RECT { left: p.x, top: p.y, right: p.x + r.right, bottom: p.y + r.bottom })
    }
}

/// What Windows Graphics Capture returns for a window: its visible frame
/// (without the invisible resize border Windows 10/11 adds).
pub fn visible_frame(hwnd: HWND) -> Option<RECT> {
    unsafe {
        let mut r = RECT::default();
        DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &mut r as *mut RECT as *mut _, std::mem::size_of::<RECT>() as u32).ok()?;
        Some(r)
    }
}

/// The monitor the window is mostly on: its handle (to notice moves) and rectangle.
pub fn monitor_of(hwnd: HWND) -> Option<(isize, RECT)> {
    unsafe {
        let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        GetMonitorInfoW(mon, &mut info).as_bool().then_some((mon.0 as isize, info.rcMonitor))
    }
}

pub fn window_exists(hwnd: HWND) -> bool {
    unsafe { IsWindow(Some(hwnd)).as_bool() }
}

/// Seconds on the QPC clock, the same clock capture timestamps use.
pub fn now() -> f64 {
    let (mut c, mut f) = (0i64, 0i64);
    unsafe {
        let _ = QueryPerformanceCounter(&mut c);
        let _ = QueryPerformanceFrequency(&mut f);
    }
    c as f64 / f.max(1) as f64
}

pub fn qpc_to_secs(qpc: i64) -> f64 {
    let mut f = 0i64;
    unsafe {
        let _ = QueryPerformanceFrequency(&mut f);
    }
    qpc as f64 / f.max(1) as f64
}

/// Refresh period and the time of the last vertical blank from the compositor,
/// to line presents up with the screen. `(period, last_vblank)` in seconds.
pub fn compositor_timing() -> Option<(f64, f64)> {
    unsafe {
        let mut t = DWM_TIMING_INFO { cbSize: std::mem::size_of::<DWM_TIMING_INFO>() as u32, ..Default::default() };
        DwmGetCompositionTimingInfo(HWND::default(), &mut t).ok()?;
        if t.qpcRefreshPeriod == 0 {
            return None;
        }
        let mut f = 0i64;
        let _ = QueryPerformanceFrequency(&mut f);
        Some((t.qpcRefreshPeriod as f64 / f.max(1) as f64, t.qpcVBlank as f64 / f.max(1) as f64))
    }
}
