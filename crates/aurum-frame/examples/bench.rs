//! On/off comparison on the gaming PC, with the real engine:
//!
//!     cargo run -p aurum-frame --example bench --release -- "Window title" [seconds per phase] [fsr|nis] [low]
//!
//! Keep the game in front (borderless or windowed) during the run. Three
//! phases of the same length: engine off, engine on (always on), engine off
//! again. For each it prints the game's real FPS (counted from the game's own
//! frames only), the FPS that reached the screen, GPU time per step and the
//! measured game-frame-to-screen delay. Nothing is estimated: a value Windows
//! did not report prints as "n/a".
#[cfg(windows)]
fn main() {
    use aurum_frame::{Engine, EngineStats, FrameMode, FrameSettings, Upscaler};
    use std::time::{Duration, Instant};
    use windows::core::HSTRING;
    use windows::Win32::UI::WindowsAndMessaging::FindWindowW;

    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(title) = args.first() else {
        eprintln!("usage: bench \"<window title>\" [seconds] [fsr|nis] [low]");
        std::process::exit(2);
    };
    let secs: u64 = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(20);
    let upscaler = match args.iter().find(|a| *a == "fsr" || *a == "nis").map(String::as_str) {
        Some("fsr") => Upscaler::Fsr,
        Some("nis") => Upscaler::Nis,
        _ => Upscaler::Off,
    };
    let low = args.iter().any(|a| a == "low");
    let hwnd = match unsafe { FindWindowW(None, &HSTRING::from(title.as_str())) } {
        Ok(h) if !h.is_invalid() => h,
        _ => {
            eprintln!("no window titled {title:?}");
            std::process::exit(1);
        }
    };
    let settings = FrameSettings { mode: FrameMode::AlwaysOn, upscaler, low_latency: low, ..Default::default() };
    let engine = Engine::start(hwnd.0 as isize, settings);
    println!("Switch to the game now. Each phase lasts {secs} s.");
    std::thread::sleep(Duration::from_secs(5));

    #[derive(Default)]
    struct Acc {
        n: f64,
        real: f64,
        shown: f64,
        shown_n: f64,
        gpu: f64,
        gpu_n: f64,
        lat: Option<(f64, f64, usize)>,
    }
    let run_phase = |name: &str, on: bool| {
        engine.set_enabled(on);
        std::thread::sleep(Duration::from_secs(2)); // let it settle
        let start = Instant::now();
        let mut a = Acc::default();
        let mut last: EngineStats = engine.stats();
        while start.elapsed() < Duration::from_secs(secs) {
            std::thread::sleep(Duration::from_millis(500));
            last = engine.stats();
            if let Some(f) = last.real_fps {
                a.n += 1.0;
                a.real += f;
            }
            if let Some(f) = last.presented_fps {
                a.shown_n += 1.0;
                a.shown += f;
            }
            if let Some(g) = last.gpu_ms {
                a.gpu_n += 1.0;
                a.gpu += g;
            }
            if let Some(l) = last.latency {
                a.lat = Some((l.avg_ms, l.p95_ms, l.samples));
            }
        }
        let avg = |s: f64, n: f64| if n > 0.0 { format!("{:.1}", s / n) } else { "n/a".into() };
        println!(
            "{name:>9}: real FPS {}  on screen {}  GPU ms/step {}  delay {}  state {:?} reason {:?} guard {}",
            avg(a.real, a.n),
            if on { avg(a.shown, a.shown_n) } else { "game only".into() },
            if on { avg(a.gpu, a.gpu_n) } else { "-".into() },
            match a.lat {
                Some((avg, p95, n)) if on => format!("{avg:.1} ms avg / {p95:.1} ms p95 ({n} samples)"),
                _ => "n/a".into(),
            },
            last.state,
            last.reason,
            last.guard
        );
    };
    println!("refresh: {:?} Hz", engine.stats().refresh_hz);
    run_phase("off", false);
    run_phase("on", true);
    run_phase("off again", false);
    engine.stop();
}

#[cfg(not(windows))]
fn main() {
    eprintln!("bench runs on Windows only");
}
