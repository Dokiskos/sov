//! Windows side: the monitor's refresh rate, focus state and Windows Graphics
//! Capture of a game window. Nothing here opens or touches the game process.
pub mod capture;
pub mod display;
pub mod engine;
pub mod gpu;
pub mod overlay;

pub use capture::{CapturedFrame, WindowCapture};
pub use display::{is_foreground, is_minimized, refresh_rate_for_window};
