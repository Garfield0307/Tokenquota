use serde_json::Value;

#[derive(Clone, Copy, Debug)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub primary: bool,
}

#[derive(Clone, Copy, Debug)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub maximized: bool,
}

pub const FLOATING_WIDTH: f64 = 96.0;
pub const FLOATING_MIN_HEIGHT: f64 = 36.0;
pub const FLOATING_MAX_HEIGHT: f64 = 600.0;
const FLOATING_MARGIN: f64 = 24.0;

pub const MAIN_MIN_WIDTH: f64 = 1024.0;
pub const MAIN_MIN_HEIGHT: f64 = 700.0;
pub const MAIN_DEFAULT_WIDTH: f64 = 1280.0;
pub const MAIN_DEFAULT_HEIGHT: f64 = 800.0;

#[cfg(windows)]
pub fn monitor_areas() -> Vec<Area> {
    use std::cell::RefCell;
    use windows::Win32::Foundation::{LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO,
    };
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};

    thread_local! {
        static AREAS: RefCell<Vec<Area>> = const { RefCell::new(Vec::new()) };
    }

    unsafe extern "system" fn enum_proc(
        monitor: HMONITOR,
        _hdc: HDC,
        _rect: *mut RECT,
        _data: LPARAM,
    ) -> windows::core::BOOL {
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(monitor, &mut info).as_bool() {
            let mut dpi_x = 96u32;
            let mut dpi_y = 96u32;
            let _ = GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y);
            let scale = if dpi_x > 0 { dpi_x as f64 / 96.0 } else { 1.0 };
            let work = info.rcWork;
            let area = Area {
                x: work.left as f64 / scale,
                y: work.top as f64 / scale,
                width: (work.right - work.left) as f64 / scale,
                height: (work.bottom - work.top) as f64 / scale,
                primary: (info.dwFlags & 1) != 0,
            };
            AREAS.with(|areas| areas.borrow_mut().push(area));
        }
        windows::core::BOOL(1)
    }

    AREAS.with(|areas| areas.borrow_mut().clear());
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(enum_proc), LPARAM(0));
    }
    AREAS.with(|areas| areas.borrow().clone())
}

#[cfg(not(windows))]
pub fn monitor_areas() -> Vec<Area> {
    vec![Area {
        x: 0.0,
        y: 0.0,
        width: 1920.0,
        height: 1080.0,
        primary: true,
    }]
}

fn primary_area(areas: &[Area]) -> Option<Area> {
    areas
        .iter()
        .find(|area| area.primary)
        .or_else(|| areas.first())
        .copied()
}

fn intersection(rect_x: f64, rect_y: f64, rect_w: f64, rect_h: f64, area: &Area) -> f64 {
    let width = (rect_x + rect_w).min(area.x + area.width) - rect_x.max(area.x);
    let height = (rect_y + rect_h).min(area.y + area.height) - rect_y.max(area.y);
    if width <= 0.0 || height <= 0.0 {
        0.0
    } else {
        width * height
    }
}

fn best_area(areas: &[Area], x: f64, y: f64, width: f64, height: f64) -> Option<Area> {
    let mut target: Option<Area> = None;
    let mut best = 0.0;
    for area in areas {
        let overlap = intersection(x, y, width, height, area);
        if overlap > best {
            best = overlap;
            target = Some(*area);
        }
    }
    target
}

pub fn default_floating_position(areas: &[Area], height: f64) -> (f64, f64) {
    let Some(area) = primary_area(areas) else {
        return (0.0, 0.0);
    };
    (
        (area.x + area.width - FLOATING_WIDTH - FLOATING_MARGIN).round(),
        (area.y + area.height - height - FLOATING_MARGIN).round(),
    )
}

pub fn validate_floating_position(
    position: Option<(f64, f64)>,
    areas: &[Area],
    height: f64,
) -> (f64, f64) {
    let safe_height = height.clamp(FLOATING_MIN_HEIGHT, FLOATING_MAX_HEIGHT);
    let Some((x, y)) = position else {
        return default_floating_position(areas, safe_height);
    };
    let Some(area) = best_area(areas, x, y, FLOATING_WIDTH, safe_height) else {
        return default_floating_position(areas, safe_height);
    };
    let max_x = area.x + (area.width - FLOATING_WIDTH).max(0.0);
    let max_y = area.y + (area.height - safe_height).max(0.0);
    (
        x.round().clamp(area.x, max_x),
        y.round().clamp(area.y, max_y),
    )
}

fn usable_area(area: Area, frame_width: f64, frame_height: f64) -> Area {
    Area {
        x: area.x,
        y: area.y,
        width: (area.width - frame_width.max(0.0)).max(1.0),
        height: (area.height - frame_height.max(0.0)).max(1.0),
        primary: area.primary,
    }
}

fn usable_areas(areas: &[Area], frame_width: f64, frame_height: f64) -> Vec<Area> {
    areas
        .iter()
        .map(|area| usable_area(*area, frame_width, frame_height))
        .collect()
}

pub fn main_min_size(areas: &[Area], frame_width: f64, frame_height: f64) -> (f64, f64) {
    let Some(area) = primary_area(areas).map(|item| usable_area(item, frame_width, frame_height)) else {
        return (MAIN_MIN_WIDTH, MAIN_MIN_HEIGHT);
    };
    (
        MAIN_MIN_WIDTH.min(area.width),
        MAIN_MIN_HEIGHT.min(area.height),
    )
}

pub fn validate_main_bounds(
    saved: Option<Bounds>,
    areas: &[Area],
    frame_width: f64,
    frame_height: f64,
) -> Bounds {
    let usable = usable_areas(areas, frame_width, frame_height);
    let Some(state) = saved else {
        return default_main_bounds(&usable);
    };
    let width = state.width.max(MAIN_MIN_WIDTH).round();
    let height = state.height.max(MAIN_MIN_HEIGHT).round();
    let Some(target) = best_area(&usable, state.x, state.y, width, height) else {
        return default_main_bounds(&usable);
    };
    let min_width = MAIN_MIN_WIDTH.min(target.width);
    let min_height = MAIN_MIN_HEIGHT.min(target.height);
    let fitted_width = width.min(target.width).max(min_width);
    let fitted_height = height.min(target.height).max(min_height);
    let x = state
        .x
        .round()
        .clamp(target.x, target.x + (target.width - fitted_width).max(0.0));
    let y = state
        .y
        .round()
        .clamp(target.y, target.y + (target.height - fitted_height).max(0.0));
    Bounds {
        x,
        y,
        width: fitted_width,
        height: fitted_height,
        maximized: state.maximized,
    }
}

fn default_main_bounds(areas: &[Area]) -> Bounds {
    let width = MAIN_DEFAULT_WIDTH;
    let height = MAIN_DEFAULT_HEIGHT;
    let Some(area) = primary_area(areas) else {
        return Bounds {
            x: 0.0,
            y: 0.0,
            width,
            height,
            maximized: false,
        };
    };
    let min_width = MAIN_MIN_WIDTH.min(area.width);
    let min_height = MAIN_MIN_HEIGHT.min(area.height);
    let fitted_width = width.min(area.width).max(min_width);
    let fitted_height = height.min(area.height).max(min_height);
    Bounds {
        x: (area.x + (area.width - fitted_width) / 2.0).round(),
        y: (area.y + (area.height - fitted_height) / 2.0).round(),
        width: fitted_width,
        height: fitted_height,
        maximized: false,
    }
}

pub fn parse_main_state(value: &Value) -> Option<Bounds> {
    let x = value.get("x")?.as_f64()?;
    let y = value.get("y")?.as_f64()?;
    let width = value.get("width")?.as_f64()?;
    let height = value.get("height")?.as_f64()?;
    Some(Bounds {
        x,
        y,
        width,
        height,
        maximized: value
            .get("maximized")
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn area(x: f64, y: f64, width: f64, height: f64, primary: bool) -> Area {
        Area {
            x,
            y,
            width,
            height,
            primary,
        }
    }

    #[test]
    fn main_min_size_relaxes_to_work_area() {
        let areas = vec![area(0.0, 0.0, 1440.0, 852.0, true)];
        assert_eq!(main_min_size(&areas, 16.0, 9.0), (1024.0, 700.0));
        let small = vec![area(0.0, 0.0, 960.0, 552.0, true)];
        assert_eq!(main_min_size(&small, 16.0, 9.0), (944.0, 543.0));
    }

    #[test]
    fn default_bounds_fit_small_work_area_without_clipping() {
        let small = vec![area(0.0, 0.0, 960.0, 552.0, true)];
        let bounds = validate_main_bounds(None, &small, 16.0, 9.0);
        assert_eq!(bounds.width, 944.0);
        assert_eq!(bounds.height, 543.0);
        assert_eq!(bounds.x, 0.0);
        assert_eq!(bounds.y, 0.0);
        assert!(!bounds.maximized);
    }

    #[test]
    fn default_bounds_center_on_normal_work_area() {
        let normal = vec![area(0.0, 0.0, 1440.0, 852.0, true)];
        let bounds = validate_main_bounds(None, &normal, 16.0, 9.0);
        assert_eq!(bounds.width, MAIN_DEFAULT_WIDTH);
        assert_eq!(bounds.height, MAIN_DEFAULT_HEIGHT);
        assert_eq!(bounds.x, 72.0);
        assert_eq!(bounds.y, 22.0);
    }

    #[test]
    fn saved_bounds_clamp_to_usable_area() {
        let areas = vec![area(0.0, 0.0, 1440.0, 852.0, true)];
        let saved = Bounds {
            x: -50.0,
            y: -50.0,
            width: 2000.0,
            height: 1500.0,
            maximized: false,
        };
        let bounds = validate_main_bounds(Some(saved), &areas, 16.0, 9.0);
        assert_eq!(bounds.width, 1424.0);
        assert_eq!(bounds.height, 843.0);
        assert_eq!(bounds.x, 0.0);
        assert_eq!(bounds.y, 0.0);
    }

    #[test]
    fn saved_bounds_small_window_keeps_minimum_when_area_allows() {
        let areas = vec![area(0.0, 0.0, 1440.0, 852.0, true)];
        let saved = Bounds {
            x: 200.0,
            y: 120.0,
            width: 500.0,
            height: 400.0,
            maximized: true,
        };
        let bounds = validate_main_bounds(Some(saved), &areas, 16.0, 9.0);
        assert_eq!(bounds.width, 1024.0);
        assert_eq!(bounds.height, 700.0);
        assert!(bounds.maximized);
    }

    #[test]
    fn saved_bounds_fully_offscreen_fall_back_to_default() {
        let areas = vec![area(0.0, 0.0, 1440.0, 852.0, true)];
        let saved = Bounds {
            x: 5000.0,
            y: 5000.0,
            width: 1280.0,
            height: 800.0,
            maximized: false,
        };
        let bounds = validate_main_bounds(Some(saved), &areas, 16.0, 9.0);
        assert_eq!(bounds.x, 72.0);
        assert_eq!(bounds.y, 22.0);
    }

    #[test]
    fn floating_default_and_clamp_behave() {
        let areas = vec![area(0.0, 0.0, 1440.0, 852.0, true)];
        assert_eq!(default_floating_position(&areas, 36.0), (1320.0, 792.0));
        assert_eq!(
            validate_floating_position(Some((2000.0, 2000.0)), &areas, 36.0),
            (1320.0, 792.0)
        );
        assert_eq!(
            validate_floating_position(Some((-10.0, -10.0)), &areas, 36.0),
            (0.0, 0.0)
        );
        assert_eq!(
            validate_floating_position(Some((500.0, 300.0)), &areas, 47.0),
            (500.0, 300.0)
        );
    }
}
