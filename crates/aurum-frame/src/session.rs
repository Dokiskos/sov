//! What the engine does when the game window changes.
//!
//! - Alt+Tab or minimise: output stops and the overlay hides; nothing is drawn
//!   over the desktop or another app. Coming back starts measuring afresh.
//! - Resize or resolution change: GPU textures are rebuilt at the new size.
//! - Window moved to another monitor: that monitor's refresh rate is read again.
//! - Game exits, capture fails or the GPU device is lost: everything is released.
//!
//! The engine only reads the window through Windows Graphics Capture. It never
//! opens the game process, injects code or hooks its graphics calls, so it stays
//! out of anti-cheat's way.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Event {
    GameStarted { width: u32, height: u32, refresh_hz: f64 },
    /// Game window lost focus or was minimised (Alt+Tab, Win key, another app).
    LostFocus,
    GotFocus,
    Resized { width: u32, height: u32 },
    MonitorChanged { refresh_hz: f64 },
    CaptureFailed,
    DeviceLost,
    GameExited,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Action {
    StartCapture { width: u32, height: u32 },
    PauseOutput,
    /// Show output again and forget earlier FPS history.
    ResumeOutput,
    RebuildTextures { width: u32, height: u32 },
    UseRefresh { hz: f64 },
    /// Stop capture, close the overlay and free every GPU resource.
    ReleaseAll,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum SessionState {
    Idle,
    Running { width: u32, height: u32, refresh_hz: f64, focused: bool },
    /// Stopped for this game because something failed; resets when the game exits.
    Failed,
}

#[derive(Debug, Clone)]
pub struct Session {
    state: SessionState,
}

impl Default for Session {
    fn default() -> Self {
        Session { state: SessionState::Idle }
    }
}

impl Session {
    pub fn state(&self) -> SessionState {
        self.state
    }

    /// Whether processed frames should be shown right now.
    pub fn output_on(&self) -> bool {
        matches!(self.state, SessionState::Running { focused: true, .. })
    }

    pub fn handle(&mut self, ev: Event) -> Vec<Action> {
        use SessionState::*;
        match (self.state, ev) {
            (Idle, Event::GameStarted { width, height, refresh_hz }) if width > 0 && height > 0 => {
                self.state = Running { width, height, refresh_hz, focused: true };
                vec![Action::UseRefresh { hz: refresh_hz }, Action::StartCapture { width, height }]
            }
            (Running { focused: true, width, height, refresh_hz }, Event::LostFocus) => {
                self.state = Running { width, height, refresh_hz, focused: false };
                vec![Action::PauseOutput]
            }
            (Running { focused: false, width, height, refresh_hz }, Event::GotFocus) => {
                self.state = Running { width, height, refresh_hz, focused: true };
                vec![Action::ResumeOutput]
            }
            (Running { width, height, refresh_hz, focused }, Event::Resized { width: w, height: h }) => {
                if w == 0 || h == 0 {
                    // minimised windows report 0×0
                    if focused {
                        self.state = Running { width, height, refresh_hz, focused: false };
                        return vec![Action::PauseOutput];
                    }
                    return vec![];
                }
                if (w, h) == (width, height) {
                    return vec![];
                }
                self.state = Running { width: w, height: h, refresh_hz, focused };
                let mut out = vec![Action::RebuildTextures { width: w, height: h }];
                if focused {
                    out.push(Action::ResumeOutput);
                }
                out
            }
            (Running { width, height, focused, refresh_hz }, Event::MonitorChanged { refresh_hz: hz }) => {
                if (hz - refresh_hz).abs() < 0.01 || hz.is_nan() || hz <= 0.0 {
                    return vec![];
                }
                self.state = Running { width, height, refresh_hz: hz, focused };
                vec![Action::UseRefresh { hz }, Action::ResumeOutput]
            }
            (Running { .. }, Event::CaptureFailed | Event::DeviceLost) => {
                self.state = Failed;
                vec![Action::ReleaseAll]
            }
            (Running { .. }, Event::GameExited) => {
                self.state = Idle;
                vec![Action::ReleaseAll]
            }
            (Failed, Event::GameExited) => {
                self.state = Idle;
                vec![]
            }
            _ => vec![],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn started() -> Session {
        let mut s = Session::default();
        let a = s.handle(Event::GameStarted { width: 1920, height: 1080, refresh_hz: 144.0 });
        assert_eq!(a, vec![Action::UseRefresh { hz: 144.0 }, Action::StartCapture { width: 1920, height: 1080 }]);
        s
    }

    #[test]
    fn alt_tab_pauses_and_resumes() {
        let mut s = started();
        assert!(s.output_on());
        assert_eq!(s.handle(Event::LostFocus), vec![Action::PauseOutput]);
        assert!(!s.output_on());
        assert_eq!(s.handle(Event::LostFocus), vec![]);
        assert_eq!(s.handle(Event::GotFocus), vec![Action::ResumeOutput]);
        assert!(s.output_on());
    }

    #[test]
    fn minimise_reports_zero_size() {
        let mut s = started();
        assert_eq!(s.handle(Event::Resized { width: 0, height: 0 }), vec![Action::PauseOutput]);
        assert_eq!(s.handle(Event::GotFocus), vec![Action::ResumeOutput]);
    }

    #[test]
    fn resolution_change_rebuilds() {
        let mut s = started();
        assert_eq!(s.handle(Event::Resized { width: 1920, height: 1080 }), vec![]);
        assert_eq!(
            s.handle(Event::Resized { width: 2560, height: 1440 }),
            vec![Action::RebuildTextures { width: 2560, height: 1440 }, Action::ResumeOutput]
        );
        s.handle(Event::LostFocus);
        assert_eq!(s.handle(Event::Resized { width: 1280, height: 720 }), vec![Action::RebuildTextures { width: 1280, height: 720 }]);
        assert!(!s.output_on());
    }

    #[test]
    fn monitor_change_reads_refresh() {
        let mut s = started();
        assert_eq!(s.handle(Event::MonitorChanged { refresh_hz: 144.0 }), vec![]);
        assert_eq!(s.handle(Event::MonitorChanged { refresh_hz: 60.0 }), vec![Action::UseRefresh { hz: 60.0 }, Action::ResumeOutput]);
    }

    #[test]
    fn exit_releases_everything() {
        let mut s = started();
        assert_eq!(s.handle(Event::GameExited), vec![Action::ReleaseAll]);
        assert_eq!(s.state(), SessionState::Idle);
    }

    #[test]
    fn failure_releases_and_waits_for_exit() {
        let mut s = started();
        assert_eq!(s.handle(Event::DeviceLost), vec![Action::ReleaseAll]);
        assert_eq!(s.state(), SessionState::Failed);
        assert_eq!(s.handle(Event::GotFocus), vec![]);
        assert_eq!(s.handle(Event::GameExited), vec![]);
        assert_eq!(s.state(), SessionState::Idle);
    }

    #[test]
    fn zero_sized_start_is_ignored() {
        let mut s = Session::default();
        assert_eq!(s.handle(Event::GameStarted { width: 0, height: 0, refresh_hz: 60.0 }), vec![]);
    }
}
