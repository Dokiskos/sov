//! The game's real FPS.
//!
//! Only frames that came out of the capture (new frames the game itself drew) are
//! fed in. Generated frames never are, so the number stays the game's own and the
//! engine's ×2 can't inflate it. Times are in seconds from any fixed start.
use std::collections::VecDeque;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FrameStats {
    pub fps: f64,
    pub avg_frame_ms: f64,
    /// 99th percentile frame time
    pub p99_frame_ms: f64,
    /// FPS of the slowest 1% of frames
    pub low_1_fps: f64,
    pub samples: usize,
}

#[derive(Debug, Clone)]
pub struct FpsMeter {
    window: f64,
    stamps: VecDeque<f64>,
}

impl FpsMeter {
    /// `window`: how many seconds of frames to average over.
    pub fn new(window: f64) -> Self {
        FpsMeter { window: window.max(0.05), stamps: VecDeque::new() }
    }

    /// A real frame arrived at time `t`. Out-of-order or repeated times are ignored.
    pub fn record(&mut self, t: f64) {
        if !t.is_finite() {
            return;
        }
        if let Some(&last) = self.stamps.back() {
            if t <= last {
                return;
            }
        }
        self.stamps.push_back(t);
        self.trim(t);
    }

    fn trim(&mut self, now: f64) {
        while let Some(&first) = self.stamps.front() {
            // keep one frame older than the window so the first interval counts
            if now - first > self.window && self.stamps.len() > 2 && now - self.stamps[1] >= self.window {
                self.stamps.pop_front();
            } else {
                break;
            }
        }
    }

    pub fn clear(&mut self) {
        self.stamps.clear();
    }

    /// Stats at time `now`. A game that stopped drawing counts as slow: the open
    /// gap since its last frame is included. `None` until two frames arrived.
    pub fn stats(&self, now: f64) -> Option<FrameStats> {
        if self.stamps.len() < 2 {
            return None;
        }
        let mut times: Vec<f64> = self.stamps.iter().zip(self.stamps.iter().skip(1)).map(|(a, b)| b - a).collect();
        let last = *self.stamps.back().unwrap();
        let gap = now - last;
        let avg_closed = times.iter().sum::<f64>() / times.len() as f64;
        if gap > avg_closed * 2.0 {
            times.push(gap);
        }
        let n = times.len();
        let total: f64 = times.iter().sum();
        let avg = total / n as f64;
        let mut sorted = times.clone();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let p99 = sorted[((n as f64 * 0.99).ceil() as usize).clamp(1, n) - 1];
        let worst = (n / 100).max(1);
        let low = sorted[n - worst..].iter().sum::<f64>() / worst as f64;
        Some(FrameStats {
            fps: 1.0 / avg,
            avg_frame_ms: avg * 1000.0,
            p99_frame_ms: p99 * 1000.0,
            low_1_fps: 1.0 / low,
            samples: n,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed(m: &mut FpsMeter, fps: f64, from: f64, secs: f64) -> f64 {
        let dt = 1.0 / fps;
        let mut t = from;
        while t < from + secs {
            m.record(t);
            t += dt;
        }
        t - dt
    }

    #[test]
    fn needs_two_frames() {
        let mut m = FpsMeter::new(1.0);
        assert!(m.stats(0.0).is_none());
        m.record(0.0);
        assert!(m.stats(0.0).is_none());
        m.record(0.016);
        assert!(m.stats(0.016).is_some());
    }

    #[test]
    fn steady_60() {
        let mut m = FpsMeter::new(1.0);
        let end = feed(&mut m, 60.0, 0.0, 2.0);
        let s = m.stats(end).unwrap();
        assert!((s.fps - 60.0).abs() < 0.5, "{s:?}");
        assert!((s.avg_frame_ms - 16.67).abs() < 0.1);
        assert!((s.low_1_fps - 60.0).abs() < 1.0);
    }

    #[test]
    fn window_forgets_old_frames() {
        let mut m = FpsMeter::new(1.0);
        let end = feed(&mut m, 144.0, 0.0, 2.0);
        let end = feed(&mut m, 40.0, end + 1.0 / 40.0, 2.0);
        let s = m.stats(end).unwrap();
        assert!((s.fps - 40.0).abs() < 1.0, "{s:?}");
    }

    #[test]
    fn stutter_shows_in_lows_not_average() {
        let mut m = FpsMeter::new(2.0);
        let mut t = 0.0;
        for i in 0..120 {
            m.record(t);
            t += if i == 60 { 0.1 } else { 1.0 / 60.0 };
        }
        let s = m.stats(t - 1.0 / 60.0).unwrap();
        assert!(s.fps > 50.0);
        // one hitch in ~120 frames sits in the slowest 1%, just past the 99th percentile
        assert!(s.p99_frame_ms < 20.0, "{s:?}");
        assert!(s.low_1_fps <= 11.0, "{s:?}");
    }

    #[test]
    fn frozen_game_reads_as_slow() {
        let mut m = FpsMeter::new(1.0);
        let end = feed(&mut m, 60.0, 0.0, 1.0);
        let s = m.stats(end + 0.5).unwrap();
        assert!(s.fps < 60.0);
        assert!(s.p99_frame_ms >= 499.0);
    }

    #[test]
    fn ignores_repeats_and_nan() {
        let mut m = FpsMeter::new(1.0);
        m.record(1.0);
        m.record(1.0);
        m.record(0.5);
        m.record(f64::NAN);
        m.record(1.02);
        assert_eq!(m.stats(1.02).unwrap().samples, 1);
    }
}
