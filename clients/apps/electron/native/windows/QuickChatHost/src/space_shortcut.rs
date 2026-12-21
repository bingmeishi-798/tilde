//! Passive desktop-pet shortcut mode. It sends only the completed gesture to Main.

use std::cell::RefCell;
use std::io::{self, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Instant;
use windows::core::{Error, Result};
use windows::Win32::Foundation::{HINSTANCE, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT, VK_SPACE,
};
use windows::Win32::UI::WindowsAndMessaging::*;

use crate::modifier_tap::{Input, Recognizer, Tap};

#[derive(Default)]
pub(crate) struct SpaceTap(Recognizer);

impl SpaceTap {
    pub(crate) fn handle(&mut self, input: Input, time: f64, modified: bool) -> bool {
        self.0.handle(if modified { Input::Other } else { input }, time) == Some(Tap::Double)
    }
}

thread_local! {
    static TAPS: RefCell<(Instant, SpaceTap)> = RefCell::new((Instant::now(), SpaceTap::default()));
}
const WM_TOGGLE: u32 = WM_APP + 1;
static THREAD: AtomicU32 = AtomicU32::new(0);

pub(crate) fn run() -> Result<()> {
    let mut message = MSG::default();
    let thread = unsafe { GetCurrentThreadId() };
    THREAD.store(thread, Ordering::Relaxed);
    // Create the thread's message queue before the EOF watcher can post to it.
    unsafe {
        let _ = PeekMessageW(&mut message, None, 0, 0, PM_NOREMOVE);
    }
    let instance: HINSTANCE = unsafe { GetModuleHandleW(None)? }.into();
    let keyboard = unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_hook), Some(instance), 0)? };
    let mouse = unsafe { SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook), Some(instance), 0) };
    std::thread::spawn(move || {
        let _ = io::copy(&mut io::stdin().lock(), &mut io::sink());
        unsafe { let _ = PostThreadMessageW(thread, WM_QUIT, WPARAM(0), LPARAM(0)); }
    });
    let result = loop {
        match unsafe { GetMessageW(&mut message, None, 0, 0) }.0 {
            -1 => break Err(Error::from_win32()),
            0 => break Ok(()),
            _ if message.message == WM_TOGGLE => {
                let mut output = io::stdout().lock();
                if writeln!(output, "toggle").and_then(|()| output.flush()).is_err() {
                    break Ok(());
                }
            }
            _ => {}
        }
    };
    unsafe {
        if let Ok(mouse) = mouse { let _ = UnhookWindowsHookEx(mouse); }
        let _ = UnhookWindowsHookEx(keyboard);
    }
    result
}

fn feed(input: Input, modified: bool) {
    let toggle = TAPS.with(|taps| {
        let (started, taps) = &mut *taps.borrow_mut();
        taps.handle(input, started.elapsed().as_secs_f64() * 1000.0, modified)
    });
    if toggle {
        unsafe {
            let _ = PostThreadMessageW(THREAD.load(Ordering::Relaxed), WM_TOGGLE, WPARAM(0), LPARAM(0));
        }
    }
}

unsafe extern "system" fn keyboard_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let key = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
        let is_space = key.vkCode == u32::from(VK_SPACE.0);
        let input = match wparam.0 as u32 {
            WM_KEYDOWN | WM_SYSKEYDOWN if is_space => Some(Input::Down),
            WM_KEYDOWN | WM_SYSKEYDOWN => Some(Input::Other),
            WM_KEYUP | WM_SYSKEYUP if is_space => Some(Input::Up),
            _ => None,
        };
        if let Some(input) = input {
            let modified = is_space && [VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN]
                .iter()
                .any(|key| unsafe { GetAsyncKeyState(i32::from(key.0)) < 0 });
            feed(input, modified);
        }
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

unsafe extern "system" fn mouse_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 && matches!(
        wparam.0 as u32,
        WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MBUTTONDOWN | WM_XBUTTONDOWN | WM_MOUSEWHEEL | WM_MOUSEHWHEEL
    ) {
        feed(Input::Other, false);
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}
