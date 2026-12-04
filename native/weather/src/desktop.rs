use base64::{engine::general_purpose::STANDARD, Engine as _};
use lazeyka_weather::{
    seasonal, snowballs, Engine, Frame, Ledge, Pile, MIXED, PALETTES, RAIN, SNOW,
};
use serde::Deserialize;
use std::{
    ffi::c_void,
    io::{self, BufRead, Write},
    mem::size_of,
    ptr::{null, null_mut},
    slice,
    sync::mpsc,
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use windows_sys::{
    core::BOOL,
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, SIZE, SYSTEMTIME, WPARAM},
        Graphics::{
            Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS},
            Gdi::*,
        },
        System::{LibraryLoader::GetModuleHandleW, SystemInformation::GetLocalTime},
        UI::{
            HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2},
            Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_LBUTTON},
            WindowsAndMessaging::*,
        },
    },
};

const CLASS: &[u16] = &[
    76, 97, 122, 101, 121, 107, 97, 87, 101, 97, 116, 104, 101, 114, 0,
];

#[derive(Clone, Copy, PartialEq, Eq)]
struct Rect {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
}

impl From<RECT> for Rect {
    fn from(r: RECT) -> Self {
        Self {
            x: r.left,
            y: r.top,
            w: r.right - r.left,
            h: r.bottom - r.top,
        }
    }
}

impl Rect {
    fn contains(self, x: i32, y: i32) -> bool {
        x >= self.x && x < self.x + self.w && y >= self.y && y < self.y + self.h
    }

    fn intersects(self, other: Self) -> bool {
        self.x < other.x + other.w
            && self.x + self.w > other.x
            && self.y < other.y + other.h
            && self.y + self.h > other.y
    }

    fn covers(self, area: Self) -> bool {
        self.x <= area.x
            && self.y <= area.y
            && self.x + self.w >= area.x + area.w
            && self.y + self.h >= area.y + area.h
    }

    fn fir_zone(self) -> Self {
        Self {
            x: self.x + 12,
            y: self.y + self.h - seasonal::HEIGHT as i32 - 24,
            w: seasonal::WIDTH as i32 + 12,
            h: seasonal::HEIGHT as i32 + 24,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Display {
    bounds: Rect,
    work: Rect,
    refresh: u32,
}

unsafe extern "system" fn collect_monitors(
    monitor: HMONITOR,
    _: HDC,
    rect: *mut RECT,
    context: LPARAM,
) -> BOOL {
    let displays = &mut *(context as *mut Vec<Display>);
    let mut info = MONITORINFOEXW::default();
    info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
    let mut mode = DEVMODEW::default();
    mode.dmSize = size_of::<DEVMODEW>() as u16;
    let found = GetMonitorInfoW(monitor, &mut info.monitorInfo) != 0;
    let refresh = if found
        && EnumDisplaySettingsW(info.szDevice.as_ptr(), ENUM_CURRENT_SETTINGS, &mut mode) != 0
    {
        mode.dmDisplayFrequency.clamp(30, 240)
    } else {
        60
    };
    let bounds = Rect::from(*rect);
    let work = if found {
        Rect::from(info.monitorInfo.rcWork)
    } else {
        bounds
    };
    if bounds.w > 0 && bounds.h > 0 {
        displays.push(Display {
            bounds,
            work,
            refresh,
        });
    }
    1
}

fn displays() -> Vec<Display> {
    let mut displays: Vec<Display> = Vec::new();
    unsafe {
        EnumDisplayMonitors(
            null_mut(),
            null(),
            Some(collect_monitors),
            &mut displays as *mut _ as LPARAM,
        )
    };
    displays
}

unsafe fn window_bounds(window: HWND) -> Option<Rect> {
    let mut rect = RECT::default();
    if DwmGetWindowAttribute(
        window,
        DWMWA_EXTENDED_FRAME_BOUNDS as u32,
        (&mut rect as *mut RECT).cast(),
        size_of::<RECT>() as u32,
    ) != 0
        && GetWindowRect(window, &mut rect) == 0
    {
        return None;
    }
    Some(rect.into())
}

unsafe fn window_class(window: HWND) -> String {
    let mut name = [0u16; 40];
    let length = GetClassNameW(window, name.as_mut_ptr(), name.len() as i32);
    String::from_utf16_lossy(&name[..length.max(0) as usize])
}

unsafe fn is_desktop_window(window: HWND) -> bool {
    !window.is_null()
        && (window == GetShellWindow()
            || matches!(window_class(window).as_str(), "Progman" | "WorkerW"))
}

unsafe fn is_taskbar_window(window: HWND) -> bool {
    matches!(
        window_class(window).as_str(),
        "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
    )
}

unsafe fn is_shell_window(window: HWND) -> bool {
    is_desktop_window(window) || is_taskbar_window(window)
}

unsafe extern "system" fn find_taskbar(window: HWND, context: LPARAM) -> BOOL {
    let taskbar = &mut *(context as *mut (Rect, HWND));
    if IsWindowVisible(window) != 0
        && is_taskbar_window(window)
        && GetWindowLongW(window, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST != 0
        && window_bounds(window).is_some_and(|rect| rect.intersects(taskbar.0))
    {
        taskbar.1 = window;
        return 0;
    }
    1
}

#[derive(Clone, Copy)]
struct VisibleWindow {
    id: usize,
    rect: Rect,
}

unsafe extern "system" fn collect_windows(window: HWND, context: LPARAM) -> BOOL {
    let windows = &mut *(context as *mut Vec<VisibleWindow>);
    if windows.len() >= 80 {
        return 0;
    }
    if IsWindowVisible(window) == 0
        || IsIconic(window) != 0
        || is_shell_window(window)
        || GetWindowLongW(window, GWL_EXSTYLE) as u32 & (WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT) != 0
    {
        return 1;
    }
    let mut cloaked = 0u32;
    DwmGetWindowAttribute(
        window,
        DWMWA_CLOAKED as u32,
        (&mut cloaked as *mut u32).cast(),
        size_of::<u32>() as u32,
    );
    if cloaked == 0 {
        if let Some(rect) = window_bounds(window).filter(|rect| rect.w >= 100 && rect.h >= 64) {
            windows.push(VisibleWindow {
                id: window as usize,
                rect,
            });
        }
    }
    1
}

fn visible_windows() -> Vec<VisibleWindow> {
    let mut windows: Vec<VisibleWindow> = Vec::new();
    unsafe { EnumWindows(Some(collect_windows), &mut windows as *mut _ as LPARAM) };
    windows
}

fn moving_or_active_window() -> HWND {
    let mut info = GUITHREADINFO {
        cbSize: size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    unsafe {
        if GetGUIThreadInfo(0, &mut info) != 0 && !info.hwndMoveSize.is_null() {
            GetAncestor(info.hwndMoveSize, GA_ROOT)
        } else {
            GetForegroundWindow()
        }
    }
}

fn refresh_window_position(windows: &mut [VisibleWindow], window: HWND) -> bool {
    let Some(entry) = windows.iter_mut().find(|entry| entry.id == window as usize) else {
        return false;
    };
    let rect = unsafe {
        if IsIconic(window) != 0 || IsWindowVisible(window) == 0 {
            None
        } else {
            window_bounds(window)
        }
    };
    if let Some(rect) = rect.filter(|rect| rect.w >= 100 && rect.h >= 64 && *rect != entry.rect) {
        entry.rect = rect;
        return true;
    }
    false
}

fn full_screen_bounds() -> Option<Rect> {
    unsafe {
        let window = GetForegroundWindow();
        if window.is_null()
            || is_shell_window(window)
            || GetWindowLongW(window, GWL_STYLE) as u32 & WS_CAPTION == WS_CAPTION
        {
            return None;
        }
        let rect = window_bounds(window)?;
        let monitor = MonitorFromWindow(window, MONITOR_DEFAULTTONULL);
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if monitor.is_null() || GetMonitorInfoW(monitor, &mut info) == 0 {
            return None;
        }
        let bounds = Rect::from(info.rcMonitor);
        (rect.x <= bounds.x + 2
            && rect.y <= bounds.y + 2
            && rect.x + rect.w >= bounds.x + bounds.w - 2
            && rect.y + rect.h >= bounds.y + bounds.h - 2)
            .then_some(bounds)
    }
}

unsafe extern "system" fn wnd_proc(window: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if msg == WM_MOUSEACTIVATE {
        MA_NOACTIVATE as LRESULT
    } else {
        DefWindowProcW(window, msg, w, l)
    }
}

struct Surface {
    window: HWND,
    dc: HDC,
    bitmap: HBITMAP,
    original: HGDIOBJ,
    pixels: *mut u32,
    display: Display,
    engine: Engine,
    visible: bool,
    capture: Option<bool>,
    last_frame: Instant,
    season_mode: usize,
    season_time: f32,
    tree_sink: f32,
    tree_bend: f32,
    taskbar_order: HWND,
    game: snowballs::Game,
    seen_throw: u64,
}

impl Surface {
    fn new(display: Display, instance: *mut c_void) -> io::Result<Self> {
        let Rect { x, y, w, h } = display.bounds;
        unsafe {
            let window = CreateWindowExW(
                WS_EX_LAYERED
                    | WS_EX_TRANSPARENT
                    | WS_EX_TOOLWINDOW
                    | WS_EX_NOACTIVATE
                    | WS_EX_TOPMOST,
                CLASS.as_ptr(),
                CLASS.as_ptr(),
                WS_POPUP,
                x,
                y,
                w,
                h,
                null_mut(),
                null_mut(),
                instance,
                null(),
            );
            if window.is_null() {
                return Err(io::Error::last_os_error());
            }
            let dc = CreateCompatibleDC(null_mut());
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut pixels = null_mut();
            let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut pixels, null_mut(), 0);
            if dc.is_null() || bitmap.is_null() || pixels.is_null() {
                if !bitmap.is_null() {
                    DeleteObject(bitmap);
                }
                if !dc.is_null() {
                    DeleteDC(dc);
                }
                DestroyWindow(window);
                return Err(io::Error::last_os_error());
            }
            let original = SelectObject(dc, bitmap);
            let seed = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .subsec_nanos();
            Ok(Self {
                window,
                dc,
                bitmap,
                original,
                pixels: pixels.cast(),
                display,
                engine: Engine::new(w as f32, h as f32, seed),
                visible: false,
                capture: None,
                last_frame: Instant::now(),
                season_mode: 0,
                season_time: 0.0,
                tree_sink: seasonal::HEIGHT as f32 + 18.0,
                tree_bend: 0.0,
                taskbar_order: null_mut(),
                game: snowballs::Game::default(),
                seen_throw: 0,
            })
        }
    }

    fn update_ledges(&mut self, snapshot: &Snapshot, settings: &Settings) {
        let bounds = self.display.bounds;
        let windows = &snapshot.windows;
        let mut edges = Vec::new();
        let window_snow = settings.window_snow && !settings.behind_windows;
        if window_snow {
            for window in windows {
                let rect = window.rect;
                if rect.y <= bounds.y + 1
                    || rect.y >= bounds.y + bounds.h
                    || !rect.intersects(bounds)
                {
                    continue;
                }
                edges.push(Ledge {
                    window: Some(window.id),
                    x: (rect.x - bounds.x) as f32,
                    y: (rect.y - bounds.y) as f32,
                    width: rect.w as f32,
                });
            }
        }
        if snapshot.desktop && settings.wallpaper_snow {
            let work = self.display.work;
            edges.push(Ledge {
                window: None,
                x: (work.x - bounds.x + 18) as f32,
                y: (work.y + work.h - bounds.y - 31) as f32,
                width: (work.w - 36).max(0) as f32,
            });
        }
        if let Some(selection) = snapshot.selection.filter(|rect| rect.intersects(bounds)) {
            let x = selection.x.max(bounds.x);
            let end = (selection.x + selection.w).min(bounds.x + bounds.w);
            if selection.y >= bounds.y && selection.y < bounds.y + bounds.h && end > x + 12 {
                edges.push(Ledge {
                    window: None,
                    x: (x - bounds.x) as f32,
                    y: (selection.y - bounds.y) as f32,
                    width: (end - x) as f32,
                });
            }
        }
        // A minimized, hidden or closed window releases snow from its last visible edge.
        self.engine.set_ledges(edges, |id| {
            window_snow && !windows.iter().any(|window| window.id == id)
        });
        for pile in &mut self.engine.ledges {
            if let Some(index) = windows
                .iter()
                .position(|window| Some(window.id) == pile.edge.window)
            {
                let y = windows[index].rect.y - 1;
                let blockers: Vec<Rect> = windows[..index]
                    .iter()
                    .map(|window| window.rect)
                    .filter(|rect| rect.y <= y && y < rect.y + rect.h)
                    .collect();
                pile.set_shelter(|x| {
                    let global_x = x as i32 + bounds.x;
                    global_x < bounds.x
                        || global_x >= bounds.x + bounds.w
                        || blockers
                            .iter()
                            .any(|above| above.x <= global_x && global_x < above.x + above.w)
                });
            }
        }
    }

    fn update_taskbar(&mut self, enabled: bool) {
        let mut order = (self.display.bounds, null_mut());
        if enabled {
            unsafe { EnumWindows(Some(find_taskbar), &mut order as *mut _ as LPARAM) };
        }
        if self.taskbar_order != order.1 {
            self.taskbar_order = order.1;
            let after = if order.1.is_null() {
                HWND_TOPMOST
            } else {
                order.1
            };
            unsafe {
                SetWindowPos(
                    self.window,
                    after,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
                )
            };
        }
    }

    fn draw(&mut self, settings: &Settings, snapshot: &Snapshot, now: Instant, pixel_budget: f32) {
        let b = self.display.bounds;
        let work = self.display.work;
        if (snapshot.full_screen == Some(b) && !settings.full_screen)
            || (settings.behind_windows
                && snapshot
                    .windows
                    .iter()
                    .any(|window| window.rect.covers(work)))
        {
            if self.visible {
                unsafe { ShowWindow(self.window, SW_HIDE) };
                self.visible = false;
            }
            self.last_frame = now;
            return;
        }
        // Limit the default pixel upload rate on very large displays. The
        // performance option removes that budget and follows monitor refresh.
        let normal_fps = (pixel_budget / (b.w as f32 * b.h as f32)).clamp(24.0, 60.0);
        let fps = if settings.max_performance {
            self.display.refresh as f32
        } else {
            normal_fps.min(self.display.refresh as f32)
        };
        let dt = (now - self.last_frame).as_secs_f32();
        if dt < 1.0 / fps {
            return;
        }
        self.last_frame = now;
        let cursor = snapshot
            .pointer
            .map(|p| ((p.x - b.x) as f32, (p.y - b.y) as f32));
        let mode = settings.mode();
        let holiday = settings.holiday(&snapshot.local_date);
        if self.season_mode != holiday {
            self.season_mode = holiday;
            self.season_time = 0.0;
            self.tree_sink = seasonal::HEIGHT as f32 + 18.0;
            self.tree_bend = 0.0;
        }
        self.season_time = (self.season_time + dt.min(0.08)) % 24.0;
        self.engine.ground.edge.y = if self.taskbar_order.is_null() {
            (work.y + work.h - b.y).clamp(0, b.h) as f32
        } else {
            b.h as f32
        };
        self.engine.step(Frame {
            dt,
            mode,
            intensity: settings.intensity as f32,
            accumulate: settings.accumulate || !self.engine.ledges.is_empty(),
            ground: settings.accumulate,
            melt: settings.melt,
            pointer: snapshot
                .snow_pointer
                .map(|p| ((p.x - b.x) as f32, (p.y - b.y) as f32)),
        });
        let output = unsafe { slice::from_raw_parts_mut(self.pixels, b.w as usize * b.h as usize) };
        output.fill(0);
        let opacity = settings.opacity as f32 / 100.0;
        let palette = PALETTES.get(mode).unwrap_or(&PALETTES[0]);
        let uncovered = |global_x, global_y| {
            !snapshot
                .windows
                .iter()
                .any(|window| window.rect.contains(global_x, global_y))
        };
        let visible = |x: i32, y: i32| {
            let global = (x + b.x, y + b.y);
            // Leave room for the taskbar unless the user selects the whole monitor.
            (!self.taskbar_order.is_null() || work.contains(global.0, global.1))
                && (!settings.behind_windows || uncovered(global.0, global.1))
        };
        let desktop_visible =
            |x: i32, y: i32| work.contains(x + b.x, y + b.y) && uncovered(x + b.x, y + b.y);
        let mut painter = Painter {
            output,
            width: b.w,
            height: b.h,
        };
        if holiday != 0 {
            let sprite = if holiday == seasonal::NEW_YEAR && settings.tree_style == "snowhush" {
                snapshot
                    .fir
                    .as_deref()
                    .or_else(|| seasonal::decoration(holiday))
            } else {
                seasonal::decoration(holiday)
            };
            if let Some(sprite) = sprite {
                let zone = work.fir_zone();
                let covered = snapshot
                    .windows
                    .iter()
                    .any(|window| window.rect.intersects(zone));
                let target = if covered {
                    seasonal::HEIGHT as f32 + 18.0
                } else {
                    0.0
                };
                self.tree_sink += (target - self.tree_sink) * (dt * 8.0).min(1.0);
                let left = (work.x - b.x).max(0) + 18;
                let top = work.y + work.h - b.y - seasonal::HEIGHT as i32 - 4
                    + self.tree_sink.round() as i32;
                let near_cursor = cursor.filter(|&(x, y)| {
                    !covered
                        && desktop_visible(x as i32, y as i32)
                        && (x - (left + 64) as f32).abs() < 72.0
                        && y >= top as f32
                        && y < (top + 145) as f32
                });
                let bend = near_cursor.map_or(0.0, |(x, _)| ((left + 64) as f32 - x) * 0.23);
                self.tree_bend += (bend - self.tree_bend) * (dt * 12.0).min(1.0);
                let lean = seasonal::lean(self.season_time, false) + self.tree_bend;
                // Once the tree is hidden beneath the desktop, keep the effect
                // idle until its own corner is uncovered again.
                if self.tree_sink < seasonal::HEIGHT as f32 + 4.0 {
                    if covered {
                        painter.decoration(sprite, left, top, lean, &desktop_visible);
                    } else {
                        painter.decoration(sprite, left, top, lean, &|x, y| {
                            work.contains(x + b.x, y + b.y)
                        });
                    }
                }
                if holiday == seasonal::NEW_YEAR {
                    if let Some((x, y)) = near_cursor {
                        painter.shed_snow(x, y, self.season_time, opacity, &desktop_visible);
                    }
                }
            }
        }
        if holiday == seasonal::NEW_YEAR && settings.fireworks {
            for index in 0..seasonal::SPARK_COUNT {
                let [x, y, alpha, color] = seasonal::spark(self.season_time, index);
                let (x, y) = ((x * b.w as f32) as i32, (y * b.h as f32) as i32);
                if alpha > 0.0 && desktop_visible(x, y) {
                    let rgb = seasonal::SPARK_COLORS[color as usize];
                    painter.dot(x, y, rgb, alpha * opacity);
                    painter.dot(x + 1, y, rgb, alpha * opacity * 0.55);
                    painter.dot(x, y + 1, rgb, alpha * opacity * 0.55);
                }
            }
        }
        if settings.snowballs {
            self.game
                .advance(dt, b.w as f32, (work.y + work.h - b.y - 27) as f32);
            if let Some(click) = snapshot.throw_at.filter(|click| click.0 != self.seen_throw) {
                self.seen_throw = click.0;
                if b.contains(click.1.x, click.1.y) {
                    self.game.throw_at(snowballs::Point {
                        x: (click.1.x - b.x) as f32,
                        y: (click.1.y - b.y) as f32,
                    });
                }
            }
            painter.snowman(&self.game, opacity, &desktop_visible);
        }
        for flake in self.engine.particles.iter().chain(&self.engine.powder) {
            let (x, y) = (flake.x.round() as i32, flake.y.round() as i32);
            if !visible(x, y) {
                continue;
            }
            let radius = flake.size;
            let kind = flake.kind as usize;
            let color = PALETTES[kind][flake.color as usize];
            if kind == RAIN {
                for step in 0..(8.0 + radius * 4.0) as i32 {
                    painter.dot(x + step / 7, y - step, color, opacity * 0.62);
                }
            } else {
                let rx = if kind == 1 || kind == 3 {
                    radius * 1.4
                } else {
                    radius
                };
                let ry = if kind == 1 || kind == 3 {
                    radius * (0.46 + 0.45 * flake.angle.cos().abs())
                } else {
                    radius
                };
                let extent = rx.max(ry).ceil() as i32;
                for dy in -extent..=extent {
                    for dx in -extent..=extent {
                        let r = (dx as f32 / rx).powi(2) + (dy as f32 / ry).powi(2);
                        let alpha = ((1.15 - r) * 2.3).clamp(0.0, 1.0) * opacity;
                        if alpha > 0.0 {
                            painter.dot(x + dx, y + dy, color, alpha);
                        }
                    }
                }
            }
        }
        if mode != RAIN {
            if settings.accumulate {
                painter.pile(&self.engine.ground, mode, palette[0], opacity, &visible);
            }
            for ledge in &self.engine.ledges {
                painter.pile(ledge, mode, palette[0], opacity, &visible);
            }
        }

        unsafe {
            let target = POINT { x: b.x, y: b.y };
            let size = SIZE { cx: b.w, cy: b.h };
            let source = POINT::default();
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };
            UpdateLayeredWindow(
                self.window,
                null_mut(),
                &target,
                &size,
                self.dc,
                &source,
                0,
                &blend,
                ULW_ALPHA,
            );
            if self.capture != Some(settings.screenshots) {
                SetWindowDisplayAffinity(
                    self.window,
                    if settings.screenshots {
                        WDA_NONE
                    } else {
                        WDA_EXCLUDEFROMCAPTURE
                    },
                );
                self.capture = Some(settings.screenshots);
            }
            if !self.visible {
                ShowWindow(self.window, SW_SHOWNOACTIVATE);
                self.visible = true;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snow_texture_does_not_change_the_silhouette() {
        let mut engine = Engine::new(220.0, 40.0, 123);
        engine.set_ledges(
            vec![Ledge {
                window: Some(1),
                x: 10.0,
                y: 25.0,
                width: 200.0,
            }],
            |_| false,
        );
        engine.ledges[0].snow.fill(7.5);
        let mut output = vec![0; 220 * 40];
        let mut painter = Painter {
            output: &mut output,
            width: 220,
            height: 40,
        };
        painter.pile(&engine.ledges[0], SNOW, 0xffffff, 1.0, &|_, _| true);
        let alpha = |x: usize, row: usize| output[row * 220 + x] >> 24;
        assert!(alpha(32, 17) > 0 && alpha(32, 17) < 245);
        assert!((32..188).all(|x| alpha(x, 17) == alpha(32, 17) && alpha(x, 16) == 0));
    }

    #[test]
    fn a_native_window_updates_its_snow_support_when_moved_and_minimized() {
        let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
        let window = unsafe {
            CreateWindowExW(
                0,
                class.as_ptr(),
                null(),
                WS_OVERLAPPEDWINDOW,
                120,
                120,
                240,
                150,
                null_mut(),
                null_mut(),
                null_mut(),
                null(),
            )
        };
        assert!(!window.is_null());
        unsafe { ShowWindow(window, SW_SHOWNOACTIVATE) };
        let support = visible_windows()
            .into_iter()
            .find(|entry| entry.id == window as usize)
            .expect("visible test window must support snow");
        let mut tracked = [support];
        let moved = unsafe {
            SetWindowPos(
                window,
                null_mut(),
                225,
                175,
                0,
                0,
                SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            ) != 0
        };
        let refreshed = refresh_window_position(&mut tracked, window);
        unsafe { ShowWindow(window, SW_SHOWMINNOACTIVE) };
        let minimized = unsafe { IsIconic(window) != 0 };
        let remaining = visible_windows();
        let changed_after_minimize = refresh_window_position(&mut tracked, window);
        unsafe { DestroyWindow(window) };

        assert!(moved && refreshed);
        assert_eq!(tracked[0].rect.x - support.rect.x, 105);
        assert_eq!(tracked[0].rect.y - support.rect.y, 55);
        assert!(minimized);
        assert!(!changed_after_minimize);
        let mut engine = Engine::new(480.0, 360.0, 123);
        engine.set_ledges(
            vec![Ledge {
                window: Some(support.id),
                x: 60.0,
                y: 120.0,
                width: support.rect.w as f32,
            }],
            |_| false,
        );
        engine.ledges[0].snow.fill(10.0);
        engine.set_ledges(Vec::new(), |id| {
            !remaining.iter().any(|entry| entry.id == id)
        });
        assert!(!engine.powder.is_empty());
    }

    #[test]
    fn a_window_covers_only_the_fir_in_its_own_corner() {
        let left = Rect {
            x: -2560,
            y: -360,
            w: 2560,
            h: 1400,
        };
        let right = Rect {
            x: 0,
            y: 0,
            w: 1920,
            h: 1040,
        };
        let window = Rect {
            x: -2500,
            y: 640,
            w: 1100,
            h: 400,
        };
        assert!(window.intersects(left.fir_zone()));
        assert!(!window.intersects(right.fir_zone()));
        assert!(!Rect {
            x: -1600,
            y: 0,
            w: 2500,
            h: 700
        }
        .intersects(left.fir_zone()));
        let spanning = Rect {
            x: -2600,
            y: 800,
            w: 3600,
            h: 450,
        };
        assert!(spanning.intersects(left.fir_zone()));
        assert!(spanning.intersects(right.fir_zone()));
    }

    #[test]
    fn original_fir_png_is_decodable_with_transparent_edges() {
        let art = seasonal::fit_png(
            include_bytes!("../art/snowhush-fir.png"),
            seasonal::WIDTH,
            seasonal::HEIGHT,
        )
        .unwrap();
        assert!(art.iter().filter(|&&pixel| pixel >> 24 > 200).count() > 5_000);
        assert_eq!(art[0], 0);
    }
}

impl Drop for Surface {
    fn drop(&mut self) {
        unsafe {
            DestroyWindow(self.window);
            SelectObject(self.dc, self.original);
            DeleteObject(self.bitmap);
            DeleteDC(self.dc);
        }
    }
}

struct Painter<'a> {
    output: &'a mut [u32],
    width: i32,
    height: i32,
}

impl Painter<'_> {
    fn shed_snow(
        &mut self,
        x: f32,
        y: f32,
        time: f32,
        opacity: f32,
        visible: &impl Fn(i32, i32) -> bool,
    ) {
        for index in 0..14 {
            let seed = index as f32 * 2.399;
            let age = (time * 1.15 + index as f32 * 0.141).fract();
            let x = (x + seed.sin() * (16.0 + age * 18.0)) as i32;
            let y = (y + age * 34.0 + age * age * 45.0) as i32;
            if visible(x, y) {
                self.dot(x, y, 0xf2f9ff, opacity * (1.0 - age) * 0.9);
            }
        }
    }

    fn disk(
        &mut self,
        x: f32,
        y: f32,
        radius: f32,
        color: u32,
        opacity: f32,
        visible: &impl Fn(i32, i32) -> bool,
    ) {
        let min_x = (x - radius).floor() as i32;
        let min_y = (y - radius).floor() as i32;
        for py in min_y..(y + radius).ceil() as i32 {
            for px in min_x..(x + radius).ceil() as i32 {
                let d = ((px as f32 + 0.5 - x).powi(2) + (py as f32 + 0.5 - y).powi(2)).sqrt();
                let coverage = (radius + 0.5 - d).clamp(0.0, 1.0);
                if coverage > 0.0 && visible(px, py) {
                    self.blend(px, py, color, opacity * coverage);
                }
            }
        }
    }

    fn blend(&mut self, x: i32, y: i32, rgb: u32, opacity: f32) {
        if x < 0 || x >= self.width || y < 0 || y >= self.height {
            return;
        }
        let index = (y * self.width + x) as usize;
        let color = seasonal::premultiply(rgb, (opacity.clamp(0.0, 1.0) * 255.0) as u32);
        self.output[index] = seasonal::over(color, self.output[index]);
    }

    fn snowman(
        &mut self,
        game: &snowballs::Game,
        opacity: f32,
        visible: &impl Fn(i32, i32) -> bool,
    ) {
        let pose = game.pose();
        let x = pose.feet.x + pose.recoil * 5.0;
        let y = pose.feet.y - pose.step.abs() * 2.4;
        let face = pose.direction * 3.0;
        let white = 0xe7f5ff;
        let scale = pose.scale;
        let mut detail = |dx: f32, dy: f32, radius: f32, color| {
            self.disk(
                x + dx * scale,
                y + dy * scale,
                radius * scale,
                color,
                opacity,
                visible,
            );
        };
        detail(-10.0 + pose.step * 3.5, 0.0, 4.7, 0x9bb9d2);
        detail(10.0 - pose.step * 3.5, 0.0, 4.7, 0x9bb9d2);
        for (dy, radius) in [(16.0, 17.0), (35.0, 14.0), (54.0, 12.0)] {
            detail(0.0, -dy, radius, 0xacc7dd);
            detail(-1.5, -dy - 1.5, radius - 1.5, white);
        }
        for side in [-1.0, 1.0] {
            for unit in 0..12 {
                let t = unit as f32 / 11.0;
                let (dx, dy) = if side == pose.direction {
                    let hand = pose.hand();
                    (
                        (hand.x - pose.feet.x) / scale,
                        (hand.y - pose.feet.y) / scale,
                    )
                } else {
                    (side * 24.0, -42.0 + pose.step * 3.0)
                };
                detail(
                    side * 13.0 * (1.0 - t) + dx * t,
                    -37.0 * (1.0 - t) + dy * t,
                    1.25,
                    0x7d4d38,
                );
            }
        }
        for shift in [-4.5, 4.5] {
            detail(face + shift, -56.0, 1.65, 0x243849);
        }
        for unit in 0..6 {
            detail(
                face + unit as f32 * pose.direction,
                -52.0,
                2.0 - unit as f32 * 0.26,
                0xff9a5c,
            );
        }
        for dx in -9..=9 {
            detail(dx as f32, -45.0, 1.7, 0xc13e51);
            detail(dx as f32, -64.0, 1.9, 0xc13e51);
        }
        detail(0.0, -66.0, 7.5, 0xc14760);
        detail(0.0, -73.0, 2.9, white);
        detail(pose.direction * (10.0 + pose.step), -39.5, 2.1, 0xc13e51);
        for dy in [31.0, 24.0, 16.0] {
            detail(face * 0.45, -dy, 1.65, 0x3f5871);
        }
        for (ball, size) in game.balls() {
            self.disk(ball.x, ball.y, size, 0xc6deec, opacity, visible);
            self.disk(
                ball.x - 0.6,
                ball.y - 0.8,
                size * 0.78,
                white,
                opacity,
                visible,
            );
        }
        for (center, age, size) in game.splashes() {
            for index in 0..11 {
                let angle = index as f32 * std::f32::consts::TAU / 11.0;
                let radius = age * size * (13.0 + (index % 4) as f32 * 4.0);
                self.disk(
                    center.x + angle.cos() * radius,
                    center.y + angle.sin() * radius,
                    size * (2.2 * (1.0 - age) + 0.6),
                    white,
                    opacity * (1.0 - age),
                    visible,
                );
            }
        }
    }

    fn decoration(
        &mut self,
        sprite: &[u32],
        left: i32,
        top: i32,
        lean: f32,
        visible: &impl Fn(i32, i32) -> bool,
    ) {
        for (row, pixels) in sprite.chunks_exact(seasonal::WIDTH).enumerate() {
            let y = top + row as i32;
            if y < 0 || y >= self.height {
                continue;
            }
            let shift = ((1.0 - row as f32 / seasonal::HEIGHT as f32) * lean).round() as i32;
            for (col, &color) in pixels.iter().enumerate() {
                let x = left + col as i32 + shift;
                if color == 0 || x < 0 || x >= self.width || !visible(x, y) {
                    continue;
                }
                let index = (y * self.width + x) as usize;
                self.output[index] = seasonal::over(color, self.output[index]);
            }
        }
    }

    fn dot(&mut self, x: i32, y: i32, rgb: u32, alpha: f32) {
        if x < 0 || y < 0 || x >= self.width || y >= self.height {
            return;
        }
        let pixel = &mut self.output[(y * self.width + x) as usize];
        let a = (alpha * 255.0) as u32;
        if a >= *pixel >> 24 {
            let b = (rgb & 255) * a / 255;
            let g = ((rgb >> 8) & 255) * a / 255;
            let r = ((rgb >> 16) & 255) * a / 255;
            *pixel = (a << 24) | (r << 16) | (g << 8) | b;
        }
    }

    fn pile(
        &mut self,
        pile: &Pile,
        mode: usize,
        color: u32,
        opacity: f32,
        visible: &impl Fn(i32, i32) -> bool,
    ) {
        let end = (pile.edge.x + pile.edge.width) as i32;
        let y = pile.edge.y as i32;
        let spacing = pile.edge.spacing();
        let height = |column: isize| pile.snow.get(column as usize).copied().unwrap_or(0.0);
        let sample = |column| {
            if mode == SNOW && pile.edge.window.is_some() {
                height(column) * 0.50
                    + (height(column - 1) + height(column + 1)) * 0.19
                    + (height(column - 2) + height(column + 2)) * 0.06
            } else if mode == SNOW {
                height(column) * 0.76 + (height(column - 1) + height(column + 1)) * 0.12
            } else {
                height(column)
            }
        };
        for x in (pile.edge.x as i32).max(0)..end.min(self.width) {
            if !pile.accepts(x as f32) || !visible(x, y - 1) {
                continue;
            }
            let position = (x as f32 - pile.edge.x + 0.5) / spacing - 0.5;
            let index = position.floor() as isize;
            let first = sample(index);
            let second = sample(index + 1);
            let t = position - position.floor();
            let blend = t * t * (3.0 - 2.0 * t);
            let edge = (((x as f32 - pile.edge.x + 0.5).min(end as f32 - x as f32 - 0.5)) / 9.0)
                .clamp(0.0, 1.0);
            let column = x - pile.edge.x as i32;
            let depth = (first + (second - first) * blend) * edge * edge * (3.0 - 2.0 * edge);
            if depth < 0.10 {
                continue;
            }
            let slope_light = ((second - first) / spacing * 0.23).clamp(-0.15, 0.15);
            for row in 0..depth.ceil() as i32 {
                let below_surface = depth - row as f32;
                let rgb = if mode == SNOW {
                    let grain = below_surface > 1.4
                        && ((column.wrapping_mul(43) ^ row.wrapping_mul(71)) & 31) == 0;
                    let shade =
                        (below_surface / 11.0 + slope_light + if grain { 0.09 } else { 0.0 })
                            .clamp(0.0, 1.0);
                    let r = (253.0 - shade * 31.0) as u32;
                    let g = (254.0 - shade * 24.0) as u32;
                    let b = (255.0 - shade * 15.0) as u32;
                    (r << 16) | (g << 8) | b
                } else {
                    color
                };
                self.dot(x, y - 1 - row, rgb, opacity * 0.96 * below_surface.min(1.0));
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    mode: String,
    #[serde(default)]
    holiday: String,
    #[serde(default)]
    tree_style: String,
    #[serde(default)]
    seasonal_auto: bool,
    #[serde(default = "yes")]
    fireworks: bool,
    #[serde(default)]
    snowballs: bool,
    intensity: u8,
    opacity: u8,
    accumulate: bool,
    window_snow: bool,
    #[serde(default)]
    wallpaper_snow: bool,
    #[serde(default)]
    selection_snow: bool,
    melt: bool,
    cursor: bool,
    behind_windows: bool,
    full_screen: bool,
    screenshots: bool,
    max_performance: bool,
    taskbar: bool,
}

fn yes() -> bool {
    true
}

impl Settings {
    fn mode(&self) -> usize {
        match self.mode.as_str() {
            "leaves" => 1,
            "rain" => RAIN,
            "blossom" => 3,
            "mixed" => MIXED,
            _ => 0,
        }
    }

    fn holiday(&self, local_date: &SYSTEMTIME) -> usize {
        if self.mode != "snow" {
            return 0;
        }
        let holiday = match self.holiday.as_str() {
            "newYear" => seasonal::NEW_YEAR,
            "halloween" => seasonal::HALLOWEEN,
            _ => 0,
        };
        seasonal::holiday_for_date(
            holiday,
            self.seasonal_auto,
            local_date.wMonth.into(),
            local_date.wDay.into(),
        )
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Command {
    Settings { settings: Settings },
    TreeArt { png: String },
    Clear,
}

#[derive(Default)]
struct Snapshot {
    windows: Vec<VisibleWindow>,
    full_screen: Option<Rect>,
    pointer: Option<POINT>,
    snow_pointer: Option<POINT>,
    local_date: SYSTEMTIME,
    desktop: bool,
    throw_at: Option<(u64, POINT)>,
    selection: Option<Rect>,
    fir: Option<Vec<u32>>,
}

pub fn run() -> io::Result<()> {
    unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    let instance = unsafe { GetModuleHandleW(null()) };
    let class = WNDCLASSW {
        hInstance: instance,
        lpfnWndProc: Some(wnd_proc),
        lpszClassName: CLASS.as_ptr(),
        ..Default::default()
    };
    if unsafe { RegisterClassW(&class) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            if let Ok(command) = serde_json::from_str::<Command>(&line) {
                if sender.send(command).is_err() {
                    break;
                }
            }
        }
    });

    let mut screens = displays();
    let mut surfaces = screens
        .iter()
        .map(|display| Surface::new(*display, instance))
        .collect::<io::Result<Vec<_>>>()?;
    if surfaces.is_empty() {
        return Err(io::Error::other("No desktop display"));
    }
    println!("ready");
    io::stdout().flush()?;
    let mut settings: Option<Settings> = None;
    let mut snapshot = Snapshot::default();
    let mut next_windows = Instant::now();
    let mut next_moving_window = next_windows;
    let mut next_displays = next_windows + Duration::from_secs(2);
    let mut last_cursor = POINT::default();
    let mut last_motion = next_windows;
    let mut previous_foreground = null_mut();
    let mut was_down = false;
    let mut selection_origin: Option<POINT> = None;
    let mut throw_serial = 0;
    loop {
        match receiver.recv_timeout(Duration::from_millis(if settings.is_some() {
            4
        } else {
            200
        })) {
            Ok(Command::Settings { settings: incoming }) => {
                if !incoming.snowballs
                    && settings.as_ref().is_some_and(|previous| previous.snowballs)
                {
                    snapshot.throw_at = None;
                    for surface in &mut surfaces {
                        surface.game = snowballs::Game::default();
                    }
                }
                settings = Some(incoming);
                next_windows = Instant::now();
            }
            Ok(Command::TreeArt { png }) => {
                snapshot.fir = STANDARD
                    .decode(png)
                    .ok()
                    .and_then(|bytes| seasonal::fit_png(&bytes, seasonal::WIDTH, seasonal::HEIGHT));
            }
            Ok(Command::Clear) => surfaces
                .iter_mut()
                .for_each(|surface| surface.engine.clear_piles()),
            Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(()),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        unsafe {
            let mut msg = MSG::default();
            while PeekMessageW(&mut msg, null_mut(), 0, 0, PM_REMOVE) != 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
        let Some(settings) = &settings else {
            continue;
        };
        let now = Instant::now();
        let needs_desktop = settings.snowballs
            || settings.wallpaper_snow
            || settings.selection_snow
            || settings.seasonal_auto
            || settings.holiday == "newYear"
            || settings.holiday == "halloween";
        if needs_desktop {
            let foreground = unsafe { GetForegroundWindow() };
            if foreground != previous_foreground || now >= next_windows {
                let changed = foreground != previous_foreground;
                previous_foreground = foreground;
                let desktop = unsafe { is_desktop_window(foreground) };
                let shell_transition =
                    foreground.is_null() || unsafe { is_taskbar_window(foreground) };
                snapshot.desktop = desktop || (shell_transition && visible_windows().is_empty());
                if changed {
                    next_windows = now;
                }
            }
        } else {
            previous_foreground = null_mut();
            snapshot.desktop = false;
        }

        snapshot.pointer = None;
        snapshot.snow_pointer = None;
        let uses_desktop_input =
            settings.snowballs || (snapshot.desktop && settings.selection_snow);
        if settings.cursor || uses_desktop_input {
            let mut cursor = POINT::default();
            if unsafe { GetCursorPos(&mut cursor) } != 0 {
                if settings.cursor {
                    snapshot.snow_pointer = Some(cursor);
                }
                if cursor.x != last_cursor.x || cursor.y != last_cursor.y {
                    last_cursor = cursor;
                    last_motion = now;
                }
                if settings.cursor && now - last_motion <= Duration::from_millis(240) {
                    snapshot.pointer = Some(cursor);
                }
                if uses_desktop_input {
                    let down = unsafe { GetAsyncKeyState(VK_LBUTTON.into()) } < 0;
                    if down && !was_down {
                        let control = unsafe { GetAsyncKeyState(VK_CONTROL.into()) } < 0;
                        let under = unsafe { GetAncestor(WindowFromPoint(cursor), GA_ROOT) };
                        if unsafe { is_desktop_window(under) } {
                            if control && settings.snowballs {
                                throw_serial += 1;
                                snapshot.throw_at = Some((throw_serial, cursor));
                            } else if !control && snapshot.desktop && settings.selection_snow {
                                selection_origin = Some(cursor);
                            }
                        }
                    }
                    if !down {
                        selection_origin = None;
                    }
                    was_down = down;
                    snapshot.selection = selection_origin
                        .map(|origin| Rect {
                            x: origin.x.min(cursor.x),
                            y: origin.y.min(cursor.y),
                            w: (cursor.x - origin.x).abs(),
                            h: (cursor.y - origin.y).abs(),
                        })
                        .filter(|rect| rect.w > 16 && rect.h > 16);
                }
            }
        }
        if !uses_desktop_input {
            was_down = false;
            selection_origin = None;
            snapshot.selection = None;
            snapshot.throw_at = None;
        }
        if now >= next_displays {
            next_displays = now + Duration::from_secs(2);
            let found = displays();
            if found != screens {
                surfaces.retain(|surface| found.contains(&surface.display));
                for display in found.iter().filter(|display| !screens.contains(display)) {
                    if let Ok(surface) = Surface::new(*display, instance) {
                        surfaces.push(surface);
                    }
                }
                screens = found;
                next_windows = now;
            }
        }
        if now >= next_windows {
            next_windows = now
                + Duration::from_millis(
                    if settings.holiday != "none" || settings.snowballs || settings.window_snow {
                        95
                    } else {
                        220
                    },
                );
            if settings.seasonal_auto {
                unsafe { GetLocalTime(&mut snapshot.local_date) };
            }
            snapshot.windows = if settings.behind_windows || settings.window_snow || needs_desktop {
                visible_windows()
            } else {
                Vec::new()
            };
            snapshot.full_screen = if settings.full_screen {
                None
            } else {
                full_screen_bounds()
            };
            for surface in &mut surfaces {
                surface.update_ledges(&snapshot, settings);
                surface.update_taskbar(settings.taskbar);
            }
            next_moving_window = now + Duration::from_millis(12);
        } else if settings.window_snow && !settings.behind_windows && now >= next_moving_window {
            next_moving_window = now + Duration::from_millis(12);
            if refresh_window_position(&mut snapshot.windows, moving_or_active_window()) {
                for surface in &mut surfaces {
                    surface.update_ledges(&snapshot, settings);
                }
            }
        }
        let pixel_budget = 168_000_000.0 / surfaces.len().max(1) as f32;
        for surface in &mut surfaces {
            surface.draw(settings, &snapshot, now, pixel_budget);
        }
    }
}
