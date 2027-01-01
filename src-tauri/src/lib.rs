mod api_client;
#[cfg(target_os = "macos")]
mod audio_proxy;
mod audio_engine;
mod audio_session;
mod background;
mod commands;
mod discord_rpc;
mod error;
mod models;
mod power_assertion;
mod sbercast;
mod smtc;
mod state;
mod token_manager;
#[cfg(windows)]
pub mod taskbar;


use state::AppState;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{Emitter, Manager};

pub use commands::settings::apply_cache_browser_args;

static PENDING_TASKBAR_ACTION: Mutex<Option<String>> = Mutex::new(None);
static TASKBAR_LISTENER_READY: AtomicBool = AtomicBool::new(false);
static PENDING_DEEP_LINK: Mutex<Option<String>> = Mutex::new(None);
static DEEP_LINK_LISTENER_READY: AtomicBool = AtomicBool::new(false);

fn parse_deep_link_from_args<I: IntoIterator<Item = S>, S: AsRef<str>>(args: I) -> Option<String> {
    for arg in args {
        let trimmed = arg.as_ref().trim().trim_matches('"');
        if trimmed.starts_with("zvuk://")
            || trimmed.starts_with("sberzvuk://")
            || trimmed.starts_with("zvuk-desktop://")
            || trimmed.starts_with("zvukapp://")
            || (trimmed.starts_with("http") && (trimmed.contains("zvuk.com/") || trimmed.contains("onelink.me/")))
        {
            return Some(trimmed.to_string());
        }
    }
    None
}

#[tauri::command]
fn get_cli_args() -> Vec<String> {
    std::env::args().collect()
}

#[tauri::command]
fn take_pending_taskbar_action() -> Option<String> {
    TASKBAR_LISTENER_READY.store(true, Ordering::SeqCst);
    PENDING_TASKBAR_ACTION.lock().unwrap().take()
}

#[tauri::command]
fn take_pending_deep_link() -> Option<String> {
    DEEP_LINK_LISTENER_READY.store(true, Ordering::SeqCst);
    PENDING_DEEP_LINK.lock().unwrap().take()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    commands::settings::apply_cache_browser_args();

    #[cfg(windows)]
    {
        taskbar::set_process_app_user_model_id();
        if let Some(action) = taskbar::parse_taskbar_action_from_args(std::env::args()) {
            *PENDING_TASKBAR_ACTION.lock().unwrap() = Some(action.to_string());
        }
    }

    // Check cold-start arguments for deep links
    if let Some(link) = parse_deep_link_from_args(std::env::args()) {
        log::info!("Detected cold-start deep link in args: {}", link);
        *PENDING_DEEP_LINK.lock().unwrap() = Some(link);
    }

    env_logger::init();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            log::info!("Single instance triggered with args: {:?}", argv);
            if !background::has_background_arg(&argv) {
                background::reveal_main_window(app);
            }
            #[cfg(windows)]
            if let Some(action) = taskbar::parse_taskbar_action_from_args(&argv) {
                if TASKBAR_LISTENER_READY.load(Ordering::SeqCst) {
                    let _ = app.emit("taskbar-action", action);
                } else {
                    *PENDING_TASKBAR_ACTION.lock().unwrap() = Some(action.to_string());
                }
                return;
            }
            let argv_clone = argv.clone();
            if let Some(link) = parse_deep_link_from_args(&argv_clone) {
                log::info!("Single instance detected deep link: {}", link);
                if DEEP_LINK_LISTENER_READY.load(Ordering::SeqCst) {
                    let _ = app.emit("deep-link-received", vec![link]);
                } else {
                    *PENDING_DEEP_LINK.lock().unwrap() = Some(link);
                }
                return;
            }
            let _ = app.emit("deep-link-received", argv);
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&["mini", "sberid-login"])
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        .difference(tauri_plugin_window_state::StateFlags::VISIBLE)
                        .difference(tauri_plugin_window_state::StateFlags::DECORATIONS),
                )
                .build(),
        )
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    if !background::FORCE_QUIT.load(Ordering::SeqCst)
                        && commands::settings::get_background_service_enabled()
                    {
                        api.prevent_close();
                        background::hide_main_to_background(window.app_handle());
                        return;
                    }
                    if let Some(mini) = window.app_handle().get_webview_window("mini") {
                        if mini.is_visible().unwrap_or(false) {
                            if let Ok(pos) = mini.outer_position() {
                                commands::window::save_mini_position(window.app_handle(), pos);
                            }
                        }
                        let _ = mini.close();
                    }
                }
            } else if window.label() == "mini" {
                match event {
                    tauri::WindowEvent::Focused(false) | tauri::WindowEvent::CloseRequested { .. } => {
                        if window.is_visible().unwrap_or(false) {
                            if let Ok(pos) = window.outer_position() {
                                commands::window::save_mini_position(window.app_handle(), pos);
                            }
                        }
                    }
                    _ => {}
                }
            }
        })
        .manage(AppState::new())
        .setup(|app| {
            let start_in_background = !cfg!(debug_assertions)
                && background::has_background_arg(std::env::args())
                && commands::settings::get_background_service_enabled();

            if start_in_background {
                background::IS_BACKGROUND_MODE.store(true, Ordering::SeqCst);
            }

            if let Some(window) = app.get_webview_window("main") {
                if start_in_background {
                    let _ = window.set_skip_taskbar(true);
                    let _ = window.hide();
                } else {
                    let _ = window.set_skip_taskbar(false);
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                #[cfg(not(windows))]
                if let Some(icon) = app.default_window_icon() {
                    let _ = window.set_icon(icon.clone());
                }
                #[cfg(windows)]
                {
                    taskbar::init_taskbar(&window, app.handle().clone());
                    app.state::<state::AppState>()
                        .smtc
                        .init(&window, app.handle().clone());

                    use std::os::windows::process::CommandExt;
                    const CREATE_NO_WINDOW: u32 = 0x08000000;
                    let _ = std::process::Command::new("reg")
                        .creation_flags(CREATE_NO_WINDOW)
                        .args([
                            "add",
                            "HKCU\\Software\\Classes\\AppUserModelId\\com.corvych.zvuk-desktop",
                            "/v",
                            "DisplayName",
                            "/t",
                            "REG_SZ",
                            "/d",
                            "Zvuk Desktop",
                            "/f",
                        ])
                        .spawn();

                    let base_dir = std::env::var("LOCALAPPDATA")
                        .map(std::path::PathBuf::from)
                        .unwrap_or_else(|_| std::env::temp_dir())
                        .join("Zvuk Desktop");
                    let _ = std::fs::create_dir_all(&base_dir);
                    let icon_path = base_dir.join("app_icon.ico");
                    let _ = std::fs::write(&icon_path, include_bytes!("../icons/icon.ico"));
                    if icon_path.exists() {
                        let _ = std::process::Command::new("reg")
                            .creation_flags(CREATE_NO_WINDOW)
                            .args([
                                "add",
                                "HKCU\\Software\\Classes\\AppUserModelId\\com.corvych.zvuk-desktop",
                                "/v",
                                "IconUri",
                                "/t",
                                "REG_SZ",
                                "/d",
                                &icon_path.to_string_lossy(),
                                "/f",
                            ])
                            .spawn();
                        let _ = std::process::Command::new("reg")
                            .creation_flags(CREATE_NO_WINDOW)
                            .args([
                                "add",
                                "HKCU\\Software\\Classes\\AppUserModelId\\com.corvych.zvuk-desktop",
                                "/v",
                                "IconPath",
                                "/t",
                                "REG_SZ",
                                "/d",
                                &icon_path.to_string_lossy(),
                                "/f",
                            ])
                            .spawn();
                    }
                }
            }
            commands::auth::start_global_auth_listener(app.handle().clone());
            #[cfg(target_os = "macos")]
            app.state::<AppState>().api_client.start_audio_proxy();
            if commands::settings::get_mini_player_enabled() {
                let saved_shortcut = commands::settings::get_saved_mini_shortcut();
                if let Err(e) = commands::window::register_mini_shortcut(app.handle(), &saved_shortcut) {
                    log::warn!("Failed to register mini player shortcut ({}): {}", saved_shortcut, e);
                }
            }
            if commands::settings::get_background_service_enabled() {
                background::sync_autostart_on_startup();
                if let Err(e) = background::ensure_tray_icon(app.handle()) {
                    log::warn!("Failed to initialize tray icon: {}", e);
                }
            }
            app.state::<AppState>().audio_engine.set_app_handle(app.handle().clone());
            app.manage(std::sync::Arc::new(sbercast::SberCastManager::new(app.handle().clone())));
            #[cfg(windows)]
            audio_session::windows_audio::set_audio_session_name_async("Zvuk Desktop");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_cli_args,
            take_pending_taskbar_action,
            take_pending_deep_link,
            // Window controls
            commands::window::window_minimize,
            commands::window::window_toggle_maximize,
            commands::window::window_close,
            commands::window::window_start_dragging,
            commands::window::window_set_title,
            commands::window::update_taskbar_playback,
            commands::window::toggle_mini_player,
            commands::window::show_main_window,
            commands::window::set_mini_player_enabled,
            commands::window::set_mini_player_shortcut,
            commands::window::set_mini_player_style,
            // Auth & Sber ID
            commands::auth::login_with_token,
            commands::auth::open_sber_id_login,
            commands::auth::open_browser_login,
            commands::auth::close_sberid_window,
            commands::auth::check_auth_status,
            commands::auth::get_subscription,
            commands::auth::get_user_statistics,
            commands::auth::logout,
            commands::auth::reset_sber_id_session,
            // Tracks & Artists
            commands::tracks::get_track,
            commands::tracks::get_tracks_by_ids,
            commands::tracks::get_album,
            commands::tracks::get_artist,
            commands::tracks::get_artist_releases,
            commands::tracks::get_artist_popular_tracks,
            commands::tracks::get_stream_url,
            commands::tracks::prefetch_stream_url,
            commands::tracks::probe_stream_url,
            commands::tracks::set_playback_power_assertion,
            commands::tracks::get_lyrics,
            commands::tracks::fetch_audio_key,
            commands::tracks::fetch_proxy,
            commands::tracks::fetch_image_bytes,
            commands::tracks::resolve_redirect,
            commands::tracks::log_playback_debug,

            // Search
            commands::search::search,
            commands::search::autocomplete,
            // Playlists
            commands::playlists::get_playlist,
            commands::playlists::get_user_playlists,
            commands::playlists::get_user_short_playlists,
            commands::playlists::add_items_to_playlist,
            commands::playlists::update_playlist,
            commands::playlists::get_editorial_playlists,
            commands::playlists::get_editorial_collections,
            commands::playlists::create_playlist,
            commands::playlists::delete_playlist,
            commands::playlists::add_track_to_playlist,
            commands::playlists::remove_track_from_playlist,
            // Favourites
            commands::favourites::get_liked_tracks,
            commands::favourites::get_liked_track_ids,
            commands::favourites::get_liked_album_ids,
            commands::favourites::get_liked_albums,
            commands::favourites::like_track,
            commands::favourites::unlike_track,
            commands::favourites::like_album,
            commands::favourites::unlike_album,
            commands::favourites::get_liked_artist_ids,
            commands::favourites::like_artist,
            commands::favourites::unlike_artist,
            commands::favourites::get_disliked_track_ids,
            commands::favourites::get_disliked_artist_ids,
            commands::favourites::dislike_track,
            commands::favourites::undislike_track,
            commands::favourites::dislike_artist,
            commands::favourites::undislike_artist,
            // Recommendations / Sound Energy / Personal Wave
            commands::recommendations::get_personal_wave,
            commands::recommendations::get_artist_radio,
            commands::recommendations::get_track_radio,
            commands::recommendations::get_flow,
            commands::recommendations::tune_flow,
            commands::recommendations::get_companion,
            commands::recommendations::get_music_recommendations,
            commands::recommendations::get_listening_history,
            commands::recommendations::get_listening_recent,
            // Settings
            commands::settings::get_cache_limit_mb,
            commands::settings::set_cache_limit_mb,
            // Background Service & Autostart
            background::get_background_service_settings,
            background::set_background_service_enabled,
            background::is_background_mode,
            // Discord RPC
            commands::discord::get_discord_settings,
            commands::discord::set_discord_settings,
            commands::discord::update_discord_activity,
            commands::discord::get_discord_status,
            // Updater
            commands::updater::download_and_install_update,
            // Native Audio Engine (Experimental + DSEE HX)
            commands::audio::native_audio_play,
            commands::audio::native_audio_preload,
            commands::audio::native_audio_fade_out,
            commands::audio::native_audio_pause,
            commands::audio::native_audio_resume,
            commands::audio::native_audio_stop,
            commands::audio::native_audio_seek,
            commands::audio::native_audio_set_volume,
            commands::audio::native_audio_set_dsee,
            commands::audio::native_audio_get_dsee,
            commands::audio::smtc_set_enabled,
            commands::audio::smtc_set_metadata,
            commands::audio::smtc_set_playback_state,
            commands::audio::smtc_set_timeline,
            // SberCast
            commands::sbercast::sbercast_discover_devices,
            commands::sbercast::sbercast_add_manual_device,
            commands::sbercast::sbercast_pair_device,
            commands::sbercast::sbercast_connect_device,
            commands::sbercast::sbercast_disconnect,
            commands::sbercast::sbercast_get_status,
            commands::sbercast::sbercast_get_saved_devices,
            commands::sbercast::sbercast_remove_saved_device,
            commands::sbercast::sbercast_play_deeplink,
            commands::sbercast::sbercast_play_track,
            commands::sbercast::sbercast_play_playlist,
            commands::sbercast::sbercast_play_artist,
            commands::sbercast::sbercast_play_release,
            commands::sbercast::sbercast_media_play,
            commands::sbercast::sbercast_media_pause,
            commands::sbercast::sbercast_media_next,
            commands::sbercast::sbercast_media_prev,
            commands::sbercast::sbercast_media_like,
            commands::sbercast::sbercast_media_dislike,
            commands::sbercast::sbercast_media_shuffle,
            commands::sbercast::sbercast_media_repeat,
            commands::sbercast::sbercast_set_volume,
            commands::sbercast::sbercast_seek,
        ])

        .build(tauri::generate_context!())
        .expect("error while building zvuk-desktop")
        .run(|app_handle, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                if app_handle
                    .get_webview_window("main")
                    .is_some_and(|w| !w.is_visible().unwrap_or(true))
                {
                    background::reveal_main_window(app_handle);
                }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app_handle, event);
        });
}
