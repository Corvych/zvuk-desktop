use crate::error::AppError;
use crate::models::{Album, ArtistDetail, ArtistPopularTracksPage, ArtistReleasesPage, StreamInfo, Track};
use crate::state::AppState;
use tauri::State;

/// Get metadata for a specific track.
#[tauri::command]
pub async fn get_track(
    id: i64,
    state: State<'_, AppState>,
) -> Result<Track, AppError> {
    state.api_client.get_track(id).await
}

/// Batch fetch multiple tracks by IDs.
#[tauri::command]
pub async fn get_tracks_by_ids(
    ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Vec<Track>, AppError> {
    state.api_client.get_tracks_by_ids(&ids).await
}

/// Get album metadata and tracks by ID.
#[tauri::command]
pub async fn get_album(
    id: i64,
    state: State<'_, AppState>,
) -> Result<Album, AppError> {
    state.api_client.get_album(id).await
}

/// Get artist metadata, popular tracks, and releases by ID.
#[tauri::command]
pub async fn get_artist(
    id: i64,
    state: State<'_, AppState>,
) -> Result<ArtistDetail, AppError> {
    state.api_client.get_artist(id).await
}

/// Get paginated artist releases with cursor.
#[tauri::command]
pub async fn get_artist_releases(
    id: i64,
    cursor: Option<String>,
    limit: Option<u32>,
    state: State<'_, AppState>,
) -> Result<ArtistReleasesPage, AppError> {
    state.api_client.get_artist_releases(id, cursor, limit).await
}

/// Get paginated artist popular tracks with cursor.
#[tauri::command]
pub async fn get_artist_popular_tracks(
    id: i64,
    cursor: Option<String>,
    limit: Option<u32>,
    state: State<'_, AppState>,
) -> Result<ArtistPopularTracksPage, AppError> {
    state.api_client.get_artist_popular_tracks(id, cursor, limit).await
}

/// Resolve the stream URL for a track.
/// Quality can be: "low", "mid", "high", "flac"
#[tauri::command]
pub async fn get_stream_url(
    id: i64,
    quality: String,
    force_refresh: Option<bool>,
    state: State<'_, AppState>,
) -> Result<StreamInfo, AppError> {
    state
        .api_client
        .get_stream_url_with_refresh(id, &quality, force_refresh.unwrap_or(false))
        .await
}

/// Prefetch and warm stream URL cache in background before track end.
#[tauri::command]
pub async fn prefetch_stream_url(
    id: i64,
    quality: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let _ = state.api_client.prefetch_stream_url(id, &quality).await?;
    Ok(())
}

/// Enable or release macOS user-idle sleep prevention while audio plays.
#[tauri::command]
pub fn set_playback_power_assertion(active: bool) -> bool {
    crate::power_assertion::set_playback_active(active)
}

/// Probe exact stream codec/bitrate/sample rate metadata in the background.
#[tauri::command]
pub async fn probe_stream_url(
    url: String,
    state: State<'_, AppState>,
) -> Result<crate::models::StreamMetadata, AppError> {
    Ok(state.api_client.probe_stream_url(&url).await)
}

/// Get lyrics and synced subtitles for a track.
#[tauri::command]
pub async fn get_lyrics(
    id: i64,
    state: State<'_, AppState>,
) -> Result<Option<crate::models::LyricsInfo>, AppError> {
    state.api_client.get_lyrics(id).await
}

/// Fetch HLS AES-128 key via authenticated backend.
#[tauri::command]
pub async fn fetch_audio_key(
    url: String,
    encrypted_key: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<u8>, AppError> {
    state.api_client.fetch_audio_key(&url, encrypted_key.as_deref()).await
}

/// Proxy GET request to external services (e.g. NetEase lyrics) to bypass CORS.
#[tauri::command]
pub async fn fetch_proxy(
    url: String,
    headers: Option<std::collections::HashMap<String, String>>,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    state.api_client.fetch_proxy(&url, headers).await
}

/// Proxy GET request for remote cover artwork bytes to bypass CORS for canvas color extraction.
#[tauri::command]
pub async fn fetch_image_bytes(
    url: String,
    state: State<'_, AppState>,
) -> Result<Vec<u8>, AppError> {
    state.api_client.fetch_image_bytes(&url).await
}

/// Resolve redirect links (e.g. share.zvuk.com or onelink short links)
#[tauri::command]
pub async fn resolve_redirect(
    url: String,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    state.api_client.resolve_redirect(&url).await
}

/// Write frontend audio playback diagnostic message to stream_debug.log.
#[tauri::command]
pub fn log_playback_debug(message: String) {
    crate::api_client::ZvukApiClient::stream_debug_log(&format!("[FRONTEND] {}", message));
}



