//! Puts the window's close, minimise and zoom buttons where the interface expects
//! them: centred in its 52-point title bar, 20 points from the left edge.
//!
//! Tauri's `trafficLightPosition` only re-applies its inset when the window's own
//! (hidden, behind the web view) view redraws, so AppKit's default position kept
//! coming back after resizes, focus and theme changes. This sets the frames directly
//! and runs again on those events. Points, not pixels, so display scaling and the
//! interface's text size don't move them.

use objc2_app_kit::{NSWindow, NSWindowButton};
use tauri::{Runtime, WebviewWindow};

/// Height of the title bar the web content draws (`--titlebar-h`, in points).
const TITLE_BAR: f64 = 52.0;
const LEFT: f64 = 20.0;

pub fn place<R: Runtime>(window: &WebviewWindow<R>) {
    let Ok(ptr) = window.ns_window() else { return };
    let ptr = ptr as usize;
    let _ = window.run_on_main_thread(move || unsafe {
        let ns_window = &*(ptr as *const NSWindow);
        // Fullscreen hides the title bar; AppKit owns the buttons there.
        if ns_window.styleMask().contains(objc2_app_kit::NSWindowStyleMask::FullScreen) {
            return;
        }
        let (Some(close), Some(mini), Some(zoom)) = (
            ns_window.standardWindowButton(NSWindowButton::CloseButton),
            ns_window.standardWindowButton(NSWindowButton::MiniaturizeButton),
            ns_window.standardWindowButton(NSWindowButton::ZoomButton),
        ) else {
            return;
        };
        let Some(container) = close.superview().and_then(|v| v.superview()) else { return };

        // The buttons' container becomes the top TITLE_BAR points of the window.
        let mut frame = container.frame();
        frame.size.height = TITLE_BAR;
        frame.origin.y = ns_window.frame().size.height - TITLE_BAR;
        container.setFrame(frame);

        let gap = mini.frame().origin.x - close.frame().origin.x;
        let gap = if gap > 0.0 { gap } else { 20.0 };
        for (i, button) in [close, mini, zoom].into_iter().enumerate() {
            let mut origin = button.frame().origin;
            origin.x = LEFT + i as f64 * gap;
            // The container isn't flipped: y counts up from its bottom edge.
            origin.y = ((TITLE_BAR - button.frame().size.height) / 2.0).round();
            button.setFrameOrigin(origin);
        }
    });
}
