#[cfg(windows)]
mod platform {
    use std::sync::Mutex;
    use tauri::{AppHandle, Emitter, WebviewWindow};
    use windows::core::{factory, Ref, HSTRING};
    use windows::Foundation::{TimeSpan, TypedEventHandler, Uri};
    use windows::Media::{
        MediaPlaybackStatus, MediaPlaybackType, PlaybackPositionChangeRequestedEventArgs,
        SystemMediaTransportControls, SystemMediaTransportControlsButton,
        SystemMediaTransportControlsButtonPressedEventArgs,
        SystemMediaTransportControlsTimelineProperties,
    };
    use windows::Storage::Streams::RandomAccessStreamReference;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::ISystemMediaTransportControlsInterop;

    struct SmtcInner {
        controls: SystemMediaTransportControls,
        enabled: bool,
    }

    // SystemMediaTransportControls is an agile WinRT object.
    unsafe impl Send for SmtcInner {}
    unsafe impl Sync for SmtcInner {}

    pub struct SmtcManager {
        inner: Mutex<Option<SmtcInner>>,
    }

    impl SmtcManager {
        pub fn new() -> Self {
            Self {
                inner: Mutex::new(None),
            }
        }

        /// Initialize Windows SMTC bound to the main window's HWND.
        /// Must be called from the main UI thread during Tauri setup.
        pub fn init(&self, window: &WebviewWindow, app_handle: AppHandle) {
            let hwnd_raw = match window.hwnd() {
                Ok(h) => h,
                Err(e) => {
                    log::error!("[SMTC] Failed to get window HWND: {:?}", e);
                    return;
                }
            };
            let hwnd = HWND(hwnd_raw.0 as *mut _);

            let controls: SystemMediaTransportControls = match unsafe {
                factory::<SystemMediaTransportControls, ISystemMediaTransportControlsInterop>()
                    .and_then(|interop| interop.GetForWindow(hwnd))
            } {
                Ok(c) => c,
                Err(e) => {
                    log::error!("[SMTC] GetForWindow failed: {:?}", e);
                    return;
                }
            };

            // Start disabled so WebView2's navigator.mediaSession works undisturbed
            // when Native Audio is off.
            let _ = controls.SetIsEnabled(false);
            let _ = controls.SetIsPlayEnabled(true);
            let _ = controls.SetIsPauseEnabled(true);

            let app_btn = app_handle.clone();
            let btn_handler = TypedEventHandler::<
                SystemMediaTransportControls,
                SystemMediaTransportControlsButtonPressedEventArgs,
            >::new(move |_sender, args: Ref<'_, SystemMediaTransportControlsButtonPressedEventArgs>| {
                if let Some(args) = args.as_ref() {
                    if let Ok(button) = args.Button() {
                        match button {
                            SystemMediaTransportControlsButton::Play => {
                                let _ = app_btn.emit("smtc-play", ());
                            }
                            SystemMediaTransportControlsButton::Pause
                            | SystemMediaTransportControlsButton::Stop => {
                                let _ = app_btn.emit("smtc-pause", ());
                            }
                            SystemMediaTransportControlsButton::Next => {
                                let _ = app_btn.emit("smtc-next", ());
                            }
                            SystemMediaTransportControlsButton::Previous => {
                                let _ = app_btn.emit("smtc-previous", ());
                            }
                            _ => {}
                        }
                    }
                }
                Ok(())
            });
            if let Err(e) = controls.ButtonPressed(&btn_handler) {
                log::warn!("[SMTC] Failed to register ButtonPressed handler: {:?}", e);
            }

            let app_seek = app_handle;
            let seek_handler = TypedEventHandler::<
                SystemMediaTransportControls,
                PlaybackPositionChangeRequestedEventArgs,
            >::new(move |_sender, args: Ref<'_, PlaybackPositionChangeRequestedEventArgs>| {
                if let Some(args) = args.as_ref() {
                    if let Ok(pos) = args.RequestedPlaybackPosition() {
                        let secs = (pos.Duration as f64 / 10_000_000.0).max(0.0);
                        let _ = app_seek.emit("smtc-seek", secs);
                    }
                }
                Ok(())
            });
            if let Err(e) = controls.PlaybackPositionChangeRequested(&seek_handler) {
                log::warn!(
                    "[SMTC] Failed to register PlaybackPositionChangeRequested handler: {:?}",
                    e
                );
            }

            *self.inner.lock().unwrap() = Some(SmtcInner {
                controls,
                enabled: false,
            });
            log::info!("[SMTC] Initialized Windows SystemMediaTransportControls");
        }

        pub fn set_enabled(&self, enabled: bool) {
            let mut guard = self.inner.lock().unwrap();
            let Some(inner) = guard.as_mut() else {
                return;
            };
            inner.enabled = enabled;
            if let Err(e) = inner.controls.SetIsEnabled(enabled) {
                log::warn!("[SMTC] SetIsEnabled({}) failed: {:?}", enabled, e);
            }
            if !enabled {
                let _ = inner.controls.SetPlaybackStatus(MediaPlaybackStatus::Closed);
            }
        }

        pub fn set_metadata(
            &self,
            title: Option<String>,
            artist: Option<String>,
            album: Option<String>,
            cover_url: Option<String>,
            can_prev: bool,
            can_next: bool,
        ) {
            let guard = self.inner.lock().unwrap();
            let Some(inner) = guard.as_ref() else {
                return;
            };
            if !inner.enabled {
                return;
            }

            let _ = inner.controls.SetIsPreviousEnabled(can_prev);
            let _ = inner.controls.SetIsNextEnabled(can_next);

            let Ok(updater) = inner.controls.DisplayUpdater() else {
                return;
            };

            let Some(title_str) = title.filter(|s| !s.is_empty()) else {
                let _ = updater.ClearAll();
                let _ = updater.Update();
                let _ = inner.controls.SetPlaybackStatus(MediaPlaybackStatus::Stopped);
                return;
            };

            let _ = updater.SetType(MediaPlaybackType::Music);
            if let Ok(music) = updater.MusicProperties() {
                let _ = music.SetTitle(&HSTRING::from(title_str));
                let _ = music.SetArtist(&HSTRING::from(artist.unwrap_or_default()));
                let _ = music.SetAlbumTitle(&HSTRING::from(album.unwrap_or_default()));
            }

            if let Some(url) = cover_url.filter(|s| !s.is_empty()) {
                if let Ok(uri) = Uri::CreateUri(&HSTRING::from(url)) {
                    if let Ok(stream_ref) = RandomAccessStreamReference::CreateFromUri(&uri) {
                        let _ = updater.SetThumbnail(&stream_ref);
                    }
                }
            } else {
                let _ = updater.SetThumbnail(None);
            }

            if let Err(e) = updater.Update() {
                log::warn!("[SMTC] DisplayUpdater::Update failed: {:?}", e);
            }
        }

        pub fn set_playback_state(&self, is_playing: bool) {
            let guard = self.inner.lock().unwrap();
            let Some(inner) = guard.as_ref() else {
                return;
            };
            if !inner.enabled {
                return;
            }
            let status = if is_playing {
                MediaPlaybackStatus::Playing
            } else {
                MediaPlaybackStatus::Paused
            };
            if let Err(e) = inner.controls.SetPlaybackStatus(status) {
                log::warn!("[SMTC] SetPlaybackStatus failed: {:?}", e);
            }
        }

        pub fn set_timeline(&self, position_secs: f64, duration_secs: f64) {
            let guard = self.inner.lock().unwrap();
            let Some(inner) = guard.as_ref() else {
                return;
            };
            if !inner.enabled || duration_secs <= 0.0 {
                return;
            }

            let Ok(timeline) = SystemMediaTransportControlsTimelineProperties::new() else {
                return;
            };

            let to_100ns = |secs: f64| -> TimeSpan {
                TimeSpan {
                    Duration: (secs.max(0.0) * 10_000_000.0) as i64,
                }
            };

            let clamped_pos = position_secs.clamp(0.0, duration_secs);
            let _ = timeline.SetStartTime(to_100ns(0.0));
            let _ = timeline.SetMinSeekTime(to_100ns(0.0));
            let _ = timeline.SetPosition(to_100ns(clamped_pos));
            let _ = timeline.SetEndTime(to_100ns(duration_secs));
            let _ = timeline.SetMaxSeekTime(to_100ns(duration_secs));

            if let Err(e) = inner.controls.UpdateTimelineProperties(&timeline) {
                log::warn!("[SMTC] UpdateTimelineProperties failed: {:?}", e);
            }
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use tauri::{AppHandle, WebviewWindow};

    pub struct SmtcManager;

    impl SmtcManager {
        pub fn new() -> Self {
            Self
        }
        pub fn init(&self, _window: &WebviewWindow, _app_handle: AppHandle) {}
        pub fn set_enabled(&self, _enabled: bool) {}
        pub fn set_metadata(
            &self,
            _title: Option<String>,
            _artist: Option<String>,
            _album: Option<String>,
            _cover_url: Option<String>,
            _can_prev: bool,
            _can_next: bool,
        ) {
        }
        pub fn set_playback_state(&self, _is_playing: bool) {}
        pub fn set_timeline(&self, _position_secs: f64, _duration_secs: f64) {}
    }
}

pub use platform::SmtcManager;
