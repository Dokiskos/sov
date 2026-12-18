//! The window SOV draws into, laid over the game.
//!
//! It is a borderless, top-most tool window that never takes focus and lets
//! every click and key through to the game underneath (`WS_EX_LAYERED` +
//! `WS_EX_TRANSPARENT`). It has no redirection bitmap: its only content is a
//! flip-model swap chain, so frames go to the compositor without extra copies.
//! It is not part of the game's capture, because capture reads the game's own
//! window, not the screen.
use std::sync::Once;

use windows::core::{w, Interface, Result};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::DirectComposition::{
    DCompositionCreateDevice, IDCompositionDevice, IDCompositionTarget, IDCompositionVisual,
};
use windows::Win32::Graphics::Direct3D11::{ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_ALPHA_MODE_IGNORE, DXGI_FORMAT_R8G8B8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::{
    IDXGIAdapter, IDXGIDevice, IDXGIDevice1, IDXGIFactory2, IDXGISwapChain1, DXGI_FRAME_STATISTICS, DXGI_PRESENT,
    DXGI_SCALING_STRETCH, DXGI_SWAP_CHAIN_DESC1, DXGI_SWAP_CHAIN_FLAG, DXGI_SWAP_EFFECT_FLIP_DISCARD,
    DXGI_USAGE_RENDER_TARGET_OUTPUT,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, PeekMessageW, RegisterClassW, SetLayeredWindowAttributes,
    SetWindowPos, ShowWindow, TranslateMessage, HWND_TOPMOST, LWA_ALPHA, MSG, PM_REMOVE, SWP_NOACTIVATE, SWP_SHOWWINDOW,
    SW_HIDE, SW_SHOWNOACTIVATE, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_NOREDIRECTIONBITMAP, WS_EX_TOOLWINDOW,
    WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};

const CLASS: windows::core::PCWSTR = w!("SovFrameOverlay");

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    // WM_NCHITTEST -> HTTRANSPARENT: clicks fall through even where layering does not apply
    const WM_NCHITTEST: u32 = 0x0084;
    const HTTRANSPARENT: isize = -1;
    if msg == WM_NCHITTEST {
        return LRESULT(HTTRANSPARENT);
    }
    DefWindowProcW(hwnd, msg, w, l)
}

fn register_class() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| unsafe {
        let module = GetModuleHandleW(None).unwrap_or_default();
        let wc = WNDCLASSW { lpfnWndProc: Some(wndproc), hInstance: module.into(), lpszClassName: CLASS, ..Default::default() };
        RegisterClassW(&wc);
    });
}

/// Kept alive when the swap chain goes through DirectComposition.
type Composition = (IDCompositionDevice, IDCompositionTarget, IDCompositionVisual);

pub struct Overlay {
    hwnd: HWND,
    swap: IDXGISwapChain1,
    _comp: Option<Composition>,
    rect: RECT,
    size: (u32, u32),
    visible: bool,
}

impl Overlay {
    /// A hidden overlay over `rect` (screen pixels) showing frames of `size`.
    pub fn new(device: &ID3D11Device, rect: RECT, size: (u32, u32)) -> Result<Self> {
        register_class();
        let ex = WS_EX_NOREDIRECTIONBITMAP | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
        let hwnd = unsafe {
            let module = GetModuleHandleW(None)?;
            CreateWindowExW(
                ex,
                CLASS,
                w!("SOV"),
                WS_POPUP,
                rect.left,
                rect.top,
                (rect.right - rect.left).max(1),
                (rect.bottom - rect.top).max(1),
                None,
                None,
                Some(module.into()),
                None,
            )?
        };
        // a layered window is only drawn once it has attributes; fully opaque
        unsafe { SetLayeredWindowAttributes(hwnd, Default::default(), 255, LWA_ALPHA)? };

        let dxgi: IDXGIDevice = device.cast()?;
        // keep the swap chain queue short: every queued frame is added delay
        if let Ok(d1) = dxgi.cast::<IDXGIDevice1>() {
            let _ = unsafe { d1.SetMaximumFrameLatency(1) };
        }
        let adapter: IDXGIAdapter = unsafe { dxgi.GetAdapter()? };
        let factory: IDXGIFactory2 = unsafe { adapter.GetParent()? };
        let desc = DXGI_SWAP_CHAIN_DESC1 {
            Width: size.0.max(1),
            Height: size.1.max(1),
            Format: DXGI_FORMAT_R8G8B8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
            BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
            BufferCount: 2,
            Scaling: DXGI_SCALING_STRETCH,
            SwapEffect: DXGI_SWAP_EFFECT_FLIP_DISCARD,
            AlphaMode: DXGI_ALPHA_MODE_IGNORE,
            Flags: 0,
            ..Default::default()
        };
        // A swap chain on the window itself is the shortest path. Some drivers
        // refuse one on a layered window; DirectComposition takes it then.
        let made = unsafe { factory.CreateSwapChainForHwnd(device, hwnd, &desc, None, None) }
            .map(|s| (s, None))
            .or_else(|_| composition_swap(device, &dxgi, &factory, hwnd, &desc));
        let (swap, comp) = match made {
            Ok(v) => v,
            Err(e) => {
                unsafe {
                    let _ = DestroyWindow(hwnd);
                }
                return Err(e);
            }
        };
        Ok(Overlay { hwnd, swap, _comp: comp, rect, size, visible: false })
    }

    pub fn hwnd(&self) -> HWND {
        self.hwnd
    }

    /// Moves the window over `rect` and resizes the buffers to `size` when they change.
    pub fn place(&mut self, rect: RECT, size: (u32, u32)) -> Result<()> {
        if size != self.size {
            unsafe {
                self.swap.ResizeBuffers(2, size.0.max(1), size.1.max(1), DXGI_FORMAT_R8G8B8A8_UNORM, DXGI_SWAP_CHAIN_FLAG(0))?;
            }
            self.size = size;
        }
        if rect != self.rect || self.visible {
            self.rect = rect;
            let flags = if self.visible { SWP_NOACTIVATE | SWP_SHOWWINDOW } else { SWP_NOACTIVATE };
            unsafe {
                SetWindowPos(
                    self.hwnd,
                    Some(HWND_TOPMOST),
                    rect.left,
                    rect.top,
                    (rect.right - rect.left).max(1),
                    (rect.bottom - rect.top).max(1),
                    flags,
                )?;
            }
        }
        Ok(())
    }

    pub fn show(&mut self, on: bool) {
        if on == self.visible {
            return;
        }
        self.visible = on;
        unsafe {
            let _ = ShowWindow(self.hwnd, if on { SW_SHOWNOACTIVATE } else { SW_HIDE });
        }
        if on {
            let _ = self.place(self.rect, self.size);
        }
    }

    pub fn visible(&self) -> bool {
        self.visible
    }

    /// Copies `tex` (same size and format as the buffers) to the screen. Returns
    /// the swap chain's present number, to match with frame statistics later.
    pub fn present(&self, ctx: &ID3D11DeviceContext, tex: &ID3D11Texture2D) -> Result<u32> {
        unsafe {
            let back: ID3D11Texture2D = self.swap.GetBuffer(0)?;
            ctx.CopyResource(&back, tex);
            // sync interval 0: the frame is already timed; the compositor shows it at the next refresh
            self.swap.Present(0, DXGI_PRESENT(0)).ok()?;
            self.swap.GetLastPresentCount()
        }
    }

    /// The newest (present number, QPC time it reached the screen), when Windows reports it.
    pub fn last_shown(&self) -> Option<(u32, i64)> {
        let mut st = DXGI_FRAME_STATISTICS::default();
        unsafe { self.swap.GetFrameStatistics(&mut st).ok()? };
        (st.SyncQPCTime > 0).then_some((st.PresentCount, st.SyncQPCTime))
    }

    /// Handles window messages for the overlay; call often from its thread.
    pub fn pump() {
        unsafe {
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }
}

fn composition_swap(
    device: &ID3D11Device,
    dxgi: &IDXGIDevice,
    factory: &IDXGIFactory2,
    hwnd: HWND,
    desc: &DXGI_SWAP_CHAIN_DESC1,
) -> Result<(IDXGISwapChain1, Option<Composition>)> {
    unsafe {
        // composition swap chains must use stretch scaling and an alpha mode the compositor knows
        let swap = factory.CreateSwapChainForComposition(device, desc, None)?;
        let dcomp: IDCompositionDevice = DCompositionCreateDevice(dxgi)?;
        let target = dcomp.CreateTargetForHwnd(hwnd, true)?;
        let visual = dcomp.CreateVisual()?;
        visual.SetContent(&swap)?;
        target.SetRoot(&visual)?;
        dcomp.Commit()?;
        Ok((swap, Some((dcomp, target, visual))))
    }
}

impl Drop for Overlay {
    fn drop(&mut self) {
        unsafe {
            let _ = ShowWindow(self.hwnd, SW_HIDE);
            let _ = DestroyWindow(self.hwnd);
        }
    }
}
