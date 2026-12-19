//! Per-frame decisions of the engine runner, kept apart from the Windows code
//! so they can be tested anywhere: whether to generate, what to show, at which
//! size, and the stats the UI reads.
use serde::Serialize;

use crate::latency::LatencyStats;
use crate::pacing::PacingMode;
use crate::settings::{FrameMode, FrameSettings, Upscaler};

/// What the runner does with the newest real frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Plan {
    /// Our window is shown over the game.
    pub output: bool,
    /// Generated frames are made (×2).
    pub generate: bool,
    pub pacing: PacingMode,
}

/// Inputs for [`plan`].
#[derive(Debug, Clone, Copy)]
pub struct PlanInput {
    pub settings: FrameSettings,
    /// What auto mode (or the fixed mode) says about generation.
    pub auto_on: bool,
    /// The hotkey toggle; off means "show the game untouched".
    pub enabled: bool,
    /// The GPU guard allows the engine to run.
    pub guard_ok: bool,
    /// The game window is in front and not minimised.
    pub focused: bool,
}

pub fn plan(i: PlanInput) -> Plan {
    let off = Plan { output: false, generate: false, pacing: PacingMode::Passthrough };
    if !i.enabled || !i.focused || !i.guard_ok {
        return off;
    }
    let s = i.settings;
    let generate = s.frame_gen && s.mode != FrameMode::AlwaysOff && i.auto_on;
    // An upscaler with nothing to scale only sharpens; that is still output,
    // because the user asked for it.
    let upscale = s.upscaler != Upscaler::Off;
    if !generate && !upscale {
        return off;
    }
    let pacing = if !generate {
        PacingMode::Passthrough
    } else if s.low_latency {
        PacingMode::Predict
    } else {
        PacingMode::Interpolate
    };
    Plan { output: true, generate, pacing }
}

/// Output size: the game's own size, or the whole monitor when an upscaler is
/// on and the game window is smaller than the monitor.
pub fn output_size(client: (u32, u32), monitor: (u32, u32), upscaler: Upscaler) -> (u32, u32) {
    if upscaler == Upscaler::Off || client.0 == 0 || client.1 == 0 {
        return client;
    }
    if client.0 >= monitor.0 || client.1 >= monitor.1 {
        return client;
    }
    // keep the game's aspect ratio inside the monitor
    let sx = monitor.0 as f64 / client.0 as f64;
    let sy = monitor.1 as f64 / client.1 as f64;
    let s = sx.min(sy);
    // NIS works up to 2× per axis; FSR 1 has no hard limit but quality falls off past that too
    let s = s.min(2.0);
    (((client.0 as f64 * s).round() as u32).max(1), ((client.1 as f64 * s).round() as u32).max(1))
}

/// Where the crop of the game's client area sits inside the captured window
/// image. Windows Graphics Capture returns the whole window with its frame;
/// the engine works on the client area only. All values in pixels.
pub fn client_crop(frame_origin: (i32, i32), frame_size: (u32, u32), client_origin: (i32, i32), client_size: (u32, u32)) -> (u32, u32, u32, u32) {
    let x = (client_origin.0 - frame_origin.0).max(0) as u32;
    let y = (client_origin.1 - frame_origin.1).max(0) as u32;
    let x = x.min(frame_size.0.saturating_sub(1));
    let y = y.min(frame_size.1.saturating_sub(1));
    let w = client_size.0.min(frame_size.0 - x).max(1);
    let h = client_size.1.min(frame_size.1 - y).max(1);
    (x, y, w, h)
}

/// Why the engine stopped or is not showing anything.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StopReason {
    /// This Windows build has no Windows Graphics Capture.
    Unsupported,
    CaptureFailed,
    /// Frames come through black: usually exclusive fullscreen.
    BlackFrames,
    DeviceLost,
    GpuOverBudget,
    GameFpsDropped,
    WindowGone,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EngineState {
    Idle,
    Starting,
    /// Capturing and measuring; output may be on or off.
    Running,
    /// Game is not in front (Alt+Tab, minimised): nothing drawn.
    Paused,
    /// Stopped for this game.
    Failed,
}

/// What the UI shows. Real and presented FPS are counted separately: real FPS
/// only from the game's own frames, presented FPS from what reached the screen.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStats {
    pub state: EngineState,
    pub reason: Option<StopReason>,
    pub refresh_hz: Option<f64>,
    pub real_fps: Option<f64>,
    pub real_low1: Option<f64>,
    pub presented_fps: Option<f64>,
    pub generating: bool,
    pub output: bool,
    pub enabled: bool,
    /// "ok", "cooling" or "gave_up"
    pub guard: &'static str,
    pub gpu_ms: Option<f64>,
    /// Game frame reaching the compositor -> our frame on screen, measured from
    /// DXGI frame statistics. `None` until there are samples; never estimated.
    pub latency: Option<LatencyOut>,
    /// The delay ×2 adds by design (half a real frame + processing), from the
    /// pacer's model: shown labelled as an estimate.
    pub modelled_delay_ms: Option<f64>,
    pub src_size: Option<(u32, u32)>,
    pub out_size: Option<(u32, u32)>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatencyOut {
    pub avg_ms: f64,
    pub p95_ms: f64,
    pub samples: usize,
}

impl From<LatencyStats> for LatencyOut {
    fn from(s: LatencyStats) -> Self {
        LatencyOut { avg_ms: s.avg_ms, p95_ms: s.p95_ms, samples: s.samples }
    }
}

impl Default for EngineStats {
    fn default() -> Self {
        EngineStats {
            state: EngineState::Idle,
            reason: None,
            refresh_hz: None,
            real_fps: None,
            real_low1: None,
            presented_fps: None,
            generating: false,
            output: false,
            enabled: true,
            guard: "ok",
            gpu_ms: None,
            latency: None,
            modelled_delay_ms: None,
            src_size: None,
            out_size: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input() -> PlanInput {
        PlanInput { settings: FrameSettings { mode: FrameMode::Auto, ..Default::default() }, auto_on: true, enabled: true, guard_ok: true, focused: true }
    }

    #[test]
    fn generates_when_auto_says_so() {
        let p = plan(input());
        assert!(p.output && p.generate);
        assert_eq!(p.pacing, PacingMode::Interpolate);
    }

    #[test]
    fn nothing_shown_when_auto_is_off_and_no_upscaler() {
        let p = plan(PlanInput { auto_on: false, ..input() });
        assert!(!p.output && !p.generate);
    }

    #[test]
    fn hotkey_alt_tab_and_guard_all_stop_output() {
        for i in [PlanInput { enabled: false, ..input() }, PlanInput { focused: false, ..input() }, PlanInput { guard_ok: false, ..input() }] {
            assert!(!plan(i).output);
        }
    }

    #[test]
    fn upscaler_alone_shows_real_frames_only() {
        let s = FrameSettings { mode: FrameMode::AlwaysOff, upscaler: Upscaler::Fsr, ..Default::default() };
        let p = plan(PlanInput { settings: s, auto_on: false, ..input() });
        assert!(p.output && !p.generate);
        assert_eq!(p.pacing, PacingMode::Passthrough);
    }

    #[test]
    fn low_latency_predicts() {
        let s = FrameSettings { mode: FrameMode::Auto, low_latency: true, ..Default::default() };
        assert_eq!(plan(PlanInput { settings: s, ..input() }).pacing, PacingMode::Predict);
    }

    #[test]
    fn frame_gen_off_never_generates() {
        let s = FrameSettings { frame_gen: false, mode: FrameMode::AlwaysOn, ..Default::default() };
        assert!(!plan(PlanInput { settings: s, ..input() }).generate);
    }

    #[test]
    fn output_size_scales_into_the_monitor() {
        assert_eq!(output_size((1280, 720), (2560, 1440), Upscaler::Off), (1280, 720));
        assert_eq!(output_size((1280, 720), (2560, 1440), Upscaler::Fsr), (2560, 1440));
        // 4:3 game on a 16:9 monitor keeps 4:3
        assert_eq!(output_size((1024, 768), (1920, 1080), Upscaler::Nis), (1440, 1080));
        // already full size: no scaling, the upscaler only sharpens
        assert_eq!(output_size((1920, 1080), (1920, 1080), Upscaler::Fsr), (1920, 1080));
        // at most 2× per axis
        assert_eq!(output_size((640, 360), (3840, 2160), Upscaler::Fsr), (1280, 720));
    }

    #[test]
    fn crop_skips_the_window_frame() {
        // window frame at (100, 50), 1296×759 with a 31 px title bar and 8 px borders
        assert_eq!(client_crop((100, 50), (1296, 759), (108, 81), (1280, 720)), (8, 31, 1280, 720));
        // borderless: crop is the whole frame
        assert_eq!(client_crop((0, 0), (1920, 1080), (0, 0), (1920, 1080)), (0, 0, 1920, 1080));
        // client bigger than the captured image (mid-resize): clamped
        assert_eq!(client_crop((0, 0), (800, 600), (0, 0), (1024, 768)), (0, 0, 800, 600));
    }

    #[test]
    fn stats_serialise_for_the_ui() {
        let s = EngineStats { real_fps: Some(58.0), reason: Some(StopReason::BlackFrames), ..Default::default() };
        let j = serde_json::to_value(&s).unwrap();
        assert_eq!(j["realFps"], 58.0);
        assert_eq!(j["reason"], "black_frames");
        assert_eq!(j["state"], "idle");
        assert!(j["latency"].is_null());
    }
}
