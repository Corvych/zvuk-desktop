use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

pub static IS_BACKGROUND_MODE: AtomicBool = AtomicBool::new(false);
pub static FORCE_QUIT: AtomicBool = AtomicBool::new(false);

static TRAY_ICON: Mutex<Option<TrayIcon>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize)]
pub struct BackgroundServiceSettings {
    pub enabled: bool,
    pub is_dev: bool,
}

pub fn has_background_arg<I: IntoIterator<Item = S>, S: AsRef<str>>(args: I) -> bool {
    args.into_iter()
        .any(|arg| arg.as_ref().trim() == "--background")
}

pub fn reveal_main_window(app: &AppHandle) {
    IS_BACKGROUND_MODE.store(false, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_skip_taskbar(false);
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit("app:background-mode", false);
}

pub fn hide_main_to_background(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
        let _ = window.set_skip_taskbar(true);
    }
    let _ = app.emit("app:background-mode", true);
}

#[cfg(windows)]
mod platform_autostart {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_SET_VALUE, REG_SZ,
    };

    const RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    const VALUE_NAME: &str = "ZvukDesktop";

    fn to_wide_null(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    pub fn set_autostart_enabled(enabled: bool) -> Result<(), String> {
        if cfg!(debug_assertions) {
            return Ok(());
        }

        let subkey_w = to_wide_null(RUN_SUBKEY);
        let value_name_w = to_wide_null(VALUE_NAME);
        let mut hkey = HKEY::default();

        let status = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(subkey_w.as_ptr()),
                Some(0),
                KEY_SET_VALUE,
                &mut hkey,
            )
        };
        if status.is_err() {
            return Err(format!("Не удалось открыть ветку автозагрузки Windows: {:?}", status));
        }

        let result = if enabled {
            let exe_path = std::env::current_exe()
                .map_err(|e| format!("Не удалось определить путь к приложению: {}", e))?;
            let command = format!("\"{}\" --background", exe_path.to_string_lossy());
            let data_w = to_wide_null(&command);
            let bytes: &[u8] = unsafe {
                std::slice::from_raw_parts(
                    data_w.as_ptr() as *const u8,
                    data_w.len() * std::mem::size_of::<u16>(),
                )
            };
            let set_status = unsafe {
                RegSetValueExW(
                    hkey,
                    PCWSTR(value_name_w.as_ptr()),
                    Some(0),
                    REG_SZ,
                    Some(bytes),
                )
            };
            if set_status.is_err() {
                Err(format!("Не удалось записать автозапуск в реестр: {:?}", set_status))
            } else {
                Ok(())
            }
        } else {
            let del_status = unsafe { RegDeleteValueW(hkey, PCWSTR(value_name_w.as_ptr())) };
            // ERROR_FILE_NOT_FOUND (2) is fine when already removed
            if del_status.is_err() && del_status.0 != 2 {
                Err(format!("Не удалось удалить автозапуск из реестра: {:?}", del_status))
            } else {
                Ok(())
            }
        };

        unsafe {
            let _ = RegCloseKey(hkey);
        }
        result
    }
}

#[cfg(target_os = "macos")]
mod platform_autostart {
    use std::path::PathBuf;

    const AGENT_LABEL: &str = "com.corvych.zvuk-desktop";

    fn plist_path() -> Result<PathBuf, String> {
        let home = std::env::var_os("HOME")
            .ok_or_else(|| "Не удалось определить домашнюю директорию macOS".to_string())?;
        Ok(PathBuf::from(home)
            .join("Library")
            .join("LaunchAgents")
            .join(format!("{AGENT_LABEL}.plist")))
    }

    fn xml_escape(raw: &str) -> String {
        raw.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
            .replace('\'', "&apos;")
    }

    pub fn set_autostart_enabled(enabled: bool) -> Result<(), String> {
        if cfg!(debug_assertions) {
            return Ok(());
        }

        let path = plist_path()?;
        if enabled {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| format!("Не удалось создать папку LaunchAgents: {}", e))?;
            }
            let exe_path = std::env::current_exe()
                .map_err(|e| format!("Не удалось определить путь к приложению: {}", e))?;
            let exe_escaped = xml_escape(&exe_path.to_string_lossy());
            let plist = format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>{AGENT_LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>{exe_escaped}</string>
        <string>--background</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
</dict>
</plist>
"#
            );
            std::fs::write(&path, plist)
                .map_err(|e| format!("Не удалось записать LaunchAgent автозапуска: {}", e))?;
        } else if path.exists() {
            std::fs::remove_file(&path)
                .map_err(|e| format!("Не удалось удалить LaunchAgent автозапуска: {}", e))?;
        }
        Ok(())
    }
}

#[cfg(all(not(windows), not(target_os = "macos")))]
mod platform_autostart {
    pub fn set_autostart_enabled(_enabled: bool) -> Result<(), String> {
        Ok(())
    }
}

pub fn sync_autostart_on_startup() {
    if cfg!(debug_assertions) {
        return;
    }
    if crate::commands::settings::get_background_service_enabled() {
        if let Err(e) = platform_autostart::set_autostart_enabled(true) {
            log::warn!("Failed to refresh autostart entry: {}", e);
        }
    }
}

pub fn ensure_tray_icon(app: &AppHandle) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Ok(());
    }

    if app.tray_by_id("zvuk-tray").is_some() {
        return Ok(());
    }

    let mut guard = TRAY_ICON.lock().unwrap();
    if guard.is_some() {
        return Ok(());
    }

    let show_item = MenuItem::with_id(app, "tray_show_main", "Открыть Zvuk Desktop", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let mini_item = MenuItem::with_id(app, "tray_toggle_mini", "Мини-плеер", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let separator = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "Выход", true, None::<&str>)
        .map_err(|e| e.to_string())?;

    let menu = Menu::with_items(app, &[&show_item, &mini_item, &separator, &quit_item])
        .map_err(|e| e.to_string())?;

    let mut builder = TrayIconBuilder::with_id("zvuk-tray")
        .menu(&menu)
        .tooltip("Zvuk Desktop")
        .show_menu_on_left_click(false)
        .on_menu_event(|app_handle, event| match event.id().as_ref() {
            "tray_show_main" => {
                reveal_main_window(app_handle);
            }
            "tray_toggle_mini" => {
                crate::commands::window::toggle_mini_player_impl(app_handle);
            }
            "tray_quit" => {
                FORCE_QUIT.store(true, Ordering::SeqCst);
                app_handle.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                reveal_main_window(tray.app_handle());
            }
        });

    let tray_icon = app
        .default_window_icon()
        .cloned()
        .unwrap_or_else(|| tauri::include_image!("icons/32x32.png"));
    builder = builder.icon(tray_icon);

    let tray = builder.build(app).map_err(|e| e.to_string())?;
    let _ = tray.set_visible(true);
    *guard = Some(tray);
    Ok(())
}

pub fn remove_tray_icon(app: &AppHandle) {
    let mut guard = TRAY_ICON.lock().unwrap();
    if let Some(tray) = guard.take() {
        let _ = tray.set_visible(false);
    }
    let _ = app.remove_tray_by_id("zvuk-tray");
}

#[tauri::command]
pub fn get_background_service_settings() -> BackgroundServiceSettings {
    BackgroundServiceSettings {
        enabled: crate::commands::settings::get_background_service_enabled(),
        is_dev: cfg!(debug_assertions),
    }
}

#[tauri::command]
pub fn set_background_service_enabled(
    app: AppHandle,
    enabled: bool,
) -> Result<BackgroundServiceSettings, String> {
    if cfg!(debug_assertions) {
        return Err("Фоновый сервис и автозапуск отключены на dev-профиле".to_string());
    }

    platform_autostart::set_autostart_enabled(enabled)?;
    crate::commands::settings::set_background_service_enabled_in_file(enabled)?;

    if enabled {
        if let Err(e) = ensure_tray_icon(&app) {
            log::warn!("Failed to create tray icon: {}", e);
        }
    } else {
        remove_tray_icon(&app);
    }

    Ok(BackgroundServiceSettings {
        enabled,
        is_dev: false,
    })
}

#[tauri::command]
pub fn is_background_mode() -> bool {
    IS_BACKGROUND_MODE.load(Ordering::SeqCst)
}
