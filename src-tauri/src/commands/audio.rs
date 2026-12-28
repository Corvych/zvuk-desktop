use crate::audio_engine::DseeSettings;
use crate::state::AppState;
use tauri::State;

#[tauri::command]
pub fn native_audio_play(
    url: String,
    quality: String,
    volume: f32,
    muted: bool,
    start_paused: bool,
    crossfade_secs: Option<f64>,
    state: State<'_, AppState>,
) {
    state.audio_engine.play(
        url,
        quality,
        volume,
        muted,
        start_paused,
        crossfade_secs,
        state.api_client.clone(),
    );
}

#[tauri::command]
pub fn native_audio_preload(url: String, quality: String, state: State<'_, AppState>) {
    state
        .audio_engine
        .preload(url, quality, state.api_client.clone());
}

#[tauri::command]
pub fn native_audio_fade_out(duration_secs: f64, state: State<'_, AppState>) {
    state.audio_engine.start_fade_out(duration_secs);
}

#[tauri::command]
pub fn native_audio_pause(state: State<'_, AppState>) {
    state.audio_engine.pause();
}

#[tauri::command]
pub fn native_audio_resume(state: State<'_, AppState>) {
    state.audio_engine.resume();
}

#[tauri::command]
pub fn native_audio_stop(state: State<'_, AppState>) {
    state.audio_engine.stop();
}

#[tauri::command]
pub fn native_audio_seek(seconds: f64, state: State<'_, AppState>) {
    state.audio_engine.seek(seconds);
}

#[tauri::command]
pub fn native_audio_set_volume(volume: f32, muted: bool, state: State<'_, AppState>) {
    state.audio_engine.set_volume(volume, muted);
}

#[tauri::command]
pub fn native_audio_set_dsee(settings: DseeSettings, state: State<'_, AppState>) {
    state.audio_engine.set_dsee_settings(settings);
}

#[tauri::command]
pub fn native_audio_get_dsee(state: State<'_, AppState>) -> DseeSettings {
    state.audio_engine.get_dsee_settings()
}

#[tauri::command]
pub fn smtc_set_enabled(enabled: bool, state: State<'_, AppState>) {
    state.smtc.set_enabled(enabled);
}

#[tauri::command]
pub fn smtc_set_metadata(
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    cover_url: Option<String>,
    can_prev: bool,
    can_next: bool,
    state: State<'_, AppState>,
) {
    state
        .smtc
        .set_metadata(title, artist, album, cover_url, can_prev, can_next);
}

#[tauri::command]
pub fn smtc_set_playback_state(is_playing: bool, state: State<'_, AppState>) {
    state.smtc.set_playback_state(is_playing);
}

#[tauri::command]
pub fn smtc_set_timeline(position: f64, duration: f64, state: State<'_, AppState>) {
    state.smtc.set_timeline(position, duration);
}
