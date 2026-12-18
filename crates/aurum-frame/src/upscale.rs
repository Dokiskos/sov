//! Constants for the two upscalers, worked out on the CPU each time sizes or
//! sharpness change. Ported from AMD FSR 1 (`FsrEasuCon`, `FsrRcasCon`) and
//! NVIDIA Image Scaling 1.0.3 (`NVScalerUpdateConfig`), both MIT licensed; the
//! shaders themselves are under `src/win/shaders/third_party`.

/// Our 0..1 sharpness to FSR's RCAS "stops" (0 = strongest, each stop halves it).
pub fn rcas_stops(sharpness: f32) -> f32 {
    (1.0 - sharpness.clamp(0.0, 1.0)) * 2.0
}

/// `FsrRcasCon` for the 32-bit path (the packed 16-bit field is not used there).
pub fn fsr_rcas_con(sharpness: f32) -> [u32; 4] {
    let linear = (-rcas_stops(sharpness)).exp2();
    [linear.to_bits(), 0, 0, 0]
}

/// `FsrEasuCon`: four uint4 constants for an `in_w × in_h` image upscaled to `out_w × out_h`.
pub fn fsr_easu_con(in_w: u32, in_h: u32, out_w: u32, out_h: u32) -> [u32; 16] {
    let (iw, ih, ow, oh) = (in_w as f32, in_h as f32, out_w as f32, out_h as f32);
    let b = f32::to_bits;
    [
        b(iw / ow),
        b(ih / oh),
        b(0.5 * iw / ow - 0.5),
        b(0.5 * ih / oh - 0.5),
        b(1.0 / iw),
        b(1.0 / ih),
        b(1.0 / iw),
        b(-1.0 / ih),
        b(-1.0 / iw),
        b(2.0 / ih),
        b(1.0 / iw),
        b(2.0 / ih),
        b(0.0),
        b(4.0 / ih),
        0,
        0,
    ]
}

/// Constant buffer of NIS's scaler, field for field as in its HLSL `cb`.
#[repr(C)]
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct NisConfig {
    pub k_detect_ratio: f32,
    pub k_detect_thres: f32,
    pub k_min_contrast_ratio: f32,
    pub k_ratio_norm: f32,
    pub k_contrast_boost: f32,
    pub k_eps: f32,
    pub k_sharp_start_y: f32,
    pub k_sharp_scale_y: f32,
    pub k_sharp_strength_min: f32,
    pub k_sharp_strength_scale: f32,
    pub k_sharp_limit_min: f32,
    pub k_sharp_limit_scale: f32,
    pub k_scale_x: f32,
    pub k_scale_y: f32,
    pub k_dst_norm_x: f32,
    pub k_dst_norm_y: f32,
    pub k_src_norm_x: f32,
    pub k_src_norm_y: f32,
    pub k_input_viewport_origin_x: u32,
    pub k_input_viewport_origin_y: u32,
    pub k_input_viewport_width: u32,
    pub k_input_viewport_height: u32,
    pub k_output_viewport_origin_x: u32,
    pub k_output_viewport_origin_y: u32,
    pub k_output_viewport_width: u32,
    pub k_output_viewport_height: u32,
    pub reserved0: f32,
    pub reserved1: f32,
}

/// `NVScalerUpdateConfig` for SDR input. `None` when NIS can't do the size
/// change: it scales up by at most 2× and never down. Passing the same size in
/// and out gives NIS's sharpen-only settings.
pub fn nis_config(sharpness: f32, in_w: u32, in_h: u32, out_w: u32, out_h: u32) -> Option<NisConfig> {
    if in_w == 0 || in_h == 0 || out_w == 0 || out_h == 0 {
        return None;
    }
    let sharpness = sharpness.clamp(0.0, 1.0);
    let slider = sharpness - 0.5;
    let max_scale = if slider >= 0.0 { 1.25 } else { 1.75 };
    let min_scale = if slider >= 0.0 { 1.25 } else { 1.0 };
    let limit_scale = if slider >= 0.0 { 1.25 } else { 1.0 };

    let k_min_contrast_ratio = 2.0;
    let k_max_contrast_ratio = 10.0;
    let k_sharp_start_y = 0.45;
    let k_sharp_end_y = 0.9;
    let k_sharp_strength_min = (0.4 + slider * min_scale * 1.2f32).max(0.0);
    let k_sharp_strength_max = 1.6 + slider * max_scale * 1.8;
    let k_sharp_limit_min = (0.14 + slider * limit_scale * 0.32f32).max(0.1);
    let k_sharp_limit_max = 0.5 + slider * limit_scale * 0.6;

    let c = NisConfig {
        k_detect_ratio: 2.0 * 1127.0 / 1024.0,
        k_detect_thres: 64.0 / 1024.0,
        k_min_contrast_ratio,
        k_ratio_norm: 1.0 / (k_max_contrast_ratio - k_min_contrast_ratio),
        k_contrast_boost: 1.0,
        k_eps: 1.0 / 255.0,
        k_sharp_start_y,
        k_sharp_scale_y: 1.0 / (k_sharp_end_y - k_sharp_start_y),
        k_sharp_strength_min,
        k_sharp_strength_scale: k_sharp_strength_max - k_sharp_strength_min,
        k_sharp_limit_min,
        k_sharp_limit_scale: k_sharp_limit_max - k_sharp_limit_min,
        k_scale_x: in_w as f32 / out_w as f32,
        k_scale_y: in_h as f32 / out_h as f32,
        k_dst_norm_x: 1.0 / out_w as f32,
        k_dst_norm_y: 1.0 / out_h as f32,
        k_src_norm_x: 1.0 / in_w as f32,
        k_src_norm_y: 1.0 / in_h as f32,
        k_input_viewport_origin_x: 0,
        k_input_viewport_origin_y: 0,
        k_input_viewport_width: in_w,
        k_input_viewport_height: in_h,
        k_output_viewport_origin_x: 0,
        k_output_viewport_origin_y: 0,
        k_output_viewport_width: out_w,
        k_output_viewport_height: out_h,
        reserved0: 0.0,
        reserved1: 0.0,
    };
    if !(0.5..=1.0).contains(&c.k_scale_x) || !(0.5..=1.0).contains(&c.k_scale_y) {
        return None;
    }
    Some(c)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rcas_maps_slider_to_stops() {
        assert_eq!(rcas_stops(1.0), 0.0);
        assert_eq!(rcas_stops(0.0), 2.0);
        assert_eq!(f32::from_bits(fsr_rcas_con(1.0)[0]), 1.0);
        assert_eq!(f32::from_bits(fsr_rcas_con(0.0)[0]), 0.25);
    }

    #[test]
    fn easu_constants_for_1080p_to_1440p() {
        let c = fsr_easu_con(1920, 1080, 2560, 1440);
        let f = |i: usize| f32::from_bits(c[i]);
        assert!((f(0) - 0.75).abs() < 1e-6);
        assert!((f(2) - (0.375 - 0.5)).abs() < 1e-6);
        assert!((f(4) - 1.0 / 1920.0).abs() < 1e-9);
        assert!((f(7) + 1.0 / 1080.0).abs() < 1e-9);
        assert!((f(13) - 4.0 / 1080.0).abs() < 1e-9);
        assert_eq!(c[14], 0);
    }

    #[test]
    fn nis_cbuffer_matches_hlsl_size() {
        // 28 four-byte fields; must be a multiple of 16 for a constant buffer
        assert_eq!(std::mem::size_of::<NisConfig>(), 112);
    }

    #[test]
    fn nis_limits() {
        assert!(nis_config(0.5, 1920, 1080, 3840, 2160).is_some());
        assert!(nis_config(0.5, 1280, 720, 3840, 2160).is_none(), "3× is too far");
        assert!(nis_config(0.5, 2560, 1440, 1920, 1080).is_none(), "downscale");
        let sharpen_only = nis_config(0.5, 1920, 1080, 1920, 1080).unwrap();
        assert_eq!(sharpen_only.k_scale_x, 1.0);
    }

    #[test]
    fn nis_sharpness_matches_sdk_at_midpoint() {
        let c = nis_config(0.5, 1920, 1080, 2560, 1440).unwrap();
        assert!((c.k_sharp_strength_min - 0.4).abs() < 1e-6);
        assert!((c.k_sharp_strength_scale - 1.2).abs() < 1e-6);
        assert!((c.k_sharp_limit_min - 0.14).abs() < 1e-6);
        assert!((c.k_ratio_norm - 0.125).abs() < 1e-6);
    }

    #[test]
    fn nis_coefficients_are_normalised() {
        for row in crate::nis_coef::COEF_SCALE.iter() {
            let s: f32 = row.iter().sum();
            assert!((s - 1.0).abs() < 0.01, "{row:?}");
        }
    }
}
