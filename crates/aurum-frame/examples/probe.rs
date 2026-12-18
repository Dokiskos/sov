//! Capture check for one game window, run on the gaming PC:
//!
//!     cargo run -p aurum-frame --example probe --release -- "Window title" [seconds]
//!
//! Prints the monitor's refresh rate, the game's real FPS and frame times as
//! captured, and whether the frames came through black. It reads the window
//! only; it does not touch the game process.
#[cfg(windows)]
fn main() {
    use aurum_frame::win::{is_foreground, refresh_rate_for_window, WindowCapture};
    use aurum_frame::FpsMeter;
    use std::time::{Duration, Instant};
    use windows::core::HSTRING;
    use windows::Win32::UI::WindowsAndMessaging::FindWindowW;

    let mut args = std::env::args().skip(1);
    let Some(title) = args.next() else {
        eprintln!("usage: probe \"<window title>\" [seconds]");
        std::process::exit(2);
    };
    let secs: u64 = args.next().and_then(|s| s.parse().ok()).unwrap_or(10);
    let hwnd = match unsafe { FindWindowW(None, &HSTRING::from(title.as_str())) } {
        Ok(h) if !h.is_invalid() => h,
        _ => {
            eprintln!("no window titled {title:?}");
            std::process::exit(1);
        }
    };
    if !WindowCapture::is_supported() {
        eprintln!("Windows Graphics Capture is not supported on this system");
        std::process::exit(1);
    }
    println!("refresh rate: {:?} Hz", refresh_rate_for_window(hwnd));
    let cap = WindowCapture::start(hwnd, 4).expect("capture start");
    let mut meter = FpsMeter::new(1.0);
    let start = Instant::now();
    let mut frames = 0u64;
    let mut black = 0u64;
    let mut checked = 0u64;
    let mut last_report = Instant::now();
    let mut last_time = 0.0;
    while start.elapsed() < Duration::from_secs(secs) {
        if let Some(f) = cap.next_timeout(Duration::from_millis(100)) {
            frames += 1;
            meter.record(f.time);
            last_time = f.time;
            if frames % 60 == 1 {
                checked += 1;
                if cap.frame_looks_black(&f).unwrap_or(false) {
                    black += 1;
                }
            }
        }
        if last_report.elapsed() >= Duration::from_secs(1) {
            last_report = Instant::now();
            match meter.stats(last_time) {
                Some(s) => println!(
                    "real FPS {:.1}  avg {:.2} ms  p99 {:.2} ms  1% low {:.1}  foreground {}",
                    s.fps,
                    s.avg_frame_ms,
                    s.p99_frame_ms,
                    s.low_1_fps,
                    is_foreground(hwnd)
                ),
                None => println!("no frames yet (is the game drawing? exclusive fullscreen may block capture)"),
            }
        }
    }
    println!("frames {frames}, black samples {black}/{checked}");
}

#[cfg(not(windows))]
fn main() {
    eprintln!("probe runs on Windows only");
}
