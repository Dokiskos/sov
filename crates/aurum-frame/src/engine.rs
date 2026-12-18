//! The running engine for one game: a handle the app keeps while the game is
//! open. On Windows it owns a worker thread that captures the game window,
//! processes frames on the GPU and shows them in the overlay; elsewhere it
//! reports [`StopReason::Unsupported`].
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

use crate::plan::{EngineState, EngineStats, StopReason};
use crate::settings::FrameSettings;

/// State shared between the handle and the worker thread.
pub(crate) struct Shared {
    pub stop: AtomicBool,
    pub enabled: AtomicBool,
    /// bumped on every settings change so the worker notices
    pub settings_gen: AtomicU64,
    pub settings: Mutex<FrameSettings>,
    pub stats: Mutex<EngineStats>,
}

impl Shared {
    fn new(settings: FrameSettings) -> Self {
        Shared {
            stop: AtomicBool::new(false),
            enabled: AtomicBool::new(true),
            settings_gen: AtomicU64::new(0),
            settings: Mutex::new(settings.sanitized()),
            stats: Mutex::new(EngineStats { state: EngineState::Starting, ..Default::default() }),
        }
    }

    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn publish(&self, s: EngineStats) {
        *self.stats.lock().unwrap() = s;
    }

    pub fn fail(&self, reason: StopReason) {
        let mut st = self.stats.lock().unwrap();
        st.state = EngineState::Failed;
        st.reason = Some(reason);
        st.output = false;
        st.generating = false;
    }
}

pub struct Engine {
    shared: Arc<Shared>,
    thread: Option<JoinHandle<()>>,
}

impl Engine {
    /// Starts the engine on the game's top-level window (`hwnd` as an integer).
    pub fn start(hwnd: isize, settings: FrameSettings) -> Engine {
        let shared = Arc::new(Shared::new(settings));
        #[cfg(windows)]
        {
            let sh = shared.clone();
            let thread = std::thread::Builder::new()
                .name("sov-frame".into())
                .spawn(move || crate::win::engine::run(hwnd, sh))
                .ok();
            if thread.is_none() {
                shared.fail(StopReason::CaptureFailed);
            }
            Engine { shared, thread }
        }
        #[cfg(not(windows))]
        {
            let _ = hwnd;
            shared.fail(StopReason::Unsupported);
            Engine { shared, thread: None }
        }
    }

    pub fn stats(&self) -> EngineStats {
        let mut s = self.shared.stats.lock().unwrap().clone();
        s.enabled = self.shared.enabled.load(Ordering::Relaxed);
        s
    }

    pub fn settings(&self) -> FrameSettings {
        *self.shared.settings.lock().unwrap()
    }

    pub fn set_settings(&self, s: FrameSettings) {
        *self.shared.settings.lock().unwrap() = s.sanitized();
        self.shared.settings_gen.fetch_add(1, Ordering::Relaxed);
    }

    pub fn set_enabled(&self, on: bool) {
        self.shared.enabled.store(on, Ordering::Relaxed);
    }

    /// The hotkey: flips between processing and showing the game untouched.
    pub fn toggle(&self) -> bool {
        !self.shared.enabled.fetch_xor(true, Ordering::Relaxed)
    }

    /// The worker has ended (game closed, failure or stop).
    pub fn finished(&self) -> bool {
        self.thread.as_ref().is_none_or(|t| t.is_finished())
    }

    /// Stops the worker and waits until every resource is released.
    pub fn stop(mut self) {
        self.shutdown();
    }

    fn shutdown(&mut self) {
        self.shared.stop.store(true, Ordering::Relaxed);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toggle_flips_and_reports_new_state() {
        let e = Engine { shared: Arc::new(Shared::new(FrameSettings::default())), thread: None };
        assert!(e.stats().enabled);
        assert!(!e.toggle());
        assert!(!e.stats().enabled);
        assert!(e.toggle());
    }

    #[test]
    fn settings_are_sanitised_and_versioned() {
        let e = Engine { shared: Arc::new(Shared::new(FrameSettings::default())), thread: None };
        e.set_settings(FrameSettings { sharpness: 9.0, ..Default::default() });
        assert_eq!(e.settings().sharpness, 1.0);
        assert_eq!(e.shared.settings_gen.load(Ordering::Relaxed), 1);
    }

    #[cfg(not(windows))]
    #[test]
    fn other_systems_report_unsupported() {
        let e = Engine::start(0, FrameSettings::default());
        let s = e.stats();
        assert_eq!(s.state, EngineState::Failed);
        assert_eq!(s.reason, Some(StopReason::Unsupported));
        assert!(e.finished());
    }
}
