use std::path::PathBuf;

pub const DEFAULT_CACHE_LIMIT_MB: u64 = 500;

pub fn get_settings_path() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    if let Some(appdata) = std::env::var_os("APPDATA") {
        return Some(
            PathBuf::from(appdata)
                .join("com.corvych.zvuk-desktop")
                .join("app_settings.json"),
        );
    }
    #[cfg(target_os = "macos")]
    if let Some(home) = std::env::var_os("HOME") {
        return Some(
            PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("com.corvych.zvuk-desktop")
                .join("app_settings.json"),
        );
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    if let Some(config) = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
    {
        return Some(
            config
                .join("com.corvych.zvuk-desktop")
                .join("app_settings.json"),
        );
    }
    Some(PathBuf::from("app_settings.json"))
}

pub fn get_saved_cache_limit_mb() -> u64 {
    if let Some(path) = get_settings_path() {
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(mb) = val.get("cache_limit_mb").and_then(|v| v.as_u64()) {
                    if (100..=4096).contains(&mb) {
                        return mb;
                    }
                }
            }
        }
    }
    DEFAULT_CACHE_LIMIT_MB
}

#[cfg(target_os = "windows")]
pub fn apply_cache_browser_args() {
    let cache_limit_mb = get_saved_cache_limit_mb();
    let cache_limit_bytes = cache_limit_mb * 1024 * 1024;
    let js_heap_mb = cache_limit_mb.clamp(256, 512);
    let extra_args = format!(
        "--disk-cache-size={} --media-cache-size={} --js-flags=--max-old-space-size={} --disable-features=AudioServiceOutOfProcess",
        cache_limit_bytes, cache_limit_bytes, js_heap_mb
    );

    let combined = match std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") {
        Ok(existing) if !existing.trim().is_empty() => {
            let mut result = existing.trim().to_string();
            if !result.contains("--disk-cache-size") {
                result.push(' ');
                result.push_str(&format!(
                    "--disk-cache-size={} --media-cache-size={} --js-flags=--max-old-space-size={}",
                    cache_limit_bytes, cache_limit_bytes, js_heap_mb
                ));
            }
            if !result.contains("AudioServiceOutOfProcess") {
                result.push_str(" --disable-features=AudioServiceOutOfProcess");
            }
            result
        }
        _ => extra_args,
    };
    std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", combined);
}

#[cfg(not(target_os = "windows"))]
pub fn apply_cache_browser_args() {}

#[tauri::command]
pub fn get_cache_limit_mb() -> u64 {
    get_saved_cache_limit_mb()
}

#[tauri::command]
pub fn set_cache_limit_mb(limit_mb: u64) -> Result<(), String> {
    if !(100..=4096).contains(&limit_mb) {
        return Err("Лимит кэша должен быть в диапазоне от 100 до 4096 МБ".into());
    }

    if let Some(path) = get_settings_path() {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }

        let mut settings = serde_json::json!({});
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                if val.is_object() {
                    settings = val;
                }
            }
        }

        settings["cache_limit_mb"] = serde_json::json!(limit_mb);

        std::fs::write(&path, settings.to_string())
            .map_err(|e| format!("Не удалось сохранить настройки кэша: {}", e))?;
    }

    Ok(())
}

pub fn get_saved_discord_settings() -> crate::discord_rpc::DiscordRpcSettings {
    if let Some(path) = get_settings_path() {
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(rpc_val) = val.get("discord_rpc") {
                    if let Ok(mut parsed) = serde_json::from_value::<crate::discord_rpc::DiscordRpcSettings>(rpc_val.clone()) {
                        if parsed.client_id == "1084179647874474125" || parsed.client_id == "1556060308911689789" {
                            parsed.client_id = String::new();
                        }
                        return parsed;
                    }
                }
            }
        }
    }
    crate::discord_rpc::DiscordRpcSettings::default()
}

pub fn save_discord_settings_to_file(rpc_settings: &crate::discord_rpc::DiscordRpcSettings) -> Result<(), String> {
    if let Some(path) = get_settings_path() {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }

        let mut settings = serde_json::json!({});
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                if val.is_object() {
                    settings = val;
                }
            }
        }

        settings["discord_rpc"] = serde_json::to_value(rpc_settings).unwrap_or_default();

        std::fs::write(&path, settings.to_string())
            .map_err(|e| format!("Не удалось сохранить настройки Discord RPC: {}", e))?;
    }
    Ok(())
}

pub fn get_background_service_enabled() -> bool {
    if cfg!(debug_assertions) {
        return false;
    }
    if let Some(path) = get_settings_path() {
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(enabled) = val.get("background_service_enabled").and_then(|v| v.as_bool()) {
                    return enabled;
                }
            }
        }
    }
    false
}

pub fn set_background_service_enabled_in_file(enabled: bool) -> Result<(), String> {
    if let Some(path) = get_settings_path() {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }

        let mut settings = serde_json::json!({});
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                if val.is_object() {
                    settings = val;
                }
            }
        }

        settings["background_service_enabled"] = serde_json::json!(enabled);

        std::fs::write(&path, settings.to_string())
            .map_err(|e| format!("Не удалось сохранить настройки фонового сервиса: {}", e))?;
    }
    Ok(())
}

pub fn get_saved_mini_shortcut() -> String {
    if let Some(path) = get_settings_path() {
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(shortcut) = val.get("mini_player_shortcut").and_then(|v| v.as_str()) {
                    let trimmed = shortcut.trim();
                    if !trimmed.is_empty() {
                        return trimmed.to_string();
                    }
                }
            }
        }
    }
    "Alt+Backquote".to_string()
}

pub fn save_mini_shortcut_to_file(shortcut: &str) {
    if let Some(path) = get_settings_path() {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }

        let mut settings = serde_json::json!({});
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                if val.is_object() {
                    settings = val;
                }
            }
        }

        settings["mini_player_shortcut"] = serde_json::json!(shortcut);
        let _ = std::fs::write(&path, settings.to_string());
    }
}

pub fn get_mini_player_enabled() -> bool {
    if let Some(path) = get_settings_path() {
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                if let Some(enabled) = val.get("mini_player_enabled").and_then(|v| v.as_bool()) {
                    return enabled;
                }
            }
        }
    }
    true
}

pub fn save_mini_player_enabled_to_file(enabled: bool) {
    if let Some(path) = get_settings_path() {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }

        let mut settings = serde_json::json!({});
        if let Ok(content) = std::fs::read_to_string(&path) {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                if val.is_object() {
                    settings = val;
                }
            }
        }

        settings["mini_player_enabled"] = serde_json::json!(enabled);
        let _ = std::fs::write(&path, settings.to_string());
    }
}
