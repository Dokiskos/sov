//! GPU passes: motion search, the generated frame, FSR 1 / NIS and the final copy.
//!
//! All work is compute shaders on the engine's own D3D11 device, reading the
//! engine's own copies of captured frames.
use std::ffi::CString;

use windows::core::{Result, PCSTR};
use windows::Win32::Graphics::Direct3D::Fxc::{D3DCompile, D3DCOMPILE_OPTIMIZATION_LEVEL3};
use windows::Win32::Graphics::Direct3D::{ID3DBlob, D3D_SHADER_MACRO};
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::*;

use crate::nis_coef::{COEF_SCALE, COEF_USM};
use crate::settings::{FrameSettings, Upscaler};
use crate::upscale::{fsr_easu_con, fsr_rcas_con, nis_config};

/// Matches `Params` in framegen.hlsl.
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Params {
    src_size: [u32; 2],
    dst_size: [u32; 2],
    block_size: u32,
    search_radius: i32,
    phase: f32,
    sharpness: f32,
    has_coarse: u32,
    flow_scale: f32,
    pad: [f32; 2],
}

const LEVELS: usize = 3;
const CB_BYTES: u32 = 128;

fn compile(src: &str, entry: &str, defines: &[(&str, &str)]) -> Result<Vec<u8>> {
    let entry_c = CString::new(entry).unwrap();
    let names: Vec<CString> = defines.iter().map(|(n, _)| CString::new(*n).unwrap()).collect();
    let values: Vec<CString> = defines.iter().map(|(_, v)| CString::new(*v).unwrap()).collect();
    let mut macros: Vec<D3D_SHADER_MACRO> = names
        .iter()
        .zip(&values)
        .map(|(n, v)| D3D_SHADER_MACRO { Name: PCSTR(n.as_ptr() as _), Definition: PCSTR(v.as_ptr() as _) })
        .collect();
    macros.push(D3D_SHADER_MACRO::default());
    let mut code: Option<ID3DBlob> = None;
    let mut errors: Option<ID3DBlob> = None;
    let r = unsafe {
        D3DCompile(
            src.as_ptr() as _,
            src.len(),
            PCSTR(c"sov-frame.hlsl".as_ptr() as _),
            Some(macros.as_ptr()),
            None,
            PCSTR(entry_c.as_ptr() as _),
            PCSTR(c"cs_5_0".as_ptr() as _),
            D3DCOMPILE_OPTIMIZATION_LEVEL3,
            0,
            &mut code,
            Some(&mut errors),
        )
    };
    if let Err(e) = r {
        if let Some(err) = errors {
            let msg = unsafe { std::slice::from_raw_parts(err.GetBufferPointer() as *const u8, err.GetBufferSize()) };
            log::error!("shader {entry}: {}", String::from_utf8_lossy(msg));
        }
        return Err(e);
    }
    let code = code.expect("shader blob");
    Ok(unsafe { std::slice::from_raw_parts(code.GetBufferPointer() as *const u8, code.GetBufferSize()) }.to_vec())
}

fn cs(device: &ID3D11Device, src: &str, entry: &str, defines: &[(&str, &str)]) -> Result<ID3D11ComputeShader> {
    let code = compile(src, entry, defines)?;
    let mut shader = None;
    unsafe { device.CreateComputeShader(&code, None, Some(&mut shader))? };
    Ok(shader.expect("compute shader"))
}

/// A texture with the views the passes need.
struct Tex {
    tex: ID3D11Texture2D,
    srv: ID3D11ShaderResourceView,
    uav: Option<ID3D11UnorderedAccessView>,
    w: u32,
    h: u32,
}

fn make_tex(device: &ID3D11Device, w: u32, h: u32, format: DXGI_FORMAT, uav: bool, init: Option<&[f32]>) -> Result<Tex> {
    let desc = D3D11_TEXTURE2D_DESC {
        Width: w.max(1),
        Height: h.max(1),
        MipLevels: 1,
        ArraySize: 1,
        Format: format,
        SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
        Usage: if init.is_some() { D3D11_USAGE_IMMUTABLE } else { D3D11_USAGE_DEFAULT },
        BindFlags: (D3D11_BIND_SHADER_RESOURCE.0 | if uav { D3D11_BIND_UNORDERED_ACCESS.0 } else { 0 }) as u32,
        CPUAccessFlags: 0,
        MiscFlags: 0,
    };
    let data = init.map(|d| D3D11_SUBRESOURCE_DATA {
        pSysMem: d.as_ptr() as _,
        SysMemPitch: w * 16,
        SysMemSlicePitch: 0,
    });
    let mut tex = None;
    unsafe { device.CreateTexture2D(&desc, data.as_ref().map(|d| d as *const _), Some(&mut tex))? };
    let tex = tex.expect("texture");
    let mut srv = None;
    unsafe { device.CreateShaderResourceView(&tex, None, Some(&mut srv))? };
    let uav = if uav {
        let mut v = None;
        unsafe { device.CreateUnorderedAccessView(&tex, None, Some(&mut v))? };
        v
    } else {
        None
    };
    Ok(Tex { tex, srv: srv.expect("srv"), uav, w, h })
}

fn srv_of(device: &ID3D11Device, tex: &ID3D11Texture2D) -> Result<ID3D11ShaderResourceView> {
    let mut srv = None;
    unsafe { device.CreateShaderResourceView(tex, None, Some(&mut srv))? };
    Ok(srv.expect("srv"))
}

/// Compiled shaders and fixed objects; built once per device.
pub struct Gpu {
    device: ID3D11Device,
    ctx: ID3D11DeviceContext,
    sampler: ID3D11SamplerState,
    cb: ID3D11Buffer,
    luma: ID3D11ComputeShader,
    down: ID3D11ComputeShader,
    flow: ID3D11ComputeShader,
    smooth: ID3D11ComputeShader,
    synth: ID3D11ComputeShader,
    copy: ID3D11ComputeShader,
    easu: ID3D11ComputeShader,
    rcas: ID3D11ComputeShader,
    nis_scale: ID3D11ComputeShader,
    nis_sharpen: ID3D11ComputeShader,
    coef_scale: Tex,
    coef_usm: Tex,
    timer: Timer,
}

/// Sizes and textures for one window size and setting.
pub struct Frames {
    src_w: u32,
    src_h: u32,
    out_w: u32,
    out_h: u32,
    block: u32,
    prev_luma: Vec<Tex>,
    curr_luma: Vec<Tex>,
    flow: Vec<Tex>,
    flow_tmp: Vec<Tex>,
    /// generated or real frame at source size, before the upscaler
    mid: Tex,
    /// between EASU and RCAS
    up: Tex,
    /// what gets presented
    out: Tex,
    has_prev: bool,
    has_flow: bool,
}

impl Frames {
    /// The texture to present after a `render_*` call.
    pub fn out_texture(&self) -> &ID3D11Texture2D {
        &self.out.tex
    }

    pub fn out_size(&self) -> (u32, u32) {
        (self.out_w, self.out_h)
    }

    pub fn src_size(&self) -> (u32, u32) {
        (self.src_w, self.src_h)
    }
}

impl Gpu {
    pub fn new(device: &ID3D11Device) -> Result<Self> {
        let ctx = unsafe { device.GetImmediateContext()? };
        let sd = D3D11_SAMPLER_DESC {
            Filter: D3D11_FILTER_MIN_MAG_MIP_LINEAR,
            AddressU: D3D11_TEXTURE_ADDRESS_CLAMP,
            AddressV: D3D11_TEXTURE_ADDRESS_CLAMP,
            AddressW: D3D11_TEXTURE_ADDRESS_CLAMP,
            MaxLOD: f32::MAX,
            ..Default::default()
        };
        let mut sampler = None;
        unsafe { device.CreateSamplerState(&sd, Some(&mut sampler))? };
        let bd = D3D11_BUFFER_DESC {
            ByteWidth: CB_BYTES,
            Usage: D3D11_USAGE_DYNAMIC,
            BindFlags: D3D11_BIND_CONSTANT_BUFFER.0 as u32,
            CPUAccessFlags: D3D11_CPU_ACCESS_WRITE.0 as u32,
            ..Default::default()
        };
        let mut cb = None;
        unsafe { device.CreateBuffer(&bd, None, Some(&mut cb))? };

        let fg = crate::shader_src::framegen();
        let fsr = crate::shader_src::fsr();
        let nis = crate::shader_src::nis();
        let flat = |t: &[[f32; 8]; 64]| t.iter().flatten().copied().collect::<Vec<f32>>();
        Ok(Gpu {
            luma: cs(device, &fg, "CSLuma", &[])?,
            down: cs(device, &fg, "CSDown", &[])?,
            flow: cs(device, &fg, "CSFlow", &[])?,
            smooth: cs(device, &fg, "CSSmooth", &[])?,
            synth: cs(device, &fg, "CSSynth", &[])?,
            copy: cs(device, &fg, "CSCopy", &[])?,
            easu: cs(device, &fsr, "CSEasu", &[])?,
            rcas: cs(device, &fsr, "CSRcas", &[])?,
            nis_scale: cs(device, &nis, "CSNis", &[("NIS_SCALER", "1"), ("NIS_BLOCK_HEIGHT", "24")])?,
            nis_sharpen: cs(device, &nis, "CSNis", &[("NIS_SCALER", "0"), ("NIS_BLOCK_HEIGHT", "32")])?,
            coef_scale: make_tex(device, 2, 64, DXGI_FORMAT_R32G32B32A32_FLOAT, false, Some(&flat(&COEF_SCALE)))?,
            coef_usm: make_tex(device, 2, 64, DXGI_FORMAT_R32G32B32A32_FLOAT, false, Some(&flat(&COEF_USM)))?,
            timer: Timer::new(device)?,
            device: device.clone(),
            ctx,
            sampler: sampler.expect("sampler"),
            cb: cb.expect("cb"),
        })
    }

    /// Textures for a source (captured) size and output (screen) size.
    pub fn frames(&self, src_w: u32, src_h: u32, out_w: u32, out_h: u32, settings: &FrameSettings) -> Result<Frames> {
        let d = &self.device;
        let mut prev_luma = vec![];
        let mut curr_luma = vec![];
        let mut flow = vec![];
        let mut flow_tmp = vec![];
        let block = settings.preset.motion_block() / 2;
        let (mut w, mut h) = (src_w, src_h);
        for _ in 0..LEVELS {
            w = w.div_ceil(2).max(1);
            h = h.div_ceil(2).max(1);
            prev_luma.push(make_tex(d, w, h, DXGI_FORMAT_R16_FLOAT, true, None)?);
            curr_luma.push(make_tex(d, w, h, DXGI_FORMAT_R16_FLOAT, true, None)?);
            let (bw, bh) = (w.div_ceil(block), h.div_ceil(block));
            flow.push(make_tex(d, bw, bh, DXGI_FORMAT_R16G16_FLOAT, true, None)?);
            flow_tmp.push(make_tex(d, bw, bh, DXGI_FORMAT_R16G16_FLOAT, true, None)?);
        }
        Ok(Frames {
            src_w,
            src_h,
            out_w,
            out_h,
            block,
            prev_luma,
            curr_luma,
            flow,
            flow_tmp,
            mid: make_tex(d, src_w, src_h, DXGI_FORMAT_R8G8B8A8_UNORM, true, None)?,
            up: make_tex(d, out_w, out_h, DXGI_FORMAT_R8G8B8A8_UNORM, true, None)?,
            out: make_tex(d, out_w, out_h, DXGI_FORMAT_R8G8B8A8_UNORM, true, None)?,
            has_prev: false,
            has_flow: false,
        })
    }

    fn write_cb<T: Copy>(&self, v: &T) -> Result<()> {
        assert!(std::mem::size_of::<T>() <= CB_BYTES as usize);
        unsafe {
            let mut m = D3D11_MAPPED_SUBRESOURCE::default();
            self.ctx.Map(&self.cb, 0, D3D11_MAP_WRITE_DISCARD, 0, Some(&mut m))?;
            std::ptr::copy_nonoverlapping(v as *const T as *const u8, m.pData as *mut u8, std::mem::size_of::<T>());
            self.ctx.Unmap(&self.cb, 0);
        }
        Ok(())
    }

    fn dispatch(&self, shader: &ID3D11ComputeShader, srvs: &[Option<ID3D11ShaderResourceView>], uav: &ID3D11UnorderedAccessView, groups: (u32, u32)) {
        unsafe {
            let c = &self.ctx;
            c.CSSetShader(shader, None);
            c.CSSetConstantBuffers(0, Some(&[Some(self.cb.clone())]));
            c.CSSetSamplers(0, Some(&[Some(self.sampler.clone())]));
            c.CSSetShaderResources(0, Some(srvs));
            c.CSSetUnorderedAccessViews(0, 1, Some(&Some(uav.clone())), None);
            c.Dispatch(groups.0.max(1), groups.1.max(1), 1);
            // unbind so the next pass can read what this one wrote
            c.CSSetUnorderedAccessViews(0, 1, Some(&None), None);
            c.CSSetShaderResources(0, Some(&[None, None, None]));
        }
    }

    fn params(&self, src: (u32, u32), dst: (u32, u32)) -> Params {
        Params { src_size: [src.0, src.1], dst_size: [dst.0, dst.1], ..Default::default() }
    }

    /// A new real frame: build its luma pyramid and, when there is a previous
    /// frame and generation will run, the motion between them.
    pub fn take_frame(&self, f: &mut Frames, frame: &ID3D11Texture2D, want_motion: bool) -> Result<()> {
        self.timer.begin(&self.ctx);
        std::mem::swap(&mut f.prev_luma, &mut f.curr_luma);
        let color = srv_of(&self.device, frame)?;
        // level 0: colour -> half-size luma
        let l0 = &f.curr_luma[0];
        self.write_cb(&self.params((f.src_w, f.src_h), (l0.w, l0.h)))?;
        self.dispatch(&self.luma, &[Some(color)], l0.uav.as_ref().unwrap(), (l0.w.div_ceil(8), l0.h.div_ceil(8)));
        for i in 1..LEVELS {
            let (src, dst) = (&f.curr_luma[i - 1], &f.curr_luma[i]);
            self.write_cb(&self.params((src.w, src.h), (dst.w, dst.h)))?;
            self.dispatch(&self.down, &[Some(src.srv.clone())], dst.uav.as_ref().unwrap(), (dst.w.div_ceil(8), dst.h.div_ceil(8)));
        }
        f.has_flow = false;
        if want_motion && f.has_prev {
            for i in (0..LEVELS).rev() {
                let lvl = &f.curr_luma[i];
                let out = &f.flow_tmp[i];
                let p = Params {
                    src_size: [lvl.w, lvl.h],
                    dst_size: [out.w, out.h],
                    block_size: f.block,
                    search_radius: if i == LEVELS - 1 { 6 } else { 2 },
                    has_coarse: (i < LEVELS - 1) as u32,
                    ..Default::default()
                };
                self.write_cb(&p)?;
                let coarse = if i < LEVELS - 1 { Some(f.flow[i + 1].srv.clone()) } else { None };
                self.dispatch(
                    &self.flow,
                    &[Some(f.prev_luma[i].srv.clone()), Some(lvl.srv.clone()), coarse],
                    out.uav.as_ref().unwrap(),
                    (out.w.div_ceil(8), out.h.div_ceil(8)),
                );
                // same level sizes and block: the smoothing pass re-scores vectors on this level's luma
                self.dispatch(
                    &self.smooth,
                    &[Some(f.prev_luma[i].srv.clone()), Some(lvl.srv.clone()), Some(out.srv.clone())],
                    f.flow[i].uav.as_ref().unwrap(),
                    (out.w.div_ceil(8), out.h.div_ceil(8)),
                );
            }
            f.has_flow = true;
        }
        f.has_prev = true;
        self.timer.end(&self.ctx);
        Ok(())
    }

    /// Writes into `f.out` the generated frame between `prev` and `curr`
    /// (`ahead == false`) or half a frame after `curr` (`ahead == true`), then
    /// runs the upscaler. `false` when there was no motion to work from.
    pub fn render_generated(&self, f: &Frames, prev: &ID3D11Texture2D, curr: &ID3D11Texture2D, ahead: bool, s: &FrameSettings) -> Result<bool> {
        if !f.has_flow {
            return Ok(false);
        }
        self.timer.begin(&self.ctx);
        let p = Params {
            src_size: [f.src_w, f.src_h],
            dst_size: [f.src_w, f.src_h],
            phase: if ahead { 1.5 } else { 0.5 },
            // finest vectors are in half-size pixels
            flow_scale: 2.0,
            ..Default::default()
        };
        self.write_cb(&p)?;
        let srvs = [Some(srv_of(&self.device, prev)?), Some(srv_of(&self.device, curr)?), Some(f.flow[0].srv.clone())];
        self.dispatch(&self.synth, &srvs, f.mid.uav.as_ref().unwrap(), (f.src_w.div_ceil(8), f.src_h.div_ceil(8)));
        self.post(f, s)?;
        self.timer.end(&self.ctx);
        Ok(true)
    }

    /// Writes the real frame `curr` into `f.out`, through the upscaler.
    pub fn render_real(&self, f: &Frames, curr: &ID3D11Texture2D, s: &FrameSettings) -> Result<()> {
        self.timer.begin(&self.ctx);
        self.write_cb(&self.params((f.src_w, f.src_h), (f.src_w, f.src_h)))?;
        let srvs = [None, Some(srv_of(&self.device, curr)?)];
        self.dispatch(&self.copy, &srvs, f.mid.uav.as_ref().unwrap(), (f.src_w.div_ceil(8), f.src_h.div_ceil(8)));
        self.post(f, s)?;
        self.timer.end(&self.ctx);
        Ok(())
    }

    /// `mid` (source size) -> `out` (output size) with the chosen upscaler.
    fn post(&self, f: &Frames, s: &FrameSettings) -> Result<()> {
        let groups16 = (f.out_w.div_ceil(16), f.out_h.div_ceil(16));
        let same = (f.src_w, f.src_h) == (f.out_w, f.out_h);
        match s.upscaler {
            Upscaler::Fsr if !same => {
                let mut con = [0u32; 16];
                con.copy_from_slice(&fsr_easu_con(f.src_w, f.src_h, f.out_w, f.out_h));
                self.write_cb(&con)?;
                self.dispatch(&self.easu, &[Some(f.mid.srv.clone())], f.up.uav.as_ref().unwrap(), groups16);
                self.write_cb(&fsr_rcas_con(s.sharpness))?;
                self.dispatch(&self.rcas, &[Some(f.up.srv.clone())], f.out.uav.as_ref().unwrap(), groups16);
            }
            Upscaler::Fsr => {
                self.write_cb(&fsr_rcas_con(s.sharpness))?;
                self.dispatch(&self.rcas, &[Some(f.mid.srv.clone())], f.out.uav.as_ref().unwrap(), groups16);
            }
            Upscaler::Nis => {
                let (shader, block_h) = if same { (&self.nis_sharpen, 32) } else { (&self.nis_scale, 24) };
                let Some(cfg) = nis_config(s.sharpness, f.src_w, f.src_h, f.out_w, f.out_h) else {
                    return self.plain_copy(f);
                };
                self.write_cb(&cfg)?;
                let srvs = [Some(f.mid.srv.clone()), Some(self.coef_scale.srv.clone()), Some(self.coef_usm.srv.clone())];
                self.dispatch(shader, &srvs, f.out.uav.as_ref().unwrap(), (f.out_w.div_ceil(32), f.out_h.div_ceil(block_h)));
            }
            Upscaler::Off => self.plain_copy(f)?,
        }
        Ok(())
    }

    fn plain_copy(&self, f: &Frames) -> Result<()> {
        if (f.src_w, f.src_h) == (f.out_w, f.out_h) {
            unsafe { self.ctx.CopyResource(&f.out.tex, &f.mid.tex) };
            return Ok(());
        }
        self.write_cb(&self.params((f.src_w, f.src_h), (f.out_w, f.out_h)))?;
        self.dispatch(&self.copy, &[None, Some(f.mid.srv.clone())], f.out.uav.as_ref().unwrap(), (f.out_w.div_ceil(8), f.out_h.div_ceil(8)));
        Ok(())
    }

    /// GPU milliseconds of the newest finished measurement (a few frames old).
    pub fn gpu_ms(&self) -> Option<f64> {
        self.timer.read(&self.ctx)
    }

    pub fn device(&self) -> &ID3D11Device {
        &self.device
    }

    pub fn context(&self) -> &ID3D11DeviceContext {
        &self.ctx
    }

    /// Whether the device was removed or reset (driver crash, GPU unplugged).
    pub fn device_lost(&self) -> bool {
        unsafe { self.device.GetDeviceRemovedReason().is_err() }
    }
}

/// GPU timestamps around each processing step, read back a few frames later so
/// the CPU never waits for the GPU.
struct Timer {
    slots: Vec<(ID3D11Query, ID3D11Query, ID3D11Query)>,
    next: std::cell::Cell<usize>,
    open: std::cell::Cell<bool>,
    last: std::cell::Cell<Option<f64>>,
}

impl Timer {
    fn new(device: &ID3D11Device) -> Result<Self> {
        let mut slots = vec![];
        for _ in 0..6 {
            let q = |kind| -> Result<ID3D11Query> {
                let mut q = None;
                unsafe { device.CreateQuery(&D3D11_QUERY_DESC { Query: kind, MiscFlags: 0 }, Some(&mut q))? };
                Ok(q.expect("query"))
            };
            slots.push((q(D3D11_QUERY_TIMESTAMP_DISJOINT)?, q(D3D11_QUERY_TIMESTAMP)?, q(D3D11_QUERY_TIMESTAMP)?));
        }
        Ok(Timer { slots, next: 0.into(), open: false.into(), last: None.into() })
    }

    fn begin(&self, ctx: &ID3D11DeviceContext) {
        if self.open.replace(true) {
            return; // nested: the outer measurement covers it
        }
        let (dj, t0, _) = &self.slots[self.next.get()];
        unsafe {
            ctx.Begin(dj);
            ctx.End(t0);
        }
    }

    fn end(&self, ctx: &ID3D11DeviceContext) {
        if !self.open.replace(false) {
            return;
        }
        let i = self.next.get();
        let (dj, _, t1) = &self.slots[i];
        unsafe {
            ctx.End(t1);
            ctx.End(dj);
        }
        self.next.set((i + 1) % self.slots.len());
        // the oldest slot is the one we'll reuse next: read it if it is ready
        let (dj, t0, t1) = &self.slots[self.next.get()];
        unsafe {
            let mut d = D3D11_QUERY_DATA_TIMESTAMP_DISJOINT::default();
            let mut a = 0u64;
            let mut b = 0u64;
            let flags = D3D11_ASYNC_GETDATA_DONOTFLUSH.0 as u32;
            let ok = ctx.GetData(dj, Some(&mut d as *mut _ as _), std::mem::size_of_val(&d) as u32, flags).is_ok()
                && ctx.GetData(t0, Some(&mut a as *mut _ as _), 8, flags).is_ok()
                && ctx.GetData(t1, Some(&mut b as *mut _ as _), 8, flags).is_ok();
            if ok && !d.Disjoint.as_bool() && d.Frequency > 0 && b >= a {
                self.last.set(Some((b - a) as f64 * 1000.0 / d.Frequency as f64));
            }
        }
    }

    fn read(&self, _ctx: &ID3D11DeviceContext) -> Option<f64> {
        self.last.get()
    }
}

