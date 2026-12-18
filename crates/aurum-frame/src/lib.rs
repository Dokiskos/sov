//! SOV smoothness engine (roadmap 18).
//!
//! The engine never touches the game process: it reads the game's window through
//! Windows Graphics Capture, works on the copy on the GPU and shows the result in
//! its own window. Everything here except [`win`] is plain logic that runs and is
//! tested on any OS:
//!
//! - [`settings`]: per-game settings (auto / always on / always off, upscaler, sharpness, low latency)
//! - [`fps`]: the game's real FPS, counted only from captured frames, never from generated ones
//! - [`auto`]: turns frame generation on below the refresh rate and off above it, with two thresholds
//! - [`guard`]: turns the engine off safely when the GPU can't keep up
//! - [`pacing`]: when each real and generated frame goes to the screen
//! - [`latency`]: measured capture-to-present delay that the engine adds
//! - [`upscale`]: FSR 1 and NIS constants
//! - [`session`]: what to do on Alt+Tab, resize, monitor change and game exit
//! - [`plan`]: per-frame decisions, output size, client-area crop and the stats the UI shows
//! - [`engine`]: the handle the app keeps per game; on Windows it runs capture -> GPU -> overlay
//! - [`reference`]: CPU copy of the motion and middle-frame shaders, for tests
pub mod auto;
pub mod engine;
pub mod fps;
pub mod guard;
pub mod latency;
pub mod nis_coef;
pub mod pacing;
pub mod plan;
pub mod reference;
pub mod session;
pub mod settings;
pub mod shader_src;
pub mod upscale;

#[cfg(windows)]
pub mod win;

pub use auto::{AutoConfig, AutoController, Decision};
pub use engine::Engine;
pub use fps::{FpsMeter, FrameStats};
pub use guard::{GpuGuard, GuardConfig, GuardState};
pub use latency::LatencyMeter;
pub use pacing::{PacedFrame, Pacer, PacingMode};
pub use plan::{EngineState, EngineStats, Plan, PlanInput, StopReason};
pub use session::{Action, Event, Session, SessionState};
pub use settings::{FrameMode, FrameSettings, QualityPreset, Upscaler};
