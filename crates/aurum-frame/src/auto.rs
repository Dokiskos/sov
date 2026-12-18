//! Auto mode: frame generation turns on when the game's real FPS falls below the
//! monitor's refresh rate and off when it is back near it.
//!
//! Two thresholds with a gap between them, plus a hold time on each side, keep it
//! from flipping on and off when the FPS hovers around the refresh rate.
use crate::settings::FrameMode;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AutoConfig {
    /// Turn on when real FPS < refresh × this.
    pub on_below: f64,
    /// Turn off when real FPS ≥ refresh × this. Must be above `on_below`.
    pub off_above: f64,
    /// Seconds the FPS must stay low before turning on.
    pub on_hold: f64,
    /// Seconds the FPS must stay high before turning off.
    pub off_hold: f64,
    /// Below this real FPS the frames are too far apart for a usable middle frame,
    /// so auto mode leaves generation off. Always-on ignores it.
    pub min_real_fps: f64,
}

impl Default for AutoConfig {
    fn default() -> Self {
        AutoConfig { on_below: 0.90, off_above: 0.98, on_hold: 1.0, off_hold: 3.0, min_real_fps: 20.0 }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    /// Generation should be running.
    On,
    Off,
}

#[derive(Debug, Clone)]
pub struct AutoController {
    cfg: AutoConfig,
    active: bool,
    /// When the current "should switch" condition started, if it holds now.
    pending_since: Option<f64>,
}

impl AutoController {
    pub fn new(cfg: AutoConfig) -> Self {
        assert!(cfg.off_above > cfg.on_below, "off threshold must be above on threshold");
        AutoController { cfg, active: false, pending_since: None }
    }

    pub fn is_active(&self) -> bool {
        self.active
    }

    /// Forget history, for example after Alt+Tab or a resolution change.
    pub fn reset(&mut self) {
        self.active = false;
        self.pending_since = None;
    }

    /// One step. `real_fps` is `None` while there is no measurement yet.
    pub fn update(&mut self, now: f64, mode: FrameMode, real_fps: Option<f64>, refresh_hz: f64) -> Decision {
        match mode {
            FrameMode::AlwaysOn => {
                self.active = true;
                self.pending_since = None;
            }
            FrameMode::AlwaysOff => {
                self.active = false;
                self.pending_since = None;
            }
            FrameMode::Auto => self.step_auto(now, real_fps, refresh_hz),
        }
        if self.active { Decision::On } else { Decision::Off }
    }

    fn step_auto(&mut self, now: f64, real_fps: Option<f64>, refresh_hz: f64) {
        let (Some(fps), true) = (real_fps, refresh_hz.is_finite() && refresh_hz > 0.0) else {
            self.pending_since = None;
            return;
        };
        let want_switch = if self.active {
            fps >= refresh_hz * self.cfg.off_above || fps < self.cfg.min_real_fps
        } else {
            fps < refresh_hz * self.cfg.on_below && fps >= self.cfg.min_real_fps
        };
        if !want_switch {
            self.pending_since = None;
            return;
        }
        let since = *self.pending_since.get_or_insert(now);
        let hold = if self.active { self.cfg.off_hold } else { self.cfg.on_hold };
        if now - since >= hold {
            self.active = !self.active;
            self.pending_since = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(c: &mut AutoController, fps: f64, from: f64, secs: f64) -> (f64, usize) {
        let mut flips = 0;
        let mut t = from;
        let mut last = c.is_active();
        while t < from + secs {
            c.update(t, FrameMode::Auto, Some(fps), 144.0);
            if c.is_active() != last {
                flips += 1;
                last = c.is_active();
            }
            t += 0.1;
        }
        (t, flips)
    }

    #[test]
    fn turns_on_after_hold_and_off_after_recovery() {
        let mut c = AutoController::new(AutoConfig::default());
        let (t, _) = run(&mut c, 80.0, 0.0, 0.5);
        assert!(!c.is_active(), "too early");
        let (t, _) = run(&mut c, 80.0, t, 1.0);
        assert!(c.is_active());
        let (t, _) = run(&mut c, 143.0, t, 2.0);
        assert!(c.is_active(), "still holding");
        run(&mut c, 143.0, t, 1.5);
        assert!(!c.is_active());
    }

    #[test]
    fn hovering_between_thresholds_does_not_flip() {
        let mut c = AutoController::new(AutoConfig::default());
        let mut t = 0.0;
        let mut flips = 0;
        let mut last = false;
        // 132..138 FPS on 144 Hz sits between 129.6 (on) and 141.1 (off)
        for i in 0..600 {
            let fps = 132.0 + (i % 7) as f64;
            c.update(t, FrameMode::Auto, Some(fps), 144.0);
            if c.is_active() != last {
                flips += 1;
                last = c.is_active();
            }
            t += 0.05;
        }
        assert_eq!(flips, 0);
    }

    #[test]
    fn brief_dips_are_ignored() {
        let mut c = AutoController::new(AutoConfig::default());
        let mut t = 0.0;
        for i in 0..300 {
            let fps = if i % 10 < 5 { 100.0 } else { 144.0 };
            c.update(t, FrameMode::Auto, Some(fps), 144.0);
            assert!(!c.is_active());
            t += 0.1;
        }
    }

    #[test]
    fn oscillating_load_flips_rarely() {
        let mut c = AutoController::new(AutoConfig::default());
        // 2 s low, 2 s high, for a minute: off needs 3 s of high, so it stays on
        let mut t = 0.0;
        let mut flips = 0;
        let mut last = false;
        for i in 0..600 {
            let fps = if (i / 20) % 2 == 0 { 90.0 } else { 144.0 };
            c.update(t, FrameMode::Auto, Some(fps), 144.0);
            if c.is_active() != last {
                flips += 1;
                last = c.is_active();
            }
            t += 0.1;
        }
        assert_eq!(flips, 1);
    }

    #[test]
    fn very_low_fps_stays_off_in_auto() {
        let mut c = AutoController::new(AutoConfig::default());
        run(&mut c, 12.0, 0.0, 5.0);
        assert!(!c.is_active());
    }

    #[test]
    fn manual_modes_override() {
        let mut c = AutoController::new(AutoConfig::default());
        assert_eq!(c.update(0.0, FrameMode::AlwaysOn, Some(500.0), 60.0), Decision::On);
        assert_eq!(c.update(0.1, FrameMode::AlwaysOff, Some(10.0), 60.0), Decision::Off);
        assert_eq!(c.update(0.2, FrameMode::Auto, None, 60.0), Decision::Off);
    }

    #[test]
    fn no_refresh_rate_means_no_change() {
        let mut c = AutoController::new(AutoConfig::default());
        for i in 0..50 {
            c.update(i as f64 * 0.1, FrameMode::Auto, Some(30.0), 0.0);
        }
        assert!(!c.is_active());
    }
}
