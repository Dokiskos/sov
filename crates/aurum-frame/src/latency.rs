//! Measured delay the engine adds: time from a captured frame's arrival to the
//! moment its processed copy was presented. This is the part SOV adds on top of
//! the game's own input-to-screen delay; full click-to-photon needs a camera or
//! a latency tester on the user's machine.
use std::collections::VecDeque;

#[derive(Debug, Clone)]
pub struct LatencyMeter {
    cap: usize,
    samples: VecDeque<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LatencyStats {
    pub avg_ms: f64,
    pub p95_ms: f64,
    pub max_ms: f64,
    pub samples: usize,
}

impl LatencyMeter {
    pub fn new(cap: usize) -> Self {
        LatencyMeter { cap: cap.max(1), samples: VecDeque::new() }
    }

    pub fn record(&mut self, captured_at: f64, presented_at: f64) {
        let d = presented_at - captured_at;
        if !d.is_finite() || d < 0.0 {
            return;
        }
        self.samples.push_back(d);
        if self.samples.len() > self.cap {
            self.samples.pop_front();
        }
    }

    pub fn clear(&mut self) {
        self.samples.clear();
    }

    pub fn stats(&self) -> Option<LatencyStats> {
        if self.samples.is_empty() {
            return None;
        }
        let n = self.samples.len();
        let mut v: Vec<f64> = self.samples.iter().copied().collect();
        v.sort_by(|a, b| a.partial_cmp(b).unwrap());
        Some(LatencyStats {
            avg_ms: v.iter().sum::<f64>() / n as f64 * 1000.0,
            p95_ms: v[((n as f64 * 0.95).ceil() as usize).clamp(1, n) - 1] * 1000.0,
            max_ms: v[n - 1] * 1000.0,
            samples: n,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn measures_and_rolls() {
        let mut m = LatencyMeter::new(3);
        assert!(m.stats().is_none());
        m.record(0.0, 0.010);
        m.record(1.0, 1.020);
        m.record(2.0, 2.030);
        m.record(3.0, 3.040);
        m.record(4.0, 3.0); // clock went backwards: ignored
        let s = m.stats().unwrap();
        assert_eq!(s.samples, 3);
        assert!((s.avg_ms - 30.0).abs() < 1e-6);
        assert!((s.max_ms - 40.0).abs() < 1e-6);
    }
}
