//! Per-game settings. The engine is off until the user turns it on (Always off is the default).
use serde::{Deserialize, Serialize};

/// When frame generation may run for a game.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum FrameMode {
    /// On when the real FPS falls below the monitor's refresh rate, off when it recovers.
    Auto,
    AlwaysOn,
    /// The default: nothing runs until the user picks Auto or Always on.
    #[default]
    AlwaysOff,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum Upscaler {
    #[default]
    Off,
    /// AMD FidelityFX Super Resolution 1 (spatial: EASU + RCAS)
    Fsr,
    /// NVIDIA Image Scaling
    Nis,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum QualityPreset {
    #[default]
    Quality,
    Balanced,
    Performance,
}

impl QualityPreset {
    /// How much smaller the game renders than the output, per axis (FSR 1 presets).
    pub fn scale(self) -> f32 {
        match self {
            QualityPreset::Quality => 1.5,
            QualityPreset::Balanced => 1.7,
            QualityPreset::Performance => 2.0,
        }
    }

    /// Block size for motion search: bigger blocks are cheaper and less exact.
    pub fn motion_block(self) -> u32 {
        match self {
            QualityPreset::Quality => 8,
            QualityPreset::Balanced => 12,
            QualityPreset::Performance => 16,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct FrameSettings {
    pub mode: FrameMode,
    /// ×2 frame generation; `mode` decides when it actually runs.
    pub frame_gen: bool,
    pub upscaler: Upscaler,
    pub preset: QualityPreset,
    /// 0.0 = no extra sharpening, 1.0 = strongest.
    pub sharpness: f32,
    /// Predict the next frame instead of waiting for it (for PvP): less delay, more artefacts.
    pub low_latency: bool,
}

impl Default for FrameSettings {
    fn default() -> Self {
        FrameSettings {
            mode: FrameMode::AlwaysOff,
            frame_gen: true,
            upscaler: Upscaler::Off,
            preset: QualityPreset::Quality,
            sharpness: 0.25,
            low_latency: false,
        }
    }
}

impl FrameSettings {
    /// Brings values from disk or the UI into range.
    pub fn sanitized(mut self) -> Self {
        self.sharpness = if self.sharpness.is_finite() { self.sharpness.clamp(0.0, 1.0) } else { 0.25 };
        self
    }

    /// Size the game should render at for a given output size when an upscaler is on.
    pub fn render_size(&self, out_w: u32, out_h: u32) -> (u32, u32) {
        if self.upscaler == Upscaler::Off {
            return (out_w, out_h);
        }
        let s = self.preset.scale();
        let w = ((out_w as f32 / s).round() as u32).max(1);
        let h = ((out_h as f32 / s).round() as u32).max(1);
        (w, h)
    }

    /// Whether any processing is needed at all.
    pub fn engine_needed(&self) -> bool {
        (self.frame_gen && self.mode != FrameMode::AlwaysOff) || self.upscaler != Upscaler::Off
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn off_is_the_default() {
        let s = FrameSettings::default();
        assert_eq!(s.mode, FrameMode::AlwaysOff);
        assert!(s.frame_gen, "frame generation is ready once the user picks Auto or Always on");
        assert_eq!(s.upscaler, Upscaler::Off);
        assert!(!s.engine_needed(), "a game the user never set up gets no engine");
    }

    #[test]
    fn missing_fields_fall_back_to_defaults() {
        let s: FrameSettings = serde_json::from_str(r#"{"mode":"always_on"}"#).unwrap();
        assert_eq!(s.mode, FrameMode::AlwaysOn);
        assert!(s.frame_gen);
        assert_eq!(s.sharpness, 0.25);
    }

    #[test]
    fn sharpness_is_clamped() {
        let with = |sharpness| FrameSettings { sharpness, ..Default::default() }.sanitized().sharpness;
        assert_eq!(with(3.0), 1.0);
        assert_eq!(with(-1.0), 0.0);
        assert_eq!(with(f32::NAN), 0.25);
    }

    #[test]
    fn render_size_follows_preset() {
        let mut s = FrameSettings::default();
        assert_eq!(s.render_size(2560, 1440), (2560, 1440));
        s.upscaler = Upscaler::Fsr;
        assert_eq!(s.render_size(2560, 1440), (1707, 960));
        s.preset = QualityPreset::Performance;
        assert_eq!(s.render_size(3840, 2160), (1920, 1080));
    }

    #[test]
    fn engine_not_needed_when_everything_is_off() {
        let s = FrameSettings { mode: FrameMode::AlwaysOff, ..Default::default() };
        assert!(!s.engine_needed());
        let s = FrameSettings { mode: FrameMode::AlwaysOff, upscaler: Upscaler::Nis, ..Default::default() };
        assert!(s.engine_needed());
    }
}
