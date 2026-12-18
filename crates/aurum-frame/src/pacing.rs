//! When each frame goes to the screen.
//!
//! - `Interpolate` (normal ×2): when real frame N arrives, the frame halfway between
//!   N-1 and N is shown first and N half a frame later. Every frame is shown about
//!   half a real frame plus the processing time late, which is the delay ×2 costs.
//! - `Predict` (low latency, for PvP): N is shown at once and a frame predicted
//!   half a frame ahead follows it. Only the processing time is added, but motion
//!   that changes direction shows more artefacts.
//! - `Passthrough`: the real frame only.
//!
//! Times are snapped to the monitor's refresh grid, and a generated frame that
//! would land on the same refresh as a real one is dropped, so pacing stays even.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PacingMode {
    Passthrough,
    Interpolate,
    Predict,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum FrameKind {
    Real,
    /// Halfway between the previous real frame and this one.
    Between,
    /// Half a frame after this one, predicted.
    Ahead,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PacedFrame {
    pub kind: FrameKind,
    pub present_at: f64,
}

#[derive(Debug, Clone)]
pub struct Pacer {
    refresh_interval: f64,
    /// a refresh happens at `vsync_phase + k × refresh_interval`
    vsync_phase: f64,
    smoothed: Option<f64>,
    last_arrival: Option<f64>,
}

impl Pacer {
    pub fn new(refresh_hz: f64) -> Self {
        Pacer { refresh_interval: 1.0 / refresh_hz.max(1.0), vsync_phase: 0.0, smoothed: None, last_arrival: None }
    }

    pub fn set_refresh(&mut self, refresh_hz: f64, vsync_phase: f64) {
        self.refresh_interval = 1.0 / refresh_hz.max(1.0);
        self.vsync_phase = vsync_phase;
    }

    /// Start over after a pause (Alt+Tab, resize).
    pub fn reset(&mut self) {
        self.smoothed = None;
        self.last_arrival = None;
    }

    /// Smoothed time between real frames, once known.
    pub fn real_interval(&self) -> Option<f64> {
        self.smoothed
    }

    fn snap(&self, t: f64) -> f64 {
        // the small slack keeps a time that is already on the grid from moving a whole refresh
        let k = ((t - self.vsync_phase) / self.refresh_interval - 1e-6).ceil();
        self.vsync_phase + k * self.refresh_interval
    }

    /// Real frame arrived at `arrival`; processing will take `processing` seconds.
    pub fn schedule(&mut self, arrival: f64, processing: f64, mode: PacingMode) -> Vec<PacedFrame> {
        let prev = self.last_arrival.replace(arrival);
        let dt = prev.map(|p| arrival - p).filter(|d| *d > 0.0);
        // A long gap (loading, hitch) isn't motion: don't blend across it.
        let hitch = matches!((dt, self.smoothed), (Some(d), Some(s)) if d > s * 4.0);
        if let Some(d) = dt {
            self.smoothed = Some(match self.smoothed {
                Some(s) if !hitch => s * 0.8 + d * 0.2,
                Some(s) => s,
                None => d,
            });
        }
        let ready = arrival + processing.max(0.0);
        let half = self.smoothed.map(|s| s / 2.0);
        let gen_ok = !hitch && half.is_some_and(|h| h >= self.refresh_interval * 0.999);

        match (mode, half) {
            (PacingMode::Interpolate, Some(h)) if gen_ok && prev.is_some() => {
                let between = self.snap(ready);
                let real = self.snap(between + h).max(between + self.refresh_interval);
                vec![
                    PacedFrame { kind: FrameKind::Between, present_at: between },
                    PacedFrame { kind: FrameKind::Real, present_at: real },
                ]
            }
            (PacingMode::Predict, Some(h)) if gen_ok => {
                let real = self.snap(ready);
                let ahead = self.snap(real + h).max(real + self.refresh_interval);
                vec![
                    PacedFrame { kind: FrameKind::Real, present_at: real },
                    PacedFrame { kind: FrameKind::Ahead, present_at: ahead },
                ]
            }
            _ => vec![PacedFrame { kind: FrameKind::Real, present_at: self.snap(ready) }],
        }
    }

    /// Delay the engine adds to what the player sees, by this model. A planning
    /// figure only; [`crate::LatencyMeter`] measures the real capture-to-present time.
    pub fn modelled_added_delay(&self, processing: f64, mode: PacingMode) -> Option<f64> {
        let s = self.smoothed?;
        Some(match mode {
            PacingMode::Interpolate => s / 2.0 + processing,
            PacingMode::Predict | PacingMode::Passthrough => processing,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn steady(p: &mut Pacer, fps: f64, n: usize, mode: PacingMode) -> Vec<PacedFrame> {
        let mut out = vec![];
        for i in 0..n {
            out.extend(p.schedule(i as f64 / fps, 0.002, mode));
        }
        out
    }

    #[test]
    fn interpolate_doubles_and_spaces_evenly() {
        let mut p = Pacer::new(120.0);
        let out = steady(&mut p, 60.0, 120, PacingMode::Interpolate);
        let tail: Vec<_> = out.iter().rev().take(40).rev().collect();
        let gens = tail.iter().filter(|f| f.kind == FrameKind::Between).count();
        assert_eq!(gens, 20);
        for w in tail.windows(2) {
            let gap = w[1].present_at - w[0].present_at;
            assert!((gap - 1.0 / 120.0).abs() < 1e-6, "gap {gap}");
        }
    }

    #[test]
    fn presents_land_on_refresh_grid() {
        let mut p = Pacer::new(144.0);
        p.set_refresh(144.0, 0.001);
        for f in steady(&mut p, 50.0, 60, PacingMode::Interpolate) {
            let k = (f.present_at - 0.001) * 144.0;
            assert!((k - k.round()).abs() < 1e-6);
        }
    }

    #[test]
    fn no_generated_frame_when_game_is_near_refresh() {
        let mut p = Pacer::new(60.0);
        let out = steady(&mut p, 58.0, 60, PacingMode::Interpolate);
        assert!(out.iter().all(|f| f.kind == FrameKind::Real));
    }

    #[test]
    fn hitch_is_not_blended() {
        let mut p = Pacer::new(144.0);
        steady(&mut p, 60.0, 30, PacingMode::Interpolate);
        let out = p.schedule(29.0 / 60.0 + 0.5, 0.002, PacingMode::Interpolate);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].kind, FrameKind::Real);
    }

    #[test]
    fn predict_shows_real_first() {
        let mut p = Pacer::new(120.0);
        let out = steady(&mut p, 60.0, 10, PacingMode::Predict);
        let last = &out[out.len() - 2..];
        assert_eq!(last[0].kind, FrameKind::Real);
        assert_eq!(last[1].kind, FrameKind::Ahead);
        assert!(last[0].present_at < 9.0 / 60.0 + 0.002 + 1.0 / 120.0 + 1e-9);
    }

    #[test]
    fn predict_model_adds_less_delay() {
        let mut p = Pacer::new(144.0);
        steady(&mut p, 60.0, 30, PacingMode::Interpolate);
        let i = p.modelled_added_delay(0.003, PacingMode::Interpolate).unwrap();
        let l = p.modelled_added_delay(0.003, PacingMode::Predict).unwrap();
        assert!((i - (1.0 / 120.0 + 0.003)).abs() < 1e-3);
        assert!((l - 0.003).abs() < 1e-9);
    }

    #[test]
    fn passthrough_only_real() {
        let mut p = Pacer::new(144.0);
        assert!(steady(&mut p, 40.0, 20, PacingMode::Passthrough).iter().all(|f| f.kind == FrameKind::Real));
    }
}
