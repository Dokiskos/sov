//! Turns the engine off when the GPU can't keep up.
//!
//! Each processed frame reports how long its GPU work took. If too many frames in
//! a row miss their budget, or the game's own FPS drops hard because the engine
//! is taking GPU time from it, the guard trips: processing stops and the game is
//! shown as is. After a cooldown it may try again; after a few trips it stays off
//! until the game is restarted.
use std::collections::VecDeque;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GuardConfig {
    /// Frames to look back over.
    pub window: usize,
    /// Trip when more than this share of the window is over budget.
    pub max_over_share: f64,
    /// Trip when the real FPS with the engine on falls below this share of the FPS before it.
    pub min_fps_kept: f64,
    pub cooldown_secs: f64,
    /// Trips before the guard gives up for this game session.
    pub max_trips: u32,
}

impl Default for GuardConfig {
    fn default() -> Self {
        GuardConfig { window: 60, max_over_share: 0.25, min_fps_kept: 0.85, cooldown_secs: 10.0, max_trips: 3 }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum GuardState {
    Ok,
    /// Off until this time, then allowed to try again.
    CoolingDown { until: f64 },
    /// Off for the rest of this game session.
    GaveUp,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TripReason {
    OverBudget,
    GameFpsDropped,
    DeviceLost,
}

#[derive(Debug, Clone)]
pub struct GpuGuard {
    cfg: GuardConfig,
    over: VecDeque<bool>,
    trips: u32,
    state: GuardState,
    last_reason: Option<TripReason>,
}

impl GpuGuard {
    pub fn new(cfg: GuardConfig) -> Self {
        GpuGuard { cfg, over: VecDeque::new(), trips: 0, state: GuardState::Ok, last_reason: None }
    }

    pub fn state(&self) -> GuardState {
        self.state
    }

    pub fn last_reason(&self) -> Option<TripReason> {
        self.last_reason
    }

    /// Whether processing may run at `now`. Moves out of cooldown when it ends.
    pub fn allowed(&mut self, now: f64) -> bool {
        if let GuardState::CoolingDown { until } = self.state {
            if now >= until {
                self.state = GuardState::Ok;
                self.over.clear();
            }
        }
        self.state == GuardState::Ok
    }

    /// GPU time a processed frame took, against what it had.
    pub fn record(&mut self, now: f64, gpu_ms: f64, budget_ms: f64) {
        if self.state != GuardState::Ok {
            return;
        }
        self.over.push_back(!(gpu_ms.is_finite() && gpu_ms <= budget_ms));
        if self.over.len() > self.cfg.window {
            self.over.pop_front();
        }
        if self.over.len() == self.cfg.window {
            let share = self.over.iter().filter(|o| **o).count() as f64 / self.cfg.window as f64;
            if share > self.cfg.max_over_share {
                self.trip(now, TripReason::OverBudget);
            }
        }
    }

    /// Compare the game's real FPS before the engine started with now.
    pub fn check_game_fps(&mut self, now: f64, before: f64, with_engine: f64) {
        if self.state == GuardState::Ok && before > 0.0 && with_engine < before * self.cfg.min_fps_kept {
            self.trip(now, TripReason::GameFpsDropped);
        }
    }

    /// The GPU device was removed or reset: stop at once and don't retry.
    pub fn device_lost(&mut self) {
        self.last_reason = Some(TripReason::DeviceLost);
        self.state = GuardState::GaveUp;
    }

    fn trip(&mut self, now: f64, reason: TripReason) {
        self.trips += 1;
        self.last_reason = Some(reason);
        self.over.clear();
        self.state = if self.trips >= self.cfg.max_trips {
            GuardState::GaveUp
        } else {
            GuardState::CoolingDown { until: now + self.cfg.cooldown_secs }
        };
    }

    /// A new game session starts clean.
    pub fn reset(&mut self) {
        *self = GpuGuard::new(self.cfg);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stays_ok_within_budget() {
        let mut g = GpuGuard::new(GuardConfig::default());
        for i in 0..500 {
            g.record(i as f64 / 60.0, 2.0, 6.0);
        }
        assert!(g.allowed(10.0));
    }

    #[test]
    fn a_few_slow_frames_are_fine() {
        let mut g = GpuGuard::new(GuardConfig::default());
        for i in 0..600 {
            let ms = if i % 10 == 0 { 9.0 } else { 3.0 };
            g.record(i as f64 / 60.0, ms, 6.0);
        }
        assert_eq!(g.state(), GuardState::Ok);
    }

    #[test]
    fn trips_cools_down_and_gives_up() {
        let mut g = GpuGuard::new(GuardConfig::default());
        let mut now = 0.0;
        for trip in 1..=3 {
            while g.allowed(now) {
                g.record(now, 12.0, 6.0);
                now += 1.0 / 60.0;
            }
            assert_eq!(g.last_reason(), Some(TripReason::OverBudget));
            if trip < 3 {
                assert!(matches!(g.state(), GuardState::CoolingDown { .. }));
                assert!(!g.allowed(now + 5.0));
                now += 10.0;
                assert!(g.allowed(now));
            }
        }
        assert_eq!(g.state(), GuardState::GaveUp);
        assert!(!g.allowed(now + 1000.0));
        g.reset();
        assert!(g.allowed(now));
    }

    #[test]
    fn game_fps_drop_trips() {
        let mut g = GpuGuard::new(GuardConfig::default());
        g.check_game_fps(1.0, 100.0, 90.0);
        assert_eq!(g.state(), GuardState::Ok);
        g.check_game_fps(2.0, 100.0, 70.0);
        assert_eq!(g.last_reason(), Some(TripReason::GameFpsDropped));
        assert!(!g.allowed(2.5));
    }

    #[test]
    fn nan_timing_counts_as_over() {
        let mut g = GpuGuard::new(GuardConfig { window: 4, ..Default::default() });
        for i in 0..4 {
            g.record(i as f64, f64::NAN, 6.0);
        }
        assert!(!g.allowed(4.0));
    }

    #[test]
    fn device_lost_is_final() {
        let mut g = GpuGuard::new(GuardConfig::default());
        g.device_lost();
        assert!(!g.allowed(1e9));
    }
}
