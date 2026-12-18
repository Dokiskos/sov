//! Windows Graphics Capture of one game window.
//!
//! WGC works on the window's composed image, so it covers DirectX 11 and 12 games
//! (and Vulkan/OpenGL ones) in windowed and borderless mode without touching the
//! game. Exclusive fullscreen can bypass the compositor; such games may deliver
//! no frames or black frames, which [`WindowCapture::frame_looks_black`] detects.
use std::sync::mpsc::{sync_channel, Receiver, SyncSender, TrySendError};
use std::sync::{Arc, Mutex};

use windows::core::{Interface, Result};
use windows::Foundation::TypedEventHandler;
use windows::Graphics::Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Graphics::SizeInt32;
use windows::Win32::Foundation::{HMODULE, HWND};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Multithread, ID3D11Texture2D, D3D11_CPU_ACCESS_READ,
    D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC,
    D3D11_USAGE_STAGING,
};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::System::WinRT::Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;
use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

/// One new frame the game drew. Only real frames come through here.
#[derive(Debug, Clone)]
pub struct CapturedFrame {
    /// Seconds on the system's QPC clock when the frame was composed.
    pub time: f64,
    pub width: u32,
    pub height: u32,
    /// GPU copy of the frame, owned by the engine.
    pub texture: ID3D11Texture2D,
}

// SAFETY: D3D11 textures are free-threaded objects; the device is multithread-protected.
unsafe impl Send for CapturedFrame {}

pub struct WindowCapture {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    frames: Receiver<CapturedFrame>,
    closed: bool,
}

fn create_device() -> Result<(ID3D11Device, ID3D11DeviceContext)> {
    let mut device = None;
    let mut context = None;
    unsafe {
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_HARDWARE,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )?;
    }
    let device = device.expect("device");
    let context = context.expect("context");
    // the frame callback runs on a capture thread and copies on the same device
    unsafe {
        let mt: ID3D11Multithread = context.cast()?;
        let _ = mt.SetMultithreadProtected(true);
    }
    Ok((device, context))
}

fn own_copy(device: &ID3D11Device, context: &ID3D11DeviceContext, src: &ID3D11Texture2D) -> Result<ID3D11Texture2D> {
    unsafe {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        src.GetDesc(&mut desc);
        desc.MiscFlags = 0;
        let mut dst = None;
        device.CreateTexture2D(&desc, None, Some(&mut dst))?;
        let dst = dst.expect("texture");
        context.CopyResource(&dst, src);
        Ok(dst)
    }
}

impl WindowCapture {
    pub fn is_supported() -> bool {
        GraphicsCaptureSession::IsSupported().unwrap_or(false)
    }

    /// Starts capturing `hwnd`. At most `queue` frames wait; when the engine is
    /// slower than the game, the newest frames are kept and older ones dropped.
    pub fn start(hwnd: HWND, queue: usize) -> Result<Self> {
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
        let (device, context) = create_device()?;
        let dxgi: IDXGIDevice = device.cast()?;
        let rt_device: IDirect3DDevice = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi)? }.cast()?;

        let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
        let item: GraphicsCaptureItem = unsafe { interop.CreateForWindow(hwnd)? };
        let size = item.Size()?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&rt_device, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, size)?;
        let session = pool.CreateCaptureSession(&item)?;
        // Not every Windows build has these; capture works without them.
        let _ = session.SetIsCursorCaptureEnabled(false);
        let _ = session.SetIsBorderRequired(false);

        let (tx, rx) = sync_channel::<CapturedFrame>(queue.max(1));
        let shared = Shared {
            device: device.clone(),
            context: context.clone(),
            rt_device: rt_device.clone(),
            last_size: Mutex::new(size),
            tx,
        };
        let shared = Arc::new(shared);
        pool.FrameArrived(&TypedEventHandler::<Direct3D11CaptureFramePool, windows::core::IInspectable>::new(
            move |pool, _| {
                let Some(pool) = pool.as_ref() else { return Ok(()) };
                on_frame(pool, &shared)
            },
        ))?;
        session.StartCapture()?;
        Ok(WindowCapture { device, context, pool, session, frames: rx, closed: false })
    }

    pub fn device(&self) -> &ID3D11Device {
        &self.device
    }

    /// Draws the mouse pointer into captured frames. Used while upscaling, when
    /// the system pointer is hidden and the scaled image has to carry it.
    pub fn set_cursor(&self, on: bool) {
        let _ = self.session.SetIsCursorCaptureEnabled(on);
    }

    /// Next captured frame, if one is waiting.
    pub fn try_next(&self) -> Option<CapturedFrame> {
        self.frames.try_recv().ok()
    }

    pub fn next_timeout(&self, timeout: std::time::Duration) -> Option<CapturedFrame> {
        self.frames.recv_timeout(timeout).ok()
    }

    /// Reads a grid of pixels back from the GPU and reports whether the frame is
    /// (nearly) all black, the usual sign that the game bypasses capture. Slow:
    /// for a compatibility check, not for every frame.
    pub fn frame_looks_black(&self, frame: &CapturedFrame) -> Result<bool> {
        unsafe {
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            frame.texture.GetDesc(&mut desc);
            desc.Usage = D3D11_USAGE_STAGING;
            desc.BindFlags = 0;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
            desc.MiscFlags = 0;
            let mut staging = None;
            self.device.CreateTexture2D(&desc, None, Some(&mut staging))?;
            let staging = staging.expect("staging");
            self.context.CopyResource(&staging, &frame.texture);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
            let mut bright = 0u32;
            let mut total = 0u32;
            for gy in 0..16u32 {
                for gx in 0..16u32 {
                    let x = (desc.Width * (2 * gx + 1)) / 32;
                    let y = (desc.Height * (2 * gy + 1)) / 32;
                    let p = (mapped.pData as *const u8).add((y * mapped.RowPitch + x * 4) as usize);
                    let (b, g, r) = (*p as u32, *p.add(1) as u32, *p.add(2) as u32);
                    total += 1;
                    if r + g + b > 24 {
                        bright += 1;
                    }
                }
            }
            self.context.Unmap(&staging, 0);
            Ok(bright * 50 < total)
        }
    }

    /// Stops capture and frees the GPU objects. Also runs on drop.
    pub fn close(&mut self) {
        if self.closed {
            return;
        }
        self.closed = true;
        let _ = self.session.Close();
        let _ = self.pool.Close();
        unsafe { self.context.ClearState() };
        unsafe { self.context.Flush() };
    }
}

impl Drop for WindowCapture {
    fn drop(&mut self) {
        self.close();
    }
}

/// What the capture thread's callback needs.
struct Shared {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    rt_device: IDirect3DDevice,
    last_size: Mutex<SizeInt32>,
    tx: SyncSender<CapturedFrame>,
}

// SAFETY: the device is free-threaded and its context is multithread-protected
// (see `create_device`), so the callback may use them from the capture thread.
unsafe impl Send for Shared {}
unsafe impl Sync for Shared {}

fn on_frame(pool: &Direct3D11CaptureFramePool, sh: &Shared) -> Result<()> {
    let (device, context, rt_device, tx) = (&sh.device, &sh.context, &sh.rt_device, &sh.tx);
    let frame = pool.TryGetNextFrame()?;
    let size = frame.ContentSize()?;
    {
        let mut last = sh.last_size.lock().unwrap();
        if size.Width != last.Width || size.Height != last.Height {
            // the window was resized: new buffers at the new size
            *last = size;
            pool.Recreate(rt_device, DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, size)?;
            return Ok(());
        }
    }
    let time = frame.SystemRelativeTime()?.Duration as f64 / 10_000_000.0;
    let access: IDirect3DDxgiInterfaceAccess = frame.Surface()?.cast()?;
    let src: ID3D11Texture2D = unsafe { access.GetInterface()? };
    let texture = own_copy(device, context, &src)?;
    let _ = frame.Close();
    let captured = CapturedFrame { time, width: size.Width.max(0) as u32, height: size.Height.max(0) as u32, texture };
    match tx.try_send(captured) {
        Ok(()) | Err(TrySendError::Full(_)) | Err(TrySendError::Disconnected(_)) => Ok(()),
    }
}
