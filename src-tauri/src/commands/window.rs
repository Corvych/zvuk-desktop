use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

static CURRENT_MINI_SHORTCUT: Mutex<Option<String>> = Mutex::new(None);
static LAST_SAVED_MINI_POS: Mutex<Option<(String, i32, i32)>> = Mutex::new(None);

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
struct MiniMonitorOffset {
    x: i32,
    y: i32,
}

fn mini_pos_file(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    let _ = std::fs::create_dir_all(&dir);
    dir.join("mini_window_positions.json")
}

fn monitor_key(m: &tauri::Monitor) -> String {
    if let Some(name) = m.name() {
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    let pos = m.position();
    let size = m.size();
    format!("{}x{}+{},{}", size.width, size.height, pos.x, pos.y)
}

fn find_monitor_at_point(
    mini: &tauri::WebviewWindow,
    px: i32,
    py: i32,
) -> Option<tauri::Monitor> {
    let monitors = mini.available_monitors().ok()?;
    monitors.into_iter().find(|m| {
        let m_pos = m.position();
        let m_size = m.size();
        px >= m_pos.x
            && px < m_pos.x + m_size.width as i32
            && py >= m_pos.y
            && py < m_pos.y + m_size.height as i32
    })
}

fn target_monitor_for_open(app: &AppHandle, mini: &tauri::WebviewWindow) -> Option<tauri::Monitor> {
    if let Ok(cursor) = app.cursor_position() {
        let cx = cursor.x.round() as i32;
        let cy = cursor.y.round() as i32;
        if let Some(m) = find_monitor_at_point(mini, cx, cy) {
            return Some(m);
        }
    }
    mini.current_monitor()
        .ok()
        .flatten()
        .or_else(|| mini.primary_monitor().ok().flatten())
}

fn load_mini_positions_map(app: &AppHandle) -> HashMap<String, MiniMonitorOffset> {
    let path = mini_pos_file(app);
    let Ok(content) = std::fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str(&content).unwrap_or_default()
}

fn default_position_on_monitor(
    mini: &tauri::WebviewWindow,
    m: &tauri::Monitor,
) -> PhysicalPosition<i32> {
    let m_pos = m.position();
    let m_size = m.size();
    let scale = m.scale_factor();
    let win_size = mini.outer_size().unwrap_or(tauri::PhysicalSize::new(
        (416.0 * scale) as u32,
        (148.0 * scale) as u32,
    ));
    let margin_x = (24.0 * scale) as i32;
    let margin_y = (64.0 * scale) as i32;
    let max_x = m_pos.x + (m_size.width as i32) - (win_size.width as i32);
    let max_y = m_pos.y + (m_size.height as i32) - (win_size.height as i32);
    let x = (max_x - margin_x).clamp(m_pos.x, max_x.max(m_pos.x));
    let y = (max_y - margin_y).clamp(m_pos.y, max_y.max(m_pos.y));
    PhysicalPosition::new(x, y)
}

fn resolve_position_on_monitor(
    app: &AppHandle,
    mini: &tauri::WebviewWindow,
    m: &tauri::Monitor,
) -> PhysicalPosition<i32> {
    let key = monitor_key(m);
    let map = load_mini_positions_map(app);
    if let Some(offset) = map.get(&key) {
        let m_pos = m.position();
        let m_size = m.size();
        let scale = m.scale_factor();
        let win_size = mini.outer_size().unwrap_or(tauri::PhysicalSize::new(
            (416.0 * scale) as u32,
            (148.0 * scale) as u32,
        ));
        let max_x = m_pos.x + (m_size.width as i32) - (win_size.width as i32);
        let max_y = m_pos.y + (m_size.height as i32) - (win_size.height as i32);
        let x = (m_pos.x + offset.x).clamp(m_pos.x, max_x.max(m_pos.x));
        let y = (m_pos.y + offset.y).clamp(m_pos.y, max_y.max(m_pos.y));
        PhysicalPosition::new(x, y)
    } else {
        default_position_on_monitor(mini, m)
    }
}

pub fn save_mini_position(app: &AppHandle, pos: PhysicalPosition<i32>) {
    if pos.x <= -30000 || pos.y <= -30000 {
        return;
    }
    let Some(mini) = app.get_webview_window("mini") else {
        return;
    };
    let win_size = mini
        .outer_size()
        .unwrap_or(tauri::PhysicalSize::new(416, 148));
    let center_x = pos.x + (win_size.width as i32) / 2;
    let center_y = pos.y + (win_size.height as i32) / 2;

    let monitor = find_monitor_at_point(&mini, center_x, center_y)
        .or_else(|| find_monitor_at_point(&mini, pos.x + 40, pos.y + 40))
        .or_else(|| mini.current_monitor().ok().flatten());
    let Some(m) = monitor else {
        return;
    };

    let m_pos = m.position();
    let rel_x = pos.x - m_pos.x;
    let rel_y = pos.y - m_pos.y;
    let key = monitor_key(&m);

    {
        let mut last = LAST_SAVED_MINI_POS.lock().unwrap();
        if last.as_ref() == Some(&(key.clone(), rel_x, rel_y)) {
            return;
        }
        *last = Some((key.clone(), rel_x, rel_y));
    }

    let mut map = load_mini_positions_map(app);
    map.insert(key, MiniMonitorOffset { x: rel_x, y: rel_y });
    let path = mini_pos_file(app);
    if let Ok(json) = serde_json::to_string(&map) {
        let _ = std::fs::write(path, json);
    }
}

fn closest_screen_edge_for(
    mini: &tauri::WebviewWindow,
    pos: PhysicalPosition<i32>,
    m: &tauri::Monitor,
) -> &'static str {
    let Ok(size) = mini.outer_size() else {
        return "bottom";
    };

    let m_pos = m.position();
    let m_size = m.size();

    let d_left = (pos.x - m_pos.x).max(0);
    let d_right = ((m_pos.x + m_size.width as i32) - (pos.x + size.width as i32)).max(0);
    let d_top = (pos.y - m_pos.y).max(0);
    let d_bottom = ((m_pos.y + m_size.height as i32) - (pos.y + size.height as i32)).max(0);

    let min_d = d_left.min(d_right).min(d_top).min(d_bottom);
    if min_d == d_left {
        "left"
    } else if min_d == d_right {
        "right"
    } else if min_d == d_top {
        "top"
    } else {
        "bottom"
    }
}

pub fn toggle_mini_player_impl(app: &AppHandle) {
    if let Some(mini) = app.get_webview_window("mini") {
        let is_visible = mini.is_visible().unwrap_or(false);
        if is_visible {
            if let Ok(pos) = mini.outer_position() {
                save_mini_position(app, pos);
            }
            let _ = mini.emit("mini-player:hidden", ());
            let _ = mini.hide();
        } else {
            if !crate::commands::settings::get_mini_player_enabled() {
                return;
            }
            let edge = if let Some(m) = target_monitor_for_open(app, &mini) {
                let target_pos = resolve_position_on_monitor(app, &mini, &m);
                let _ = mini.set_position(target_pos);
                closest_screen_edge_for(&mini, target_pos, &m)
            } else {
                "bottom"
            };
            #[cfg(target_os = "macos")]
            let _ = mini.set_visible_on_all_workspaces(true);
            let _ = mini.emit("mini-player:opened", edge);
            let _ = mini.show();
            let _ = mini.set_always_on_top(true);
            let _ = mini.set_focus();
        }
    }
}

pub fn register_mini_shortcut(app: &AppHandle, shortcut_str: &str) -> Result<(), String> {
    let trimmed = shortcut_str.trim();
    if trimmed.is_empty() {
        return Err("Сочетание клавиш не может быть пустым".to_string());
    }

    let gs = app.global_shortcut();

    let prev = CURRENT_MINI_SHORTCUT.lock().unwrap().clone();
    if let Some(old) = prev.as_deref() {
        if old == trimmed {
            return Ok(());
        }
        let _ = gs.unregister(old);
    }

    gs.on_shortcut(trimmed, move |app_handle, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            toggle_mini_player_impl(app_handle);
        }
    })
    .map_err(|e| format!("Не удалось зарегистрировать сочетание {}: {}", trimmed, e))?;

    *CURRENT_MINI_SHORTCUT.lock().unwrap() = Some(trimmed.to_string());
    Ok(())
}

pub fn unregister_mini_shortcut(app: &AppHandle) {
    let prev = CURRENT_MINI_SHORTCUT.lock().unwrap().take();
    if let Some(old) = prev.as_deref() {
        let _ = app.global_shortcut().unregister(old);
    }
}

#[tauri::command]
pub async fn set_mini_player_enabled(app: AppHandle, enabled: bool) -> Result<(), String> {
    crate::commands::settings::save_mini_player_enabled_to_file(enabled);
    if enabled {
        let saved_shortcut = crate::commands::settings::get_saved_mini_shortcut();
        register_mini_shortcut(&app, &saved_shortcut)?;
    } else {
        unregister_mini_shortcut(&app);
        if let Some(mini) = app.get_webview_window("mini") {
            if mini.is_visible().unwrap_or(false) {
                if let Ok(pos) = mini.outer_position() {
                    save_mini_position(&app, pos);
                }
                let _ = mini.emit("mini-player:hidden", ());
                let _ = mini.hide();
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn toggle_mini_player(app: AppHandle) {
    toggle_mini_player_impl(&app);
}

#[tauri::command]
pub async fn show_main_window(app: AppHandle) {
    crate::background::reveal_main_window(&app);
}

#[tauri::command]
pub async fn set_mini_player_shortcut(app: AppHandle, shortcut: String) -> Result<(), String> {
    if crate::commands::settings::get_mini_player_enabled() {
        register_mini_shortcut(&app, &shortcut)?;
    }
    crate::commands::settings::save_mini_shortcut_to_file(&shortcut);
    Ok(())
}

#[tauri::command]
pub async fn set_mini_player_style(app: AppHandle, style: String) {
    if let Some(mini) = app.get_webview_window("mini") {
        let (w, h) = match style.as_str() {
            "originos6" => (416.0, 188.0),
            "oneui9" => (416.0, 204.0),
            "m3expressive" => (416.0, 196.0),
            _ => (416.0, 148.0),
        };
        let _ = mini.set_size(tauri::LogicalSize::new(w, h));
    }
}

#[tauri::command]
pub async fn window_minimize(window: tauri::Window) {
    let _ = window.minimize();
}

#[tauri::command]
pub async fn window_toggle_maximize(window: tauri::Window) {
    if let Ok(is_max) = window.is_maximized() {
        if is_max {
            let _ = window.unmaximize();
        } else {
            let _ = window.maximize();
        }
    }
}

#[tauri::command]
pub async fn window_close(window: tauri::Window) {
    let _ = window.close();
}

#[tauri::command]
pub async fn window_start_dragging(window: tauri::Window) {
    let _ = window.start_dragging();
}

#[tauri::command]
pub async fn window_set_title(window: tauri::Window, title: String) {
    let _ = window.set_title(&title);
}

#[tauri::command]
pub async fn update_taskbar_playback(
    is_playing: bool,
    can_prev: bool,
    can_next: bool,
    is_liked: bool,
    can_like: bool,
) {
    #[cfg(windows)]
    crate::taskbar::update_taskbar_playback(is_playing, can_prev, can_next, is_liked, can_like);
    #[cfg(not(windows))]
    let _ = (is_playing, can_prev, can_next, is_liked, can_like);
}

