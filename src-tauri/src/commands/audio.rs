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
    crossfade_ms: Option<u64>,
    state: State<'_, AppState>,
) {
    state.audio_engine.play_with_crossfade(
        url,
        quality,
        volume,
        muted,
        start_paused,
        crossfade_ms.unwrap_or(0),
        state.api_client.clone(),
    );
}

#[tauri::command]
pub fn native_audio_prefetch(url: String, quality: String, state: State<'_, AppState>) {
    state
        .audio_engine
        .prefetch(url, quality, state.api_client.clone());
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
