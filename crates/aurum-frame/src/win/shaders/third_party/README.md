# Third-party shaders

- `fsr1/`: AMD FidelityFX Super Resolution 1.0 (EASU + RCAS), from
  GPUOpen-Effects/FidelityFX-FSR, MIT licence (`fsr1/LICENSE.txt`). Unmodified.
- `nis/`: NVIDIA Image Scaling SDK 1.0.3 (`NIS_Scaler.h`), from
  NVIDIAGameWorks/NVIDIAImageScaling, MIT licence (`nis/LICENSE.txt`). Unmodified.
  The constant setup and coefficient tables from its `NIS_Config.h` are ported to
  Rust in `src/upscale.rs` and `src/nis_coef.rs`.
