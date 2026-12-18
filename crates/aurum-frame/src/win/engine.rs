//! The worker thread: capture -> GPU -> overlay, with measurement and every
//! safety switch from the plain-logic modules.
//!
//! Per real frame from the game:
//! 1. its time goes into the real-FPS meter (generated frames never do);
//! 2. the client area is cropped out of the captured window image;
//! 3. auto mode, the hotkey, focus and the GPU guard decide what to show
//!    ([`crate::plan::plan`]);
//! 4. the GPU builds the luma pyramid and motion, the pacer says when the
//!    generated and real frames go out, and each is presented at its time;
//! 5. DXGI frame statistics give the time each real frame actually reached the
//!    screen, which is the latency shown in the UI.
use std::collections::VecDeque;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use windows::core::Result;
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Graphics::Direct3D11::{
    ID3D11Texture2D, D3D11_BIND_SHADER_RESOURCE, D3D11_BOX, D3D11_TEXTURE2D_DESC, D3D11_USAGE_DEFAULT,
};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::UI::Magnification::{MagInitialize, MagShowSystemCursor, MagUninitialize};
use windows::Win32::UI::WindowsAndMessaging::ClipCursor;

use super::capture::{CapturedFrame, WindowCapture};
use super::display::{
    client_rect_on_screen, compositor_timing, is_foreground, is_minimized, monitor_of, now, qpc_to_secs, refresh_rate_for_window,
    visible_frame, window_exists,
};
use super::gpu::{Frames, Gpu};
use super::overlay::Overlay;
use crate::auto::{AutoConfig, AutoController, Decision};
use crate::engine::Shared;
use crate::fps::FpsMeter;
use crate::guard::{GpuGuard, GuardConfig, GuardState, TripReason};
use crate::latency::LatencyMeter;
use crate::pacing::{FrameKind, Pacer, PacingMode};
use crate::plan::{client_crop, output_size, plan, EngineState, EngineStats, PlanInput, StopReason};
use crate::session::{Action, Event, Session, SessionState};
use crate::settings::FrameSettings;

/// Fallback when Windows reports no refresh rate.
const DEFAULT_HZ: f64 = 60.0;
/// Seconds after generation starts before the game's FPS is compared with before.
const FPS_CHECK_AFTER: f64 = 3.0;
/// Black frames for this long mean capture can't see the game (exclusive fullscreen).
const BLACK_FOR: f64 = 10.0;

pub(crate) fn run(hwnd: isize, sh: Arc<Shared>) {
    let hwnd = HWND(hwnd as *mut _);
    if !WindowCapture::is_supported() {
        sh.fail(StopReason::Unsupported);
        return;
    }
    let mut r = match Runner::new(hwnd, sh.clone()) {
        Ok(r) => r,
        Err(_) => {
            sh.fail(StopReason::CaptureFailed);
            return;
        }
    };
    let end = r.run();
    // dropping the runner closes the overlay, restores the cursor and frees the GPU
    let last = r.stats_now(now());
    drop(r);
    let mut s = EngineStats { refresh_hz: last.refresh_hz, ..Default::default() };
    match end {
        None => s.state = EngineState::Idle,
        Some(reason) => {
            s.state = EngineState::Failed;
            s.reason = Some(reason);
        }
    }
    sh.publish(s);
}

/// Two textures at client size, used in turn, so the previous real frame stays
/// intact while the new one is written.
struct CropRing {
    tex: [ID3D11Texture2D; 2],
    size: (u32, u32),
    next: usize,
}

struct Runner {
    hwnd: HWND,
    sh: Arc<Shared>,
    capture: WindowCapture,
    gpu: Gpu,
    frames: Option<Frames>,
    ring: Option<CropRing>,
    overlay: Option<Overlay>,
    session: Session,
    auto: AutoController,
    guard: GpuGuard,
    pacer: Pacer,
    real: FpsMeter,
    shown: FpsMeter,
    latency: LatencyMeter,
    /// present numbers of real frames and the time the game drew them
    pending: VecDeque<(u32, f64)>,
    prev: Option<ID3D11Texture2D>,
    settings: FrameSettings,
    settings_gen: u64,
    refresh: f64,
    monitor: (isize, RECT),
    client: RECT,
    frame_rect: Option<RECT>,
    focused: bool,
    generating: bool,
    output: bool,
    gen_check: Option<(f64, f64)>,
    black_since: Option<f64>,
    black_flag: bool,
    /// a frame with picture was seen since the last resume: no more black checks
    black_ruled_out: bool,
    last_black_check: f64,
    last_window_check: f64,
    last_publish: f64,
    last_timing: f64,
    cursor_taken: bool,
    mag: bool,
}

fn rect_size(r: &RECT) -> (u32, u32) {
    ((r.right - r.left).max(0) as u32, (r.bottom - r.top).max(0) as u32)
}

impl Runner {
    fn new(hwnd: HWND, sh: Arc<Shared>) -> Result<Self> {
        let capture = WindowCapture::start(hwnd, 3)?;
        let gpu = Gpu::new(capture.device())?;
        let refresh = refresh_rate_for_window(hwnd).unwrap_or(DEFAULT_HZ);
        let client = client_rect_on_screen(hwnd).unwrap_or_default();
        let monitor = monitor_of(hwnd).unwrap_or((0, client));
        let settings = *sh.settings.lock().unwrap();
        let mut session = Session::default();
        let (w, h) = rect_size(&client);
        session.handle(Event::GameStarted { width: w.max(1), height: h.max(1), refresh_hz: refresh });
        let t = now();
        Ok(Runner {
            hwnd,
            capture,
            gpu,
            frames: None,
            ring: None,
            overlay: None,
            session,
            auto: AutoController::new(AutoConfig::default()),
            guard: GpuGuard::new(GuardConfig::default()),
            pacer: Pacer::new(refresh),
            real: FpsMeter::new(1.0),
            shown: FpsMeter::new(1.0),
            latency: LatencyMeter::new(240),
            pending: VecDeque::new(),
            prev: None,
            settings,
            settings_gen: sh.settings_gen.load(Ordering::Relaxed),
            refresh,
            monitor,
            client,
            frame_rect: visible_frame(hwnd),
            focused: is_foreground(hwnd) && !is_minimized(hwnd),
            generating: false,
            output: false,
            gen_check: None,
            black_since: None,
            black_flag: false,
            black_ruled_out: false,
            last_black_check: t,
            last_window_check: 0.0,
            last_publish: 0.0,
            last_timing: 0.0,
            cursor_taken: false,
            mag: false,
            sh,
        })
    }

    /// Main loop. Returns why it ended: `None` for a normal end (game closed, stop asked).
    fn run(&mut self) -> Option<StopReason> {
        loop {
            if self.sh.stop.load(Ordering::Relaxed) {
                return None;
            }
            Overlay::pump();
            let t = now();
            if t - self.last_window_check >= 0.1 {
                self.last_window_check = t;
                if let Some(end) = self.check_window() {
                    return end;
                }
            }
            if t - self.last_timing >= 1.0 {
                self.last_timing = t;
                // a display mode change can change the refresh rate on the same monitor
                if let Some(hz) = refresh_rate_for_window(self.hwnd) {
                    if (hz - self.refresh).abs() >= 0.5 {
                        let acts = self.session.handle(Event::MonitorChanged { refresh_hz: hz });
                        if let Some(end) = self.apply(acts) {
                            return end;
                        }
                    }
                }
                if let Some((period, vblank)) = compositor_timing() {
                    // only trust the compositor's grid when it matches this monitor
                    if (1.0 / period - self.refresh).abs() < 1.5 {
                        self.pacer.set_refresh(self.refresh, vblank);
                    }
                }
            }
            self.sync_settings();

            let Some(mut frame) = self.capture.next_timeout(Duration::from_millis(20)) else {
                self.publish_maybe(now());
                continue;
            };
            self.real.record(frame.time);
            // when the engine is behind, count every frame but process only the newest
            while let Some(newer) = self.capture.try_next() {
                self.real.record(newer.time);
                frame = newer;
            }
            if self.gpu.device_lost() {
                self.guard.device_lost();
                self.session.handle(Event::DeviceLost);
                return Some(StopReason::DeviceLost);
            }
            if let Err(e) = self.process(&frame) {
                log::warn!("sov-frame: frame failed: {e}");
                if self.gpu.device_lost() {
                    return Some(StopReason::DeviceLost);
                }
                // drop GPU state and start over on the next frame
                self.frames = None;
                self.ring = None;
                self.prev = None;
            }
            self.publish_maybe(now());
        }
    }

    fn sync_settings(&mut self) {
        let g = self.sh.settings_gen.load(Ordering::Relaxed);
        if g == self.settings_gen {
            return;
        }
        self.settings_gen = g;
        let new = *self.sh.settings.lock().unwrap();
        let rebuild = new.upscaler != self.settings.upscaler || new.preset != self.settings.preset;
        if new.mode != self.settings.mode {
            self.auto.reset();
        }
        self.settings = new;
        if rebuild {
            self.frames = None;
            self.prev = None;
        }
    }

    /// Window checks every 100 ms. `Some` ends the loop.
    fn check_window(&mut self) -> Option<Option<StopReason>> {
        if !window_exists(self.hwnd) {
            self.session.handle(Event::GameExited);
            return Some(None);
        }
        let focused = is_foreground(self.hwnd) && !is_minimized(self.hwnd);
        if focused != self.focused {
            self.focused = focused;
            let acts = self.session.handle(if focused { Event::GotFocus } else { Event::LostFocus });
            if let Some(end) = self.apply(acts) {
                return Some(end);
            }
        }
        if let Some(c) = client_rect_on_screen(self.hwnd) {
            if c != self.client {
                let resized = rect_size(&c) != rect_size(&self.client);
                self.client = c;
                self.frame_rect = visible_frame(self.hwnd);
                if resized {
                    let (w, h) = rect_size(&c);
                    let acts = self.session.handle(Event::Resized { width: w, height: h });
                    if let Some(end) = self.apply(acts) {
                        return Some(end);
                    }
                } else {
                    // moved only: the overlay follows
                    let _ = self.place_overlay();
                }
            }
        }
        if let Some(m) = monitor_of(self.hwnd) {
            if m.0 != self.monitor.0 || m.1 != self.monitor.1 {
                self.monitor = m;
                self.frames = None;
                let hz = refresh_rate_for_window(self.hwnd).unwrap_or(DEFAULT_HZ);
                let acts = self.session.handle(Event::MonitorChanged { refresh_hz: hz });
                if let Some(end) = self.apply(acts) {
                    return Some(end);
                }
            }
        }
        // Windows drops a cursor clip on focus changes; keep it while scaling
        if self.cursor_taken {
            self.clip_cursor(true);
        }
        None
    }

    fn apply(&mut self, acts: Vec<Action>) -> Option<Option<StopReason>> {
        for a in acts {
            match a {
                Action::PauseOutput => self.stop_output(),
                Action::ResumeOutput => {
                    // measure afresh: FPS from before Alt+Tab says nothing now
                    self.real.clear();
                    self.auto.reset();
                    self.pacer.reset();
                    self.prev = None;
                    self.gen_check = None;
                    self.black_since = None;
                    self.black_flag = false;
                    self.black_ruled_out = false;
                }
                Action::RebuildTextures { .. } => {
                    self.frames = None;
                    self.ring = None;
                    self.prev = None;
                }
                Action::UseRefresh { hz } => {
                    self.refresh = hz;
                    self.pacer.set_refresh(hz, 0.0);
                    self.last_timing = 0.0;
                }
                Action::StartCapture { .. } => {}
                Action::ReleaseAll => return Some(None),
            }
        }
        None
    }

    fn stop_output(&mut self) {
        if let Some(o) = self.overlay.as_mut() {
            o.show(false);
        }
        self.release_cursor();
        self.output = false;
        self.generating = false;
        self.pacer.reset();
        self.prev = None;
        self.pending.clear();
    }

    /// Size of the game's client area inside the captured image, and where it is.
    fn crop_for(&self, frame: &CapturedFrame) -> (u32, u32, u32, u32) {
        let fr = self.frame_rect.unwrap_or(self.client);
        client_crop((fr.left, fr.top), (frame.width, frame.height), (self.client.left, self.client.top), rect_size(&self.client))
    }

    fn crop(&mut self, frame: &CapturedFrame) -> Result<ID3D11Texture2D> {
        let (x, y, w, h) = self.crop_for(frame);
        if self.ring.as_ref().is_none_or(|r| r.size != (w, h)) {
            let make = || -> Result<ID3D11Texture2D> {
                let desc = D3D11_TEXTURE2D_DESC {
                    Width: w,
                    Height: h,
                    MipLevels: 1,
                    ArraySize: 1,
                    Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
                    Usage: D3D11_USAGE_DEFAULT,
                    BindFlags: D3D11_BIND_SHADER_RESOURCE.0 as u32,
                    CPUAccessFlags: 0,
                    MiscFlags: 0,
                };
                let mut t = None;
                unsafe { self.gpu.device().CreateTexture2D(&desc, None, Some(&mut t))? };
                Ok(t.expect("texture"))
            };
            self.ring = Some(CropRing { tex: [make()?, make()?], size: (w, h), next: 0 });
            self.frames = None;
            self.prev = None;
        }
        let ring = self.ring.as_mut().unwrap();
        let dst = ring.tex[ring.next].clone();
        ring.next ^= 1;
        let bx = D3D11_BOX { left: x, top: y, front: 0, right: x + w, bottom: y + h, back: 1 };
        unsafe { self.gpu.context().CopySubresourceRegion(&dst, 0, 0, 0, 0, &frame.texture, 0, Some(&bx)) };
        Ok(dst)
    }

    /// Output size and where the overlay goes.
    fn target(&self, src: (u32, u32)) -> ((u32, u32), RECT) {
        let mon = self.monitor.1;
        let out = output_size(src, rect_size(&mon), self.settings.upscaler);
        if out == src {
            return (out, self.client);
        }
        // centred on the game's monitor
        let (mw, mh) = rect_size(&mon);
        let left = mon.left + (mw as i32 - out.0 as i32) / 2;
        let top = mon.top + (mh as i32 - out.1 as i32) / 2;
        (out, RECT { left, top, right: left + out.0 as i32, bottom: top + out.1 as i32 })
    }

    fn place_overlay(&mut self) -> Result<()> {
        let Some(src) = self.ring.as_ref().map(|r| r.size) else { return Ok(()) };
        let (out, rect) = self.target(src);
        if let Some(o) = self.overlay.as_mut() {
            o.place(rect, out)?;
        }
        Ok(())
    }

    fn process(&mut self, frame: &CapturedFrame) -> Result<()> {
        if !self.session.output_on() {
            return Ok(());
        }
        let t = now();
        self.check_black(frame, t)?;

        let real = self.real.stats(t);
        let decision = self.auto.update(t, self.settings.mode, real.map(|s| s.fps), self.refresh);
        let guard_ok = self.guard.allowed(t);
        let p = plan(PlanInput {
            settings: self.settings,
            auto_on: decision == Decision::On,
            enabled: self.sh.enabled.load(Ordering::Relaxed),
            guard_ok,
            focused: self.focused && !self.black_flag,
        });

        // the guard's second test: did the game itself slow down once we started?
        if p.generate && !self.generating {
            self.gen_check = real.map(|s| (t + FPS_CHECK_AFTER, s.fps));
        }
        if let Some((at, before)) = self.gen_check {
            if p.generate && t >= at {
                if let Some(now_fps) = real.map(|s| s.fps) {
                    self.guard.check_game_fps(t, before, now_fps);
                }
                self.gen_check = None;
            }
        }

        if !p.output {
            if self.output {
                self.stop_output();
            }
            return Ok(());
        }
        let curr = self.crop(frame)?;
        let src = self.ring.as_ref().unwrap().size;
        let (out, rect) = self.target(src);
        if self.frames.as_ref().is_none_or(|f| f.src_size() != src || f.out_size() != out) {
            self.frames = Some(self.gpu.frames(src.0, src.1, out.0, out.1, &self.settings)?);
            self.prev = None;
        }
        if self.overlay.is_none() {
            self.overlay = Some(Overlay::new(self.gpu.device(), rect, out)?);
        }
        let ov = self.overlay.as_mut().unwrap();
        ov.place(rect, out)?;
        ov.show(true);
        self.output = true;
        let scaling = out != src;
        if scaling {
            self.take_cursor();
        } else {
            self.release_cursor();
        }

        let gen = p.generate && self.prev.is_some();
        self.generating = p.generate;
        let frames = self.frames.as_mut().unwrap();
        self.gpu.take_frame(frames, &curr, gen)?;
        let gpu_s = self.gpu.gpu_ms().unwrap_or(2.0) / 1000.0;
        // ready = now plus one render on the GPU
        let processing = (now() - frame.time).max(0.0) + gpu_s;
        let mode = if gen { p.pacing } else { PacingMode::Passthrough };
        let schedule = self.pacer.schedule(frame.time, processing, mode);
        let lead = 0.6 / self.refresh.max(1.0);
        // every real frame needs up to three GPU steps (motion, generated, real)
        // before the next one arrives; each must fit in a third of that time
        let interval = self.pacer.real_interval().unwrap_or(1.0 / self.refresh.max(1.0));
        let budget_ms = interval * 1000.0 / 3.0;

        for pf in schedule {
            self.wait_until(pf.present_at - lead);
            let frames = self.frames.as_ref().unwrap();
            let drawn = match pf.kind {
                FrameKind::Real => {
                    self.gpu.render_real(frames, &curr, &self.settings)?;
                    true
                }
                FrameKind::Between | FrameKind::Ahead => match self.prev.as_ref() {
                    Some(prev) => self.gpu.render_generated(frames, prev, &curr, pf.kind == FrameKind::Ahead, &self.settings)?,
                    None => false,
                },
            };
            if !drawn {
                continue;
            }
            let id = self.overlay.as_ref().unwrap().present(self.gpu.context(), frames.out_texture())?;
            self.shown.record(now());
            if pf.kind == FrameKind::Real {
                self.pending.push_back((id, frame.time));
                if self.pending.len() > 16 {
                    self.pending.pop_front();
                }
            }
            if let Some(ms) = self.gpu.gpu_ms() {
                self.guard.record(now(), ms, budget_ms);
            }
        }
        self.poll_shown();
        self.prev = Some(curr);
        Ok(())
    }

    /// Samples a few pixels every 2 s until a frame with picture shows up; black
    /// for [`BLACK_FOR`] seconds means capture can't see the game, so the overlay
    /// stays off and the UI says why. Reading pixels back makes the CPU wait for
    /// the GPU, so it stops once the game is known to be visible.
    fn check_black(&mut self, frame: &CapturedFrame, t: f64) -> Result<()> {
        if self.black_ruled_out || t - self.last_black_check < 2.0 {
            return Ok(());
        }
        self.last_black_check = t;
        if self.capture.frame_looks_black(frame)? {
            let since = *self.black_since.get_or_insert(t);
            if t - since >= BLACK_FOR && !self.black_flag {
                self.black_flag = true;
                self.stop_output();
            }
        } else {
            self.black_since = None;
            self.black_flag = false;
            self.black_ruled_out = true;
        }
        Ok(())
    }

    /// Sleeps until `t` on the QPC clock, watching for frames reaching the screen meanwhile.
    fn wait_until(&mut self, t: f64) {
        loop {
            let n = now();
            if n >= t {
                return;
            }
            self.poll_shown();
            let left = t - n;
            if left > 0.002 {
                std::thread::sleep(Duration::from_secs_f64((left - 0.0015).min(0.001)));
            } else {
                std::thread::yield_now();
            }
        }
    }

    /// When Windows says a real frame reached the screen, that is one latency sample.
    fn poll_shown(&mut self) {
        let Some((count, qpc)) = self.overlay.as_ref().and_then(|o| o.last_shown()) else { return };
        while let Some(&(id, drawn_at)) = self.pending.front() {
            if id > count {
                break;
            }
            self.pending.pop_front();
            if id == count {
                self.latency.record(drawn_at, qpc_to_secs(qpc));
            }
        }
    }

    fn take_cursor(&mut self) {
        if self.cursor_taken {
            return;
        }
        self.cursor_taken = true;
        unsafe {
            if !self.mag {
                self.mag = MagInitialize().as_bool();
            }
            if self.mag {
                let _ = MagShowSystemCursor(false);
            }
        }
        // the pointer is drawn into the scaled image instead
        self.capture.set_cursor(true);
        self.clip_cursor(true);
    }

    fn release_cursor(&mut self) {
        if !self.cursor_taken {
            return;
        }
        self.cursor_taken = false;
        unsafe {
            if self.mag {
                let _ = MagShowSystemCursor(true);
            }
        }
        self.capture.set_cursor(false);
        self.clip_cursor(false);
    }

    /// While scaling, the real pointer stays over the game's own window, so clicks
    /// land in the right place; what the user sees is the scaled copy.
    fn clip_cursor(&self, on: bool) {
        unsafe {
            if on && self.focused {
                let _ = ClipCursor(Some(&self.client));
            } else {
                let _ = ClipCursor(None);
            }
        }
    }

    fn stats_now(&self, t: f64) -> EngineStats {
        let real = self.real.stats(t);
        let shown = self.shown.stats(t).filter(|_| self.output);
        let state = match self.session.state() {
            SessionState::Running { focused: true, .. } => EngineState::Running,
            SessionState::Running { .. } => EngineState::Paused,
            SessionState::Failed => EngineState::Failed,
            SessionState::Idle => EngineState::Idle,
        };
        let reason = if self.black_flag {
            Some(StopReason::BlackFrames)
        } else {
            match (self.guard.state(), self.guard.last_reason()) {
                (GuardState::Ok, _) | (_, None) => None,
                (_, Some(TripReason::OverBudget)) => Some(StopReason::GpuOverBudget),
                (_, Some(TripReason::GameFpsDropped)) => Some(StopReason::GameFpsDropped),
                (_, Some(TripReason::DeviceLost)) => Some(StopReason::DeviceLost),
            }
        };
        let mode = if self.settings.low_latency { PacingMode::Predict } else { PacingMode::Interpolate };
        EngineStats {
            state,
            reason,
            refresh_hz: Some(self.refresh),
            real_fps: real.map(|s| s.fps),
            real_low1: real.map(|s| s.low_1_fps),
            presented_fps: shown.map(|s| s.fps),
            generating: self.generating && self.output,
            output: self.output,
            enabled: self.sh.enabled.load(Ordering::Relaxed),
            guard: match self.guard.state() {
                GuardState::Ok => "ok",
                GuardState::CoolingDown { .. } => "cooling",
                GuardState::GaveUp => "gave_up",
            },
            gpu_ms: self.gpu.gpu_ms(),
            latency: self.latency.stats().filter(|_| self.output).map(Into::into),
            modelled_delay_ms: if self.generating {
                self.pacer.modelled_added_delay(self.gpu.gpu_ms().unwrap_or(0.0) / 1000.0, mode).map(|s| s * 1000.0)
            } else {
                None
            },
            src_size: self.ring.as_ref().map(|r| r.size),
            out_size: self.frames.as_ref().map(|f| f.out_size()),
        }
    }

    fn publish_maybe(&mut self, t: f64) {
        if t - self.last_publish < 0.25 {
            return;
        }
        self.last_publish = t;
        if !self.output {
            self.latency.clear();
        }
        self.sh.publish(self.stats_now(t));
    }
}

impl Drop for Runner {
    fn drop(&mut self) {
        self.release_cursor();
        unsafe {
            if self.mag {
                let _ = MagUninitialize();
            }
        }
        // overlay, textures and the capture session go with their owners
        self.overlay = None;
        self.frames = None;
        self.ring = None;
        self.prev = None;
        self.capture.close();
    }
}
