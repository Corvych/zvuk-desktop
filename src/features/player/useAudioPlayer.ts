import { useEffect, useRef, useCallback, useState } from 'react';
import Hls from 'hls.js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useShallow } from 'zustand/react/shallow';
import { useNativeAudioSettingsStore } from '../settings/nativeAudioSettingsStore';
import { usePlayerStore, type AudioQuality } from './playerStore';
import {
  getStreamUrl,
  getTrack,
  logPlaybackDebug,
  prefetchStreamUrl,
  probeStreamUrl,
  setPlaybackPowerAssertion,
  type StreamInfo,
  type Track,
} from '../../api';
import { showToast } from '../../components/Toast';
import { useSberCastStore, savePreCastVolume, restorePreCastVolume } from '../sbercast/sbercastStore';
import {
  sbercastPlayTrack,
  sbercastMediaPlay,
  sbercastMediaPause,
  sbercastSeek,
  sbercastSetVolume,
} from '../sbercast/sbercastApi';
import {
  getDeckAudio,
  setupAudioContext,
  installAudioGestureResume,
  resumeAudioContext,
  clearAudioSource,
  setMasterVolume,
  setDeckGain,
  setNativeAudioLevels,
  resetNativeAudioLevels,
  type DeckId,
} from './audioService';

class CustomHlsLoader extends (Hls.DefaultConfig.loader as any) {
  private _aborted = false;

  abort() {
    this._aborted = true;
    if (typeof super.abort === 'function') {
      super.abort();
    }
  }

  destroy() {
    this._aborted = true;
    if (typeof super.destroy === 'function') {
      super.destroy();
    }
  }

  load(context: any, config: any, callbacks: any) {
    this._aborted = false;
    if (context.url && (context.url.includes('keyserver') || context.type === 'key')) {
      const stats = this.stats;
      const now = performance.now();
      stats.loading.start = now;
      stats.loading.first = now;
      invoke<number[]>('fetch_audio_key', { url: context.url })
        .then((bytes) => {
          if (this._aborted) return;
          stats.loading.end = performance.now();
          stats.loaded = bytes.length;
          stats.total = bytes.length;
          const u8 = new Uint8Array(bytes);
          console.log('[HLS CustomLoader] Key delivered to hls.js, bytes:', bytes.length);
          callbacks.onSuccess(
            { url: context.url, data: u8.buffer, code: 200 },
            stats,
            context,
            null
          );
        })
        .catch((err) => {
          if (this._aborted) return;
          console.error('[HLS CustomLoader] Failed to fetch key via Tauri invoke:', err);
          callbacks.onError({ code: 500, text: String(err) }, context, null, stats);
        });
      return;
    }
    super.load(context, config, callbacks);
  }
}

interface PendingCrossfade {
  outgoingDeck: DeckId;
  incomingDeck: DeckId;
  targetSeq: number;
  durationMs: number;
  startTime: number;
  incomingStartTime: number | null;
}

interface ArmedCrossfade {
  fromTrackId: string | number;
  outgoingDeck: DeckId;
  durationMs: number;
  startedAt: number;
}

type RecoveryStage = 'initial' | 'refreshed' | 'fallback_high' | 'fallback_mid' | 'exhausted';

const STREAM_URL_MAX_AGE_MS = 6 * 60 * 60 * 1000;

export function useAudioPlayer() {
  const deckAudioRefs = useRef<[HTMLAudioElement | null, HTMLAudioElement | null]>([null, null]);
  const hlsRefs = useRef<[Hls | null, Hls | null]>([null, null]);
  const deckReadyRef = useRef<[boolean, boolean]>([false, false]);
  const activeDeckRef = useRef<DeckId>(0);
  const activeTrackIdRef = useRef<string | number | null>(null);
  const loadSeqRef = useRef<number>(0);
  const loadingSeqRef = useRef<number | null>(null);
  const attachingSeqRef = useRef<number | null>(null);
  const initialRestorePendingRef = useRef<boolean>(true);
  const pendingSeekRef = useRef<number | null>(null);
  const crossfadeTriggeredForRef = useRef<string | number | null>(null);
  const armedCrossfadeRef = useRef<ArmedCrossfade | null>(null);
  const pendingCrossfadeRef = useRef<PendingCrossfade | null>(null);
  const nativeCrossfadeRef = useRef<{ secs: number; triggeredAt: number } | null>(null);
  const fadeRafRef = useRef<number | null>(null);
  const lastCastTrackIdRef = useRef<string | null>(null);
  const loadingTimerRef = useRef<number | null>(null);
  const startStallTimerRef = useRef<number | null>(null);
  const playbackBaselinePosRef = useRef<number>(0);
  const isLoadingStreamRef = useRef<boolean>(false);
  const nativeAwaitingInvokeRef = useRef<boolean>(false);
  const prefetchedNextKeyRef = useRef<string | null>(null);
  const streamMetaRef = useRef<{
    fetchedAtMs: number;
    url: string | null;
  }>({ fetchedAtMs: 0, url: null });
  const recoveryRef = useRef<{
    trackId: string | number;
    stage: RecoveryStage;
    resumeTime: number;
  } | null>(null);
  const prevLoadKeyRef = useRef<{
    trackId: string | number | null;
    playRevision: number;
    quality: AudioQuality;
    reloadNonce: number;
  }>({
    trackId: null,
    playRevision: 0,
    quality: usePlayerStore.getState().quality,
    reloadNonce: 0,
  });
  const prevUseNativeAudioRef = useRef<boolean>(useNativeAudioSettingsStore.getState().useNativeAudio);

  const [reloadNonce, setReloadNonce] = useState(0);

  const nativeSeekGuardRef = useRef<{ target: number; until: number } | null>(null);
  const preloadedNextRef = useRef<{
    trackId: string | number;
    quality: string;
    streamInfo: StreamInfo;
  } | null>(null);
  const preloadingNextRef = useRef<{
    trackId: string | number;
    quality: string;
  } | null>(null);

  const isSberCastConnected = useSberCastStore((state) => state.isConnected);
  const prevSberCastConnectedRef = useRef(isSberCastConnected);

  const {
    currentTrack,
    playRevision,
    quality,
    isPlaying,
    volume,
    isMuted,
    seekTarget,
    setProgress,
    setDuration,
    nextTrack,
    setStreamInfo,
    setIsStreamLoading,
    clearSeekTarget,
  } = usePlayerStore(
    useShallow((s) => ({
      currentTrack: s.currentTrack,
      playRevision: s.playRevision,
      quality: s.quality,
      isPlaying: s.isPlaying,
      volume: s.volume,
      isMuted: s.isMuted,
      seekTarget: s.seekTarget,
      setProgress: s.setProgress,
      setDuration: s.setDuration,
      nextTrack: s.nextTrack,
      setStreamInfo: s.setStreamInfo,
      setIsStreamLoading: s.setIsStreamLoading,
      clearSeekTarget: s.clearSeekTarget,
    }))
  );

  const beginStreamLoading = useCallback(
    (reset = false) => {
      if (!reset && isLoadingStreamRef.current) return;
      if (loadingTimerRef.current !== null) {
        window.clearTimeout(loadingTimerRef.current);
        loadingTimerRef.current = null;
      }
      isLoadingStreamRef.current = true;
      if (reset && usePlayerStore.getState().isStreamLoading) {
        setIsStreamLoading(false);
      }
      const nativeSettings = useNativeAudioSettingsStore.getState();
      const playerState = usePlayerStore.getState();
      const isLossless =
        playerState.quality === 'flac' && (playerState.currentTrack?.has_flac ?? false);
      const isDseeExpected =
        nativeSettings.useNativeAudio &&
        nativeSettings.dseeEnabled &&
        !(nativeSettings.bypassLossless && isLossless);
      const delayMs = isDseeExpected ? 0 : 1000;

      if (delayMs === 0) {
        setIsStreamLoading(true);
        return;
      }

      loadingTimerRef.current = window.setTimeout(() => {
        loadingTimerRef.current = null;
        if (isLoadingStreamRef.current) {
          setIsStreamLoading(true);
        }
      }, delayMs);
    },
    [setIsStreamLoading]
  );

  const endStreamLoading = useCallback(() => {
    isLoadingStreamRef.current = false;
    if (loadingTimerRef.current !== null) {
      window.clearTimeout(loadingTimerRef.current);
      loadingTimerRef.current = null;
    }
    if (usePlayerStore.getState().isStreamLoading) {
      setIsStreamLoading(false);
    }
  }, [setIsStreamLoading]);

  const clearStartStallTimer = useCallback(() => {
    if (startStallTimerRef.current !== null) {
      window.clearTimeout(startStallTimerRef.current);
      startStallTimerRef.current = null;
    }
  }, []);

  const destroyDeckHls = useCallback((deckId: DeckId) => {
    const hls = hlsRefs.current[deckId];
    if (hls) {
      hls.destroy();
      hlsRefs.current[deckId] = null;
    }
  }, []);

  const stopDeck = useCallback(
    (deckId: DeckId) => {
      clearStartStallTimer();
      destroyDeckHls(deckId);
      deckReadyRef.current[deckId] = false;
      const audio = deckAudioRefs.current[deckId];
      if (audio) {
        clearAudioSource(audio);
      }
      setDeckGain(deckId, 0);
    },
    [clearStartStallTimer, destroyDeckHls]
  );

  const cancelCrossfade = useCallback(() => {
    armedCrossfadeRef.current = null;
    nativeCrossfadeRef.current = null;
    if (fadeRafRef.current !== null) {
      cancelAnimationFrame(fadeRafRef.current);
      fadeRafRef.current = null;
    }
    const pending = pendingCrossfadeRef.current;
    if (pending) {
      pendingCrossfadeRef.current = null;
      stopDeck(pending.outgoingDeck);
    }
    setDeckGain(activeDeckRef.current, 1);
  }, [stopDeck]);

  const startCrossfadeLoop = useCallback(() => {
    if (fadeRafRef.current !== null) {
      cancelAnimationFrame(fadeRafRef.current);
      fadeRafRef.current = null;
    }

    const step = (now: number) => {
      const pending = pendingCrossfadeRef.current;
      if (!pending || pending.targetSeq !== loadSeqRef.current) {
        fadeRafRef.current = null;
        if (pending) {
          pendingCrossfadeRef.current = null;
          stopDeck(pending.outgoingDeck);
          setDeckGain(activeDeckRef.current, 1);
        }
        return;
      }

      const elapsed = now - pending.startTime;
      const outProgress = Math.max(0, Math.min(1, elapsed / Math.max(1, pending.durationMs)));
      const outGain = 0.5 * (1 + Math.cos(Math.PI * outProgress));
      setDeckGain(pending.outgoingDeck, outGain);

      let inProgress = 0;
      if (pending.incomingStartTime !== null) {
        const remainingAtStart = pending.startTime + pending.durationMs - pending.incomingStartTime;
        const inDuration = Math.max(1200, remainingAtStart);
        inProgress = Math.max(0, Math.min(1, (now - pending.incomingStartTime) / inDuration));
        const inGain = 0.5 * (1 - Math.cos(Math.PI * inProgress));
        setDeckGain(pending.incomingDeck, inGain);
      } else {
        // Failsafe: if incoming audio failed to start cleanly past fade window, never leave deck muted at 0
        if (elapsed > Math.max(pending.durationMs, 1500) + 2500) {
          pendingCrossfadeRef.current = null;
          fadeRafRef.current = null;
          stopDeck(pending.outgoingDeck);
          setDeckGain(pending.incomingDeck, 1);
          return;
        }
        setDeckGain(pending.incomingDeck, 0);
      }

      if (outProgress >= 1 && pending.incomingStartTime !== null && inProgress >= 1) {
        pendingCrossfadeRef.current = null;
        fadeRafRef.current = null;
        stopDeck(pending.outgoingDeck);
        setDeckGain(pending.incomingDeck, 1);
        return;
      }

      if (outProgress >= 1) {
        stopDeck(pending.outgoingDeck);
      }

      fadeRafRef.current = requestAnimationFrame(step);
    };

    fadeRafRef.current = requestAnimationFrame(step);
  }, [stopDeck]);

  const scheduleRecoveryOrFallback = useCallback(
    (deckId: DeckId, reqSeq: number, resumeTime: number, reason: string) => {
      if (reqSeq !== loadSeqRef.current || deckId !== activeDeckRef.current) return;
      const curr = usePlayerStore.getState().currentTrack;
      if (!curr) return;

      const pref = usePlayerStore.getState().quality;
      const prevStage =
        recoveryRef.current?.trackId === curr.id ? recoveryRef.current.stage : 'initial';

      let nextStage: RecoveryStage;
      if (prevStage === 'initial') {
        nextStage = 'refreshed';
      } else if (prevStage === 'refreshed') {
        nextStage = pref === 'flac' ? 'fallback_high' : pref === 'high' ? 'fallback_mid' : 'exhausted';
      } else if (prevStage === 'fallback_high') {
        nextStage = 'fallback_mid';
      } else {
        nextStage = 'exhausted';
      }

      if (nextStage === 'exhausted') {
        endStreamLoading();
        cancelCrossfade();
        destroyDeckHls(deckId);
        deckReadyRef.current[deckId] = false;
        activeTrackIdRef.current = null;
        if (useNativeAudioSettingsStore.getState().useNativeAudio) {
          invoke('native_audio_stop').catch(() => {});
        }
        logPlaybackDebug(`Playback exhausted retries for ${curr.id}: ${reason}`);
        usePlayerStore.getState().setIsPlaying(false);
        showToast('Не удалось воспроизвести трек', 'error');
        return;
      }

      cancelCrossfade();
      recoveryRef.current = {
        trackId: curr.id,
        stage: nextStage,
        resumeTime: Math.max(0, resumeTime),
      };
      logPlaybackDebug(
        `Playback recovery stage=${nextStage} for track=${curr.id} at ${resumeTime.toFixed(1)}s (${reason})`
      );
      setReloadNonce((n) => n + 1);
    },
    [cancelCrossfade, destroyDeckHls, endStreamLoading]
  );

  const maybePrefetchNextTrack = useCallback((state: ReturnType<typeof usePlayerStore.getState>) => {
    if (!state.currentTrack || state.repeat === 'one' || state.shuffle || state.queue.length === 0) {
      return;
    }
    let nextCandidate: Track | undefined;
    if (state.queueIndex + 1 < state.queue.length) {
      nextCandidate = state.queue[state.queueIndex + 1];
    } else if (state.repeat === 'all' && state.queueIndex === state.queue.length - 1) {
      nextCandidate = state.queue[0];
    }
    if (!nextCandidate || nextCandidate.id === state.currentTrack.id) return;

    const key = `${state.currentTrack.id}->${nextCandidate.id}:${state.quality}`;
    if (prefetchedNextKeyRef.current === key) return;
    prefetchedNextKeyRef.current = key;

    if (useNativeAudioSettingsStore.getState().useNativeAudio) {
      getStreamUrl(nextCandidate.id, state.quality, false)
        .then((info) => {
          if (info?.url) {
            invoke('native_audio_prefetch', {
              url: info.url,
              quality: info.quality.toLowerCase(),
            }).catch(() => {});
          }
        })
        .catch(() => {});
    } else {
      prefetchStreamUrl(nextCandidate.id, state.quality).catch(() => {});
    }
  }, []);

  const attachStream = useCallback(
    (
      deckId: DeckId,
      streamUrl: string,
      startTime: number,
      reqSeq: number,
      streamInfo: StreamInfo
    ) => {
      if (reqSeq !== loadSeqRef.current || deckId !== activeDeckRef.current) return;
      const audio = deckAudioRefs.current[deckId];
      if (!audio) return;

      if (useNativeAudioSettingsStore.getState().useNativeAudio) {
        destroyDeckHls(0);
        destroyDeckHls(1);
        stopDeck(0);
        stopDeck(1);
        const state = usePlayerStore.getState();
        useNativeAudioSettingsStore.getState().setLiveDseeInfo(null);
        useNativeAudioSettingsStore.getState().syncToBackend();
        let crossfadeSecs: number | undefined;
        if (nativeCrossfadeRef.current) {
          const elapsedSecs = (performance.now() - nativeCrossfadeRef.current.triggeredAt) / 1000;
          crossfadeSecs = Math.max(0.5, nativeCrossfadeRef.current.secs - elapsedSecs);
          nativeCrossfadeRef.current = null;
        }
        nativeAwaitingInvokeRef.current = true;
        invoke('native_audio_play', {
          url: streamUrl,
          quality: streamInfo.quality.toLowerCase(),
          volume: state.volume,
          muted: state.isMuted,
          startPaused: !state.isPlaying,
          crossfadeSecs,
        })
          .then(() => {
            nativeAwaitingInvokeRef.current = false;
            if (reqSeq !== loadSeqRef.current || deckId !== activeDeckRef.current) return;
            deckReadyRef.current[deckId] = true;
            const deferredSeek = pendingSeekRef.current;
            pendingSeekRef.current = null;
            const effectiveSeek = deferredSeek !== null ? deferredSeek : startTime;
            if (effectiveSeek > 0.5) {
              invoke('native_audio_seek', { seconds: effectiveSeek }).catch(() => {});
            }
          })
          .catch((err) => {
            nativeAwaitingInvokeRef.current = false;
            console.error('[NativeAudio] Play failed:', err);
            endStreamLoading();
            scheduleRecoveryOrFallback(
              deckId,
              reqSeq,
              startTime,
              err instanceof Error ? err.message : String(err)
            );
          });

        if (!streamUrl.includes('.m3u8')) {
          probeStreamUrl(streamUrl)
            .then((meta) => {
              if (reqSeq !== loadSeqRef.current || deckId !== activeDeckRef.current) return;
              const latest = usePlayerStore.getState().streamInfo;
              if (!latest) return;
              const nextQuality =
                meta.codec === 'FLAC'
                  ? 'Flac'
                  : (meta.bitrate ?? 0) >= 320
                  ? 'High'
                  : streamInfo.quality;
              usePlayerStore.getState().setStreamInfo({
                ...latest,
                codec: meta.codec || latest.codec,
                quality: nextQuality,
                bitrate: meta.bitrate ?? latest.bitrate,
                sample_rate: meta.sample_rate ?? latest.sample_rate,
                bit_depth: meta.bit_depth ?? latest.bit_depth,
                channels: meta.channels ?? latest.channels,
              });
            })
            .catch(() => {});
        }
        return;
      }

      destroyDeckHls(deckId);
      deckReadyRef.current[deckId] = false;

      const tryPlayIfActive = (label: string) => {
        if (reqSeq !== loadSeqRef.current || deckId !== activeDeckRef.current) return;
        const state = usePlayerStore.getState();
        if (!state.isPlaying) return;

        const activeCrossfade = pendingCrossfadeRef.current;
        const isFadingIn =
          activeCrossfade &&
          activeCrossfade.incomingDeck === deckId &&
          activeCrossfade.targetSeq === reqSeq;
        if (!isFadingIn) {
          setDeckGain(deckId, 1);
        }

        resumeAudioContext();
        playbackBaselinePosRef.current = audio.currentTime;
        audio
          .play()
          .then(() => {
            if (reqSeq !== loadSeqRef.current || deckId !== activeDeckRef.current) return;
            const pending = pendingCrossfadeRef.current;
            if (pending && pending.incomingDeck === deckId && pending.targetSeq === reqSeq && pending.incomingStartTime === null) {
              pending.incomingStartTime = performance.now();
            }
            logPlaybackDebug(
              `${label} play started: id=${usePlayerStore.getState().currentTrack?.id} vol=${audio.volume.toFixed(2)} muted=${audio.muted}`
            );

            clearStartStallTimer();
            const baselinePos = playbackBaselinePosRef.current;
            startStallTimerRef.current = window.setTimeout(() => {
              startStallTimerRef.current = null;
              if (reqSeq !== loadSeqRef.current || deckId !== activeDeckRef.current) return;
              const currState = usePlayerStore.getState();
              if (!currState.isPlaying || useNativeAudioSettingsStore.getState().useNativeAudio) return;
              if (audio.currentTime > baselinePos + 0.05) return;

              logPlaybackDebug(
                `Start stall watchdog fired: id=${currState.currentTrack?.id} label=${label} ct=${audio.currentTime.toFixed(2)} baseline=${baselinePos.toFixed(2)} ready=${audio.readyState} net=${audio.networkState} paused=${audio.paused} ended=${audio.ended} buf=${audio.buffered.length}`
              );
              scheduleRecoveryOrFallback(
                deckId,
                reqSeq,
                startTime,
                `${label} stalled at start (ready=${audio.readyState}, paused=${audio.paused})`
              );
            }, 6500);
          })
          .catch((err) => {
            if (reqSeq !== loadSeqRef.current) return;
            clearStartStallTimer();
            console.warn('[Audio Player] Play error:', err);
            logPlaybackDebug(`${label} play() rejected: ${err?.name || ''} ${err?.message || err}`);
            if (err?.name === 'AbortError') return;
            if (err?.name === 'NotAllowedError') {
              endStreamLoading();
              usePlayerStore.getState().setIsPlaying(false);
              showToast('Нажмите кнопку воспроизведения для запуска звука', 'info');
              return;
            }
            const curPos = audio.currentTime > 0 ? audio.currentTime : startTime;
            scheduleRecoveryOrFallback(deckId, reqSeq, curPos, `${label} play() error: ${err?.message || err}`);
          });
      };

      if (streamUrl.includes('.m3u8') && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: false,
          lowLatencyMode: false,
          startPosition: startTime > 0 ? startTime : -1,
          backBufferLength: 30,
          maxBufferLength: 30,
          maxMaxBufferLength: 60,
          loader: CustomHlsLoader as any,
        });
        let mediaRecoverAttempts = 0;
        let networkRecoverAttempts = 0;

        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (reqSeq !== loadSeqRef.current) return;
          if (!data.fatal) {
            if (
              data.details === 'keyLoadError' ||
              data.details === 'fragLoadError' ||
              data.details === 'fragDecryptError' ||
              data.details === 'fragParsingError' ||
              data.details === 'bufferAddCodecError' ||
              data.details === 'bufferAppendError' ||
              data.details === 'bufferStalledError' ||
              data.details === 'manifestLoadError' ||
              data.details === 'levelLoadError'
            ) {
              logPlaybackDebug(
                `HLS non-fatal warning: type=${data.type} details=${data.details} err=${data.error?.message || ''}`
              );
            }
            return;
          }

          console.warn('[HLS Audio Player] HLS fatal error:', data);
          logPlaybackDebug(
            `HLS fatal error: type=${data.type} details=${data.details} err=${data.error?.message || ''}`
          );
          switch (data.type) {
            case Hls.ErrorTypes.MEDIA_ERROR:
              if (mediaRecoverAttempts < 2) {
                mediaRecoverAttempts += 1;
                console.warn('[HLS Audio Player] Fatal media error, attempting recovery...');
                hls.recoverMediaError();
                return;
              }
              break;
            case Hls.ErrorTypes.NETWORK_ERROR:
              if (networkRecoverAttempts < 2) {
                networkRecoverAttempts += 1;
                console.warn('[HLS Audio Player] Fatal network error, attempting startLoad...');
                hls.startLoad();
                return;
              }
              break;
            default:
              console.error('[HLS Audio Player] Fatal unrecoverable error:', data.type, data.details);
              break;
          }

          hls.destroy();
          if (hlsRefs.current[deckId] === hls) {
            hlsRefs.current[deckId] = null;
          }
          if (attachingSeqRef.current === reqSeq) {
            attachingSeqRef.current = null;
          }
          const curPos = audio.currentTime > 0 ? audio.currentTime : startTime;
          scheduleRecoveryOrFallback(deckId, reqSeq, curPos, `HLS fatal ${data.details}`);
        });

        hls.on(Hls.Events.MEDIA_ATTACHED, () => {
          if (reqSeq !== loadSeqRef.current || activeDeckRef.current !== deckId) {
            hls.destroy();
            return;
          }
          hls.loadSource(streamUrl);
        });

        hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
          if (reqSeq !== loadSeqRef.current || activeDeckRef.current !== deckId) {
            hls.destroy();
            return;
          }
          if (attachingSeqRef.current === reqSeq) {
            attachingSeqRef.current = null;
          }

          const preferredQuality = usePlayerStore.getState().quality;
          let selectedIdx = -1;

          if (preferredQuality === 'flac') {
            selectedIdx = data.levels.findIndex(
              (lvl) =>
                lvl.audioCodec?.toLowerCase().includes('flac') ||
                lvl.codecSet?.toLowerCase().includes('flac') ||
                lvl.url?.some((u) => u.toLowerCase().includes('lossless') || u.toLowerCase().includes('flac')) ||
                (lvl as any)._attrs?.some((a: any) => a.CODECS?.toLowerCase().includes('flac'))
            );
          }

          if (selectedIdx === -1) {
            let maxBw = -1;
            data.levels.forEach((lvl, idx) => {
              if (lvl.bitrate > maxBw) {
                maxBw = lvl.bitrate;
                selectedIdx = idx;
              }
            });
          }

          if (selectedIdx !== -1) {
            hls.currentLevel = selectedIdx;
          }

          const activeLevel = data.levels[hls.currentLevel >= 0 ? hls.currentLevel : selectedIdx];
          if (activeLevel) {
            const isLevelFlac =
              activeLevel.audioCodec?.toLowerCase().includes('flac') ||
              activeLevel.codecSet?.toLowerCase().includes('flac') ||
              activeLevel.url?.some((u) => u.toLowerCase().includes('lossless') || u.toLowerCase().includes('flac')) ||
              (activeLevel as any)._attrs?.some((a: any) => a.CODECS?.toLowerCase().includes('flac'));

            const currentInfo = usePlayerStore.getState().streamInfo;
            if (currentInfo) {
              const levelBitrate = Math.round(activeLevel.bitrate / 1000);
              usePlayerStore.getState().setStreamInfo({
                ...currentInfo,
                codec: isLevelFlac ? 'FLAC' : (activeLevel.audioCodec ? activeLevel.audioCodec.toUpperCase() : currentInfo.codec),
                quality: isLevelFlac ? 'Flac' : currentInfo.quality,
                bitrate: levelBitrate > 0 ? levelBitrate : currentInfo.bitrate,
                sample_rate: currentInfo.sample_rate || 44100,
                bit_depth: currentInfo.bit_depth || 16,
                channels: currentInfo.channels || 2,
              });
            }
          }

          deckReadyRef.current[deckId] = true;
          const deferredSeek = pendingSeekRef.current;
          pendingSeekRef.current = null;
          const effectiveSeek = deferredSeek !== null ? deferredSeek : startTime;
          if (effectiveSeek > 0 && Math.abs(audio.currentTime - effectiveSeek) > 1.0) {
            try {
              audio.currentTime = effectiveSeek;
            } catch {}
          }

          tryPlayIfActive('HLS');
        });

        hls.on(Hls.Events.FRAG_BUFFERED, () => {
          if (reqSeq !== loadSeqRef.current || deckId !== activeDeckRef.current) return;
          if (usePlayerStore.getState().isPlaying && audio.paused && !audio.ended) {
            resumeAudioContext();
            audio.play().catch(() => {});
          }
        });

        attachingSeqRef.current = reqSeq;
        hlsRefs.current[deckId] = hls;
        hls.attachMedia(audio);
        return;
      }

      // Direct MP3/AAC or native HLS (Safari)
      if (startTime > 0 && pendingSeekRef.current === null) {
        pendingSeekRef.current = startTime;
      }
      audio.src = streamUrl;
      deckReadyRef.current[deckId] = true;
      if (startTime > 0) {
        try {
          audio.currentTime = startTime;
        } catch {}
      }
      tryPlayIfActive('Direct');

      // Background metadata refinement (never blocks track start)
      if (!streamUrl.includes('.m3u8')) {
        probeStreamUrl(streamUrl)
          .then((meta) => {
            if (reqSeq !== loadSeqRef.current || deckId !== activeDeckRef.current) return;
            const latest = usePlayerStore.getState().streamInfo;
            if (!latest) return;
            const nextQuality =
              meta.codec === 'FLAC'
                ? 'Flac'
                : (meta.bitrate ?? 0) >= 320
                ? 'High'
                : streamInfo.quality;
            usePlayerStore.getState().setStreamInfo({
              ...latest,
              codec: meta.codec || latest.codec,
              quality: nextQuality,
              bitrate: meta.bitrate ?? latest.bitrate,
              sample_rate: meta.sample_rate ?? latest.sample_rate,
              bit_depth: meta.bit_depth ?? latest.bit_depth,
              channels: meta.channels ?? latest.channels,
            });
          })
          .catch(() => {});
      }
    },
    [clearStartStallTimer, destroyDeckHls, stopDeck, endStreamLoading, scheduleRecoveryOrFallback]
  );

  // Initialize dual HTML5 Audio decks once
  useEffect(() => {
    const audio0 = getDeckAudio(0);
    const audio1 = getDeckAudio(1);
    deckAudioRefs.current = [audio0, audio1];
    setupAudioContext();
    installAudioGestureResume();
    setDeckGain(0, 1);
    setDeckGain(1, 0);

    const makeHandlers = (deckId: DeckId, audio: HTMLAudioElement) => {
      const onTimeUpdate = () => {
        if (deckId !== activeDeckRef.current) return;
        const state = usePlayerStore.getState();
        if (!activeTrackIdRef.current || activeTrackIdRef.current !== state.currentTrack?.id) {
          return;
        }
        if (loadingSeqRef.current === loadSeqRef.current) return;

        if (audio.currentTime > playbackBaselinePosRef.current + 0.05) {
          clearStartStallTimer();
          if (isLoadingStreamRef.current) {
            endStreamLoading();
          }
        }

        setProgress(audio.currentTime);

        if (state.isPlaying && audio.duration && !isNaN(audio.duration)) {
          const remainingForPrefetch = audio.duration - audio.currentTime;
          if (remainingForPrefetch <= 18 && remainingForPrefetch > 0.25) {
            maybePrefetchNextTrack(state);
          }
        }

        const canAdvance =
          state.repeat !== 'one' &&
          (state.isWaveMode ||
            (state.queueContext?.hasNext ?? false) ||
            state.queueIndex < state.queue.length - 1 ||
            state.repeat === 'all');

        if (
          !useNativeAudioSettingsStore.getState().useNativeAudio &&
          state.crossfadeEnabled &&
          state.crossfadeDuration > 0 &&
          state.isPlaying &&
          canAdvance &&
          state.currentTrack &&
          crossfadeTriggeredForRef.current !== state.currentTrack.id &&
          audio.duration &&
          !isNaN(audio.duration) &&
          audio.duration > state.crossfadeDuration + 2
        ) {
          const remaining = audio.duration - audio.currentTime;
          if (remaining <= state.crossfadeDuration && remaining > 0.15) {
            crossfadeTriggeredForRef.current = state.currentTrack.id;
            // Arm crossfade without swapping activeDeckRef until nextTrack actually commits a track change
            armedCrossfadeRef.current = {
              fromTrackId: state.currentTrack.id,
              outgoingDeck: activeDeckRef.current,
              durationMs: Math.min(state.crossfadeDuration, remaining) * 1000,
              startedAt: performance.now(),
            };
            nextTrack(false);
          }
        }
      };

      const onLoadedMetadata = () => {
        if (deckId !== activeDeckRef.current) return;
        if (audio.duration && !isNaN(audio.duration)) {
          setDuration(audio.duration);
        }
        if (pendingSeekRef.current !== null) {
          const target = pendingSeekRef.current;
          pendingSeekRef.current = null;
          if (Math.abs(audio.currentTime - target) > 0.5) {
            try {
              audio.currentTime = target;
            } catch {}
          }
          return;
        }
        // Only restore saved progress once on cold app startup
        if (initialRestorePendingRef.current) {
          initialRestorePendingRef.current = false;
          const savedProgress = usePlayerStore.getState().progress;
          if (savedProgress > 0 && Math.abs(audio.currentTime - savedProgress) > 0.5) {
            try {
              audio.currentTime = savedProgress;
            } catch {}
          }
        }
      };

      const onEnded = () => {
        if (deckId !== activeDeckRef.current) {
          stopDeck(deckId);
          return;
        }
        nextTrack(false);
      };

      const onCanPlayOrPlaying = () => {
        if (deckId !== activeDeckRef.current) return;
        if (!useNativeAudioSettingsStore.getState().useNativeAudio) {
          endStreamLoading();
        }
      };

      const onWaiting = () => {
        if (deckId !== activeDeckRef.current || useNativeAudioSettingsStore.getState().useNativeAudio) return;
        if (usePlayerStore.getState().isPlaying) {
          beginStreamLoading(false);
        }
      };

      const onError = () => {
        if (deckId !== activeDeckRef.current) return;
        if (useNativeAudioSettingsStore.getState().useNativeAudio) return;
        clearStartStallTimer();
        endStreamLoading();
        const hasSrc = Boolean(audio.getAttribute('src')) || Boolean(hlsRefs.current[deckId]);
        if (!hasSrc) return;
        const code = audio.error?.code;
        const msg = audio.error?.message || '';
        logPlaybackDebug(`Audio element error: code=${code} msg=${msg} src=${audio.currentSrc || ''}`);
        const resumePos = audio.currentTime > 0 ? audio.currentTime : usePlayerStore.getState().progress || 0;
        scheduleRecoveryOrFallback(deckId, loadSeqRef.current, resumePos, `Audio error code=${code ?? '?'}`);
      };

      audio.addEventListener('timeupdate', onTimeUpdate);
      audio.addEventListener('loadedmetadata', onLoadedMetadata);
      audio.addEventListener('ended', onEnded);
      audio.addEventListener('canplay', onCanPlayOrPlaying);
      audio.addEventListener('playing', onCanPlayOrPlaying);
      audio.addEventListener('waiting', onWaiting);
      audio.addEventListener('error', onError);

      return () => {
        audio.removeEventListener('timeupdate', onTimeUpdate);
        audio.removeEventListener('loadedmetadata', onLoadedMetadata);
        audio.removeEventListener('ended', onEnded);
        audio.removeEventListener('canplay', onCanPlayOrPlaying);
        audio.removeEventListener('playing', onCanPlayOrPlaying);
        audio.removeEventListener('waiting', onWaiting);
        audio.removeEventListener('error', onError);
      };
    };

    const cleanup0 = makeHandlers(0, audio0);
    const cleanup1 = makeHandlers(1, audio1);

    return () => {
      clearStartStallTimer();
      endStreamLoading();
      if (fadeRafRef.current !== null) {
        cancelAnimationFrame(fadeRafRef.current);
        fadeRafRef.current = null;
      }
      destroyDeckHls(0);
      destroyDeckHls(1);
      clearAudioSource(audio0);
      clearAudioSource(audio1);
      cleanup0();
      cleanup1();
    };
  }, [setProgress, setDuration, nextTrack, stopDeck, clearStartStallTimer, destroyDeckHls, beginStreamLoading, endStreamLoading, scheduleRecoveryOrFallback, maybePrefetchNextTrack]);

  // Apply user-initiated seek to active deck (preserving seek if stream is still loading)
  useEffect(() => {
    if (seekTarget === null) return;
    if (useSberCastStore.getState().isConnected) {
      const targetSec = Math.floor(seekTarget);
      sbercastSeek(targetSec).catch((err) => console.warn('[SberCast] Seek error:', err));
      const sberState = useSberCastStore.getState();
      if (sberState.speakerTrack) {
        useSberCastStore.setState({
          speakerTrack: {
            ...sberState.speakerTrack,
            position: targetSec,
            received_at_ms: Date.now(),
          },
        });
      }
      setProgress(seekTarget);
      clearSeekTarget();
      return;
    }

    const deckId = activeDeckRef.current;
    const audio = deckAudioRefs.current[deckId];
    if (!audio) {
      clearSeekTarget();
      return;
    }

    if (useNativeAudioSettingsStore.getState().useNativeAudio) {
      if (activeTrackIdRef.current === currentTrack?.id && deckReadyRef.current[deckId]) {
        nativeCrossfadeRef.current = null;
        nativeSeekGuardRef.current = { target: seekTarget, until: performance.now() + 500 };
        if (usePlayerStore.getState().isPlaying) {
          beginStreamLoading(false);
        }
        pendingSeekRef.current = null;
        invoke('native_audio_seek', { seconds: seekTarget }).catch((err) => {
          console.warn('[NativeAudio] Seek error:', err);
          nativeSeekGuardRef.current = null;
          endStreamLoading();
        });
        const { crossfadeDuration, duration } = usePlayerStore.getState();
        if (duration && seekTarget < duration - crossfadeDuration - 0.5) {
          crossfadeTriggeredForRef.current = null;
        }
        setProgress(seekTarget);
      } else {
        pendingSeekRef.current = seekTarget;
      }
      clearSeekTarget();
      return;
    }

    cancelCrossfade();
    if (
      activeTrackIdRef.current === currentTrack?.id &&
      deckReadyRef.current[deckId] &&
      audio.readyState >= 1
    ) {
      pendingSeekRef.current = null;
      try {
        audio.currentTime = seekTarget;
      } catch {
        pendingSeekRef.current = seekTarget;
      }
      const { crossfadeDuration } = usePlayerStore.getState();
      if (audio.duration && seekTarget < audio.duration - crossfadeDuration - 0.5) {
        crossfadeTriggeredForRef.current = null;
      }
    } else {
      pendingSeekRef.current = seekTarget;
    }
    clearSeekTarget();
  }, [seekTarget, clearSeekTarget, currentTrack?.id, setProgress, cancelCrossfade, beginStreamLoading, endStreamLoading]);

  // Unified track switch, restart, quality change, and recovery loader
  useEffect(() => {
    const prevMeta = prevLoadKeyRef.current;
    const isQualitySwitch =
      prevMeta.trackId === (currentTrack?.id ?? null) &&
      prevMeta.playRevision === playRevision &&
      prevMeta.quality !== quality &&
      prevMeta.reloadNonce === reloadNonce;
    const isRecoveryReload =
      prevMeta.trackId === (currentTrack?.id ?? null) &&
      prevMeta.playRevision === playRevision &&
      prevMeta.reloadNonce !== reloadNonce;

    prevLoadKeyRef.current = {
      trackId: currentTrack?.id ?? null,
      playRevision,
      quality,
      reloadNonce,
    };

    const isNativeCrossfade =
      useNativeAudioSettingsStore.getState().useNativeAudio &&
      nativeCrossfadeRef.current !== null &&
      !isQualitySwitch &&
      !isRecoveryReload;

    if (!currentTrack) {
      loadSeqRef.current++;
      endStreamLoading();
      cancelCrossfade();
      stopDeck(0);
      stopDeck(1);
      if (useNativeAudioSettingsStore.getState().useNativeAudio) {
        invoke('native_audio_stop').catch(() => {});
      }
      activeTrackIdRef.current = null;
      prefetchedNextKeyRef.current = null;
      streamMetaRef.current = { fetchedAtMs: 0, url: null };
      recoveryRef.current = null;
      return;
    }

    prefetchedNextKeyRef.current = null;

    if (playRevision > 0) {
      initialRestorePendingRef.current = false;
    }
    if (!isRecoveryReload) {
      recoveryRef.current = null;
    }

    if (useSberCastStore.getState().isConnected) {
      loadSeqRef.current++;
      endStreamLoading();
      cancelCrossfade();
      const targetAudio = deckAudioRefs.current[activeDeckRef.current];
      if (targetAudio) {
        destroyDeckHls(activeDeckRef.current);
        clearAudioSource(targetAudio);
      }
      deckReadyRef.current[activeDeckRef.current] = false;
      activeTrackIdRef.current = null;

      const tid = String(currentTrack.id);
      if (lastCastTrackIdRef.current === tid) return;
      lastCastTrackIdRef.current = tid;
      sbercastPlayTrack(tid).catch((err) => console.warn('[SberCast] Play error:', err));
      return;
    }

    const reqSeq = ++loadSeqRef.current;
    loadingSeqRef.current = reqSeq;
    const useNative = useNativeAudioSettingsStore.getState().useNativeAudio;

    const armed = armedCrossfadeRef.current;
    const canCrossfade =
      !isQualitySwitch &&
      !isRecoveryReload &&
      armed !== null &&
      armed.fromTrackId !== currentTrack.id &&
      prevMeta.trackId === armed.fromTrackId;

    let targetDeck: DeckId = activeDeckRef.current;
    if (isNativeCrossfade) {
      setProgress(0);
      clearSeekTarget();
      pendingSeekRef.current = null;
    } else if (canCrossfade && armed && !useNative) {
      armedCrossfadeRef.current = null;
      const incomingDeck: DeckId = armed.outgoingDeck === 0 ? 1 : 0;
      const outgoingAudio = deckAudioRefs.current[armed.outgoingDeck];
      const remMs =
        outgoingAudio && outgoingAudio.duration && !isNaN(outgoingAudio.duration) && outgoingAudio.duration > outgoingAudio.currentTime
          ? (outgoingAudio.duration - outgoingAudio.currentTime) * 1000
          : armed.durationMs;
      stopDeck(incomingDeck);
      activeDeckRef.current = incomingDeck;
      targetDeck = incomingDeck;
      pendingCrossfadeRef.current = {
        outgoingDeck: armed.outgoingDeck,
        incomingDeck,
        targetSeq: reqSeq,
        durationMs: Math.max(500, Math.min(armed.durationMs, remMs)),
        startTime: performance.now(),
        incomingStartTime: null,
      };
      startCrossfadeLoop();
      setProgress(0);
      clearSeekTarget();
      pendingSeekRef.current = null;
    } else {
      cancelCrossfade();
      targetDeck = activeDeckRef.current;
      const audio = deckAudioRefs.current[targetDeck];
      destroyDeckHls(targetDeck);
      deckReadyRef.current[targetDeck] = false;
      activeTrackIdRef.current = null;
      if (audio) {
        clearAudioSource(audio);
      }
      if (useNative) {
        invoke('native_audio_stop').catch(() => {});
      }
      setDeckGain(targetDeck, 1);

      if (!isQualitySwitch && !isRecoveryReload && !initialRestorePendingRef.current) {
        setProgress(0);
        clearSeekTarget();
        pendingSeekRef.current = null;
      }
    }

    crossfadeTriggeredForRef.current = null;

    let effectiveQuality: AudioQuality = quality;
    if (isRecoveryReload && recoveryRef.current?.trackId === currentTrack.id) {
      if (recoveryRef.current.stage === 'fallback_high') {
        effectiveQuality = 'high';
      } else if (recoveryRef.current.stage === 'fallback_mid') {
        effectiveQuality = 'mid';
      }
    }

    const preservedResumeTime =
      isRecoveryReload && recoveryRef.current?.trackId === currentTrack.id
        ? recoveryRef.current.resumeTime
        : isQualitySwitch
        ? usePlayerStore.getState().progress || 0
        : null;

    if (!canCrossfade && !isNativeCrossfade && usePlayerStore.getState().isPlaying) {
      beginStreamLoading(true);
    }

    async function loadStream() {
      if (!currentTrack) return;
      try {
        const forceRefresh =
          isRecoveryReload &&
          recoveryRef.current?.trackId === currentTrack.id &&
          recoveryRef.current.stage !== 'initial';
        const cachedPreload =
          useNative &&
          !forceRefresh &&
          preloadedNextRef.current?.trackId === currentTrack.id &&
          preloadedNextRef.current?.quality === effectiveQuality
            ? preloadedNextRef.current.streamInfo
            : null;
        if (cachedPreload) {
          preloadedNextRef.current = null;
          preloadingNextRef.current = null;
        }
        const streamInfo =
          cachedPreload ?? (await getStreamUrl(currentTrack.id, effectiveQuality, forceRefresh));
        if (reqSeq !== loadSeqRef.current || activeDeckRef.current !== targetDeck) return;
        if (useSberCastStore.getState().isConnected) {
          endStreamLoading();
          return;
        }

        streamMetaRef.current = {
          fetchedAtMs: Date.now(),
          url: streamInfo.url,
        };
        setStreamInfo(streamInfo);
        const state = usePlayerStore.getState();
        setMasterVolume(state.isMuted ? 0 : state.volume);

        let startTime = 0;
        if (preservedResumeTime !== null) {
          startTime = preservedResumeTime;
        } else if (initialRestorePendingRef.current) {
          initialRestorePendingRef.current = false;
          if (state.progress > 0) {
            startTime = state.progress;
          }
        } else if (pendingSeekRef.current !== null) {
          startTime = pendingSeekRef.current;
          pendingSeekRef.current = null;
        } else {
          setProgress(0);
        }

        activeTrackIdRef.current = currentTrack.id;
        attachStream(targetDeck, streamInfo.url, startTime, reqSeq, streamInfo);
      } catch (err) {
        if (reqSeq !== loadSeqRef.current) return;
        console.error('[Audio Player] Failed to fetch stream URL:', err);
        logPlaybackDebug(`getStreamUrl failed for ${currentTrack.id}: ${String(err)}`);
        endStreamLoading();
        if (pendingCrossfadeRef.current?.incomingDeck === targetDeck) {
          cancelCrossfade();
        }
        const curPos = preservedResumeTime ?? 0;
        scheduleRecoveryOrFallback(
          targetDeck,
          reqSeq,
          curPos,
          err instanceof Error ? err.message : String(err)
        );
      } finally {
        if (loadingSeqRef.current === reqSeq) {
          loadingSeqRef.current = null;
        }
      }
    }

    loadStream();

    return () => {
      // Request-sequence checks handle stale async completions deterministically
    };
  }, [
    currentTrack?.id,
    playRevision,
    quality,
    reloadNonce,
    attachStream,
    cancelCrossfade,
    clearSeekTarget,
    destroyDeckHls,
    beginStreamLoading,
    endStreamLoading,
    scheduleRecoveryOrFallback,
    setProgress,
    setStreamInfo,
    startCrossfadeLoop,
    stopDeck,
  ]);

  // Handle handover between local playback and SberCast
  useEffect(() => {
    const wasConnected = prevSberCastConnectedRef.current;
    prevSberCastConnectedRef.current = isSberCastConnected;

    if (wasConnected && !isSberCastConnected) {
      console.log('[Audio Player] SberCast disconnected, resuming local playback...');
      lastCastTrackIdRef.current = null;
      activeTrackIdRef.current = null;
      deckReadyRef.current[activeDeckRef.current] = false;
      restorePreCastVolume();

      const track = usePlayerStore.getState().currentTrack;
      if (!track) return;

      recoveryRef.current = {
        trackId: track.id,
        stage: 'initial',
        resumeTime: usePlayerStore.getState().progress || 0,
      };
      setReloadNonce((n) => n + 1);
    } else if (!wasConnected && isSberCastConnected) {
      console.log('[Audio Player] SberCast connected, capturing volume and muting local audio...');
      loadSeqRef.current++;
      endStreamLoading();
      cancelCrossfade();
      savePreCastVolume();

      const { speakerVolume, speakerMuted } = useSberCastStore.getState();
      if (speakerVolume !== undefined && speakerVolume !== null) {
        usePlayerStore.setState({
          volume: speakerVolume / 100,
          isMuted: speakerMuted,
        });
      }

      const targetDeck = activeDeckRef.current;
      stopDeck(targetDeck);
      if (useNativeAudioSettingsStore.getState().useNativeAudio) {
        invoke('native_audio_stop').catch(() => {});
      }
      activeTrackIdRef.current = null;
    }
  }, [isSberCastConnected, cancelCrossfade, endStreamLoading, stopDeck]);

  // Sync ONLY play/pause toggle (decoupled from volume/mute and stream loading)
  useEffect(() => {
    const deckId = activeDeckRef.current;
    const audio = deckAudioRefs.current[deckId];
    if (!audio) return;

    if (useSberCastStore.getState().isConnected) {
      audio.pause();
      const sberState = useSberCastStore.getState();
      if (sberState.speakerTrack && sberState.speakerTrack.playing !== isPlaying) {
        useSberCastStore.setState({
          speakerTrack: {
            ...sberState.speakerTrack,
            playing: isPlaying,
            received_at_ms: Date.now(),
          },
        });
        if (isPlaying) {
          sbercastMediaPlay().catch((err) => console.warn('[SberCast] Play error:', err));
        } else {
          sbercastMediaPause().catch((err) => console.warn('[SberCast] Pause error:', err));
        }
      }
      return;
    }

    const track = usePlayerStore.getState().currentTrack;
    if (useNativeAudioSettingsStore.getState().useNativeAudio) {
      audio.pause();
      if (!isPlaying) {
        endStreamLoading();
        invoke('native_audio_pause').catch((err) =>
          console.warn('[NativeAudio] Pause error:', err)
        );
        return;
      }
      if (!track) return;
      if (
        loadingSeqRef.current === loadSeqRef.current ||
        nativeAwaitingInvokeRef.current
      ) {
        return;
      }
      const streamAge = Date.now() - streamMetaRef.current.fetchedAtMs;
      const isStreamStale =
        streamMetaRef.current.fetchedAtMs > 0 && streamAge > STREAM_URL_MAX_AGE_MS;
      if (!isStreamStale && activeTrackIdRef.current === track.id && deckReadyRef.current[deckId]) {
        invoke('native_audio_resume').catch((err) => {
          console.warn('[NativeAudio] Resume error:', err);
          const curPos = usePlayerStore.getState().progress || 0;
          scheduleRecoveryOrFallback(deckId, loadSeqRef.current, curPos, `Native resume error: ${err}`);
        });
      } else {
        recoveryRef.current = {
          trackId: track.id,
          stage: 'initial',
          resumeTime: usePlayerStore.getState().progress || 0,
        };
        setReloadNonce((n) => n + 1);
      }
      return;
    }

    if (isPlaying) {
      if (!track) return;
      resumeAudioContext();

      // If stream fetch or HLS manifest load is currently in-flight, attachStream will call play() once ready
      if (
        loadingSeqRef.current === loadSeqRef.current ||
        attachingSeqRef.current === loadSeqRef.current
      ) {
        return;
      }

      const streamAge = Date.now() - streamMetaRef.current.fetchedAtMs;
      const isStreamStaleOrErrored =
        Boolean(audio.error) ||
        (streamMetaRef.current.fetchedAtMs > 0 && streamAge > STREAM_URL_MAX_AGE_MS);

      const isLoadedForCurrentTrack =
        !isStreamStaleOrErrored &&
        !audio.ended &&
        activeTrackIdRef.current === track.id &&
        deckReadyRef.current[deckId] &&
        Boolean(audio.getAttribute('src') || hlsRefs.current[deckId]);

      if (isLoadedForCurrentTrack) {
        if (!pendingCrossfadeRef.current) {
          setDeckGain(deckId, 1);
        }
        if (initialRestorePendingRef.current) {
          initialRestorePendingRef.current = false;
          const savedProgress = usePlayerStore.getState().progress;
          if (savedProgress > 0 && audio.currentTime === 0) {
            try {
              audio.currentTime = savedProgress;
            } catch {}
          }
        }
        const playSeq = loadSeqRef.current;
        playbackBaselinePosRef.current = audio.currentTime;
        audio
          .play()
          .then(() => {
            if (playSeq !== loadSeqRef.current) return;
            logPlaybackDebug(
              `Resume play started: id=${track.id} vol=${audio.volume.toFixed(2)} muted=${audio.muted}`
            );
          })
          .catch((err) => {
            if (playSeq !== loadSeqRef.current) return;
            console.warn('[Audio Player] Play toggle error:', err);
            logPlaybackDebug(`Play toggle rejected: ${err?.name || ''} ${err?.message || err}`);
            if (err?.name === 'AbortError') return;
            const curPos = audio.currentTime > 0 ? audio.currentTime : usePlayerStore.getState().progress || 0;
            scheduleRecoveryOrFallback(deckId, playSeq, curPos, `Resume error: ${err?.message || err}`);
          });
      } else {
        // Stream not loaded yet or expired/errored while paused -> clean reload at current progress
        recoveryRef.current = {
          trackId: track.id,
          stage: 'initial',
          resumeTime: audio.ended ? 0 : usePlayerStore.getState().progress || 0,
        };
        setReloadNonce((n) => n + 1);
      }
    } else {
      clearStartStallTimer();
      endStreamLoading();
      cancelCrossfade();
      if (audio.getAttribute('src') || hlsRefs.current[deckId]) {
        audio.pause();
      }
    }
  }, [isPlaying, cancelCrossfade, clearStartStallTimer, endStreamLoading, scheduleRecoveryOrFallback]);

  // Prevent macOS idle system sleep during active local playback
  useEffect(() => {
    const active = isPlaying && currentTrack !== null && !isSberCastConnected;
    setPlaybackPowerAssertion(active);
    return () => {
      setPlaybackPowerAssertion(false);
    };
  }, [isPlaying, currentTrack?.id, isSberCastConnected]);

  // Sync volume & mute
  useEffect(() => {
    if (useSberCastStore.getState().isConnected) {
      const currentSpeakerVol = useSberCastStore.getState().speakerVolume;
      const targetVol = isMuted ? 0 : Math.round(volume * 100);
      if (currentSpeakerVol !== targetVol) {
        useSberCastStore.setState({ speakerVolume: targetVol, speakerMuted: isMuted });
        sbercastSetVolume(targetVol).catch((err) => console.warn('[SberCast] Set volume error:', err));
      }
    } else if (useNativeAudioSettingsStore.getState().useNativeAudio) {
      invoke('native_audio_set_volume', { volume, muted: isMuted }).catch(() => {});
    } else {
      setMasterVolume(isMuted ? 0 : volume);
    }
  }, [volume, isMuted]);

  // Native audio engine event listeners & DSEE settings sync
  const useNativeAudio = useNativeAudioSettingsStore((s) => s.useNativeAudio);
  useEffect(() => {
    const prevUseNative = prevUseNativeAudioRef.current;
    prevUseNativeAudioRef.current = useNativeAudio;
    const engineToggled = prevUseNative !== useNativeAudio;

    useNativeAudioSettingsStore.getState().syncToBackend();
    if (!useNativeAudio) {
      useNativeAudioSettingsStore.getState().setLiveDseeInfo(null);
      preloadedNextRef.current = null;
      preloadingNextRef.current = null;
      invoke('native_audio_stop').catch(() => {});
      if (engineToggled && usePlayerStore.getState().currentTrack) {
        deckReadyRef.current[activeDeckRef.current] = false;
        activeTrackIdRef.current = null;
        recoveryRef.current = {
          trackId: usePlayerStore.getState().currentTrack!.id,
          stage: 'initial',
          resumeTime: usePlayerStore.getState().progress || 0,
        };
        setReloadNonce((n) => n + 1);
      }
      return;
    }

    if (engineToggled) {
      stopDeck(0);
      stopDeck(1);
      activeTrackIdRef.current = null;
      if (usePlayerStore.getState().currentTrack) {
        recoveryRef.current = {
          trackId: usePlayerStore.getState().currentTrack!.id,
          stage: 'initial',
          resumeTime: usePlayerStore.getState().progress || 0,
        };
        setReloadNonce((n) => n + 1);
      }
    }

    let unlistenState: (() => void) | undefined;
    let unlistenLevels: (() => void) | undefined;
    let unlistenEnded: (() => void) | undefined;
    let unlistenError: (() => void) | undefined;

    listen<{
      energy: number;
      bass: number;
      mid: number;
      treble: number;
    }>('native-audio-levels', (event) => {
      if (!useNativeAudioSettingsStore.getState().useNativeAudio) return;
      setNativeAudioLevels(event.payload);
    }).then((fn) => {
      unlistenLevels = fn;
    });

    listen<{
      position: number;
      duration: number;
      isPlaying: boolean;
      inputRate: number;
      outputRate: number;
      dspActive: boolean;
      dseeProcessing?: boolean;
      f76Active: boolean;
      f80Active: boolean;
      energy: number;
      bass: number;
      mid: number;
      treble: number;
    }>('native-audio-state', (event) => {
      if (!useNativeAudioSettingsStore.getState().useNativeAudio) return;
      if (
        isLoadingStreamRef.current &&
        loadingSeqRef.current === null &&
        !nativeAwaitingInvokeRef.current
      ) {
        endStreamLoading();
      }
      const p = event.payload;
      const seekGuard = nativeSeekGuardRef.current;
      if (seekGuard) {
        if (performance.now() < seekGuard.until && Math.abs(p.position - seekGuard.target) > 1.0) {
          // Ignore stale telemetry emitted before WorkerCmd::Seek takes effect
        } else {
          nativeSeekGuardRef.current = null;
          setProgress(p.position);
        }
      } else {
        setProgress(p.position);
      }
      if (p.duration > 0 && Math.abs(p.duration - usePlayerStore.getState().duration) > 0.5) {
        setDuration(p.duration);
      }
      useNativeAudioSettingsStore.getState().setLiveDseeInfo({
        dspActive: p.dspActive,
        dseeProcessing: Boolean(p.dseeProcessing),
        inputRate: p.inputRate,
        outputRate: p.outputRate,
        f76Active: p.f76Active,
        f80Active: p.f80Active,
      });

      const state = usePlayerStore.getState();
      const canAdvance =
        state.repeat !== 'one' &&
        (state.isWaveMode ||
          (state.queueContext?.hasNext ?? false) ||
          state.queueIndex < state.queue.length - 1 ||
          state.repeat === 'all');

      if (
        state.crossfadeEnabled &&
        state.crossfadeDuration > 0 &&
        state.isPlaying &&
        p.isPlaying &&
        canAdvance &&
        state.currentTrack &&
        activeTrackIdRef.current === state.currentTrack.id &&
        crossfadeTriggeredForRef.current !== state.currentTrack.id &&
        p.duration > state.crossfadeDuration + 2
      ) {
        const remaining = p.duration - p.position;
        const preloadLeadSecs = state.crossfadeDuration + 12;

        if (!state.shuffle && remaining <= preloadLeadSecs && remaining > state.crossfadeDuration) {
          let nextCandidate: Track | null = null;
          if (state.queueIndex + 1 < state.queue.length) {
            nextCandidate = state.queue[state.queueIndex + 1];
          } else if (state.repeat === 'all' && state.queue.length > 0) {
            nextCandidate = state.queue[0];
          }

          if (nextCandidate && nextCandidate.id !== state.currentTrack.id) {
            const targetId = nextCandidate.id;
            const targetQuality = state.quality;
            const alreadyLoaded =
              preloadedNextRef.current?.trackId === targetId &&
              preloadedNextRef.current?.quality === targetQuality;
            const alreadyLoading =
              preloadingNextRef.current?.trackId === targetId &&
              preloadingNextRef.current?.quality === targetQuality;

            if (!alreadyLoaded && !alreadyLoading) {
              preloadingNextRef.current = { trackId: targetId, quality: targetQuality };
              getStreamUrl(targetId, targetQuality)
                .then((streamInfo) => {
                  if (
                    preloadingNextRef.current?.trackId !== targetId ||
                    preloadingNextRef.current?.quality !== targetQuality
                  ) {
                    return;
                  }
                  if (!useNativeAudioSettingsStore.getState().useNativeAudio) return;
                  preloadedNextRef.current = {
                    trackId: targetId,
                    quality: targetQuality,
                    streamInfo,
                  };
                  invoke('native_audio_preload', {
                    url: streamInfo.url,
                    quality: targetQuality,
                  }).catch((err) => {
                    console.warn('[NativeAudio] Preload invoke failed:', err);
                  });
                })
                .catch((err) => {
                  console.warn('[NativeAudio] Preload getStreamUrl failed:', err);
                })
                .finally(() => {
                  if (
                    preloadingNextRef.current?.trackId === targetId &&
                    preloadingNextRef.current?.quality === targetQuality
                  ) {
                    preloadingNextRef.current = null;
                  }
                });
            }
          }
        }

        if (remaining <= state.crossfadeDuration && remaining > 0.15) {
          crossfadeTriggeredForRef.current = state.currentTrack.id;
          const fadeSecs = Math.min(state.crossfadeDuration, remaining);
          nativeCrossfadeRef.current = {
            secs: fadeSecs,
            triggeredAt: performance.now(),
          };
          nextTrack(false);
        }
      }
    }).then((fn) => {
      unlistenState = fn;
    });

    listen('native-audio-ended', () => {
      if (!useNativeAudioSettingsStore.getState().useNativeAudio) return;
      if (
        loadingSeqRef.current !== null ||
        nativeAwaitingInvokeRef.current ||
        nativeCrossfadeRef.current !== null
      ) {
        return;
      }
      resetNativeAudioLevels();
      deckReadyRef.current[activeDeckRef.current] = false;
      activeTrackIdRef.current = null;
      nextTrack(false);
    }).then((fn) => {
      unlistenEnded = fn;
    });

    listen<{ message: string }>('native-audio-error', (event) => {
      console.error('[NativeAudio] Backend error:', event.payload?.message);
      endStreamLoading();
      if (!useNativeAudioSettingsStore.getState().useNativeAudio) return;
      const curPos = usePlayerStore.getState().progress || 0;
      scheduleRecoveryOrFallback(
        activeDeckRef.current,
        loadSeqRef.current,
        curPos,
        event.payload?.message || 'Native audio error'
      );
    }).then((fn) => {
      unlistenError = fn;
    });

    return () => {
      unlistenState?.();
      unlistenLevels?.();
      unlistenEnded?.();
      unlistenError?.();
      resetNativeAudioLevels();
    };
  }, [useNativeAudio, setProgress, setDuration, nextTrack, stopDeck, endStreamLoading, scheduleRecoveryOrFallback, maybePrefetchNextTrack]);

  // Continuous progress ticker when SberCast is connected and playing
  useEffect(() => {
    let lastTick = Date.now();
    const interval = setInterval(() => {
      const { isConnected, speakerTrack } = useSberCastStore.getState();
      if (!isConnected || !speakerTrack) {
        lastTick = Date.now();
        return;
      }

      const now = Date.now();
      const delta = (now - lastTick) / 1000;
      lastTick = now;

      if (speakerTrack.playing) {
        const currentProgress = usePlayerStore.getState().progress || 0;
        const duration = speakerTrack.duration ?? Infinity;

        // Follow simulation: autonomous clock advancement
        let nextProgress = currentProgress + delta;

        if (speakerTrack.position !== undefined && speakerTrack.position !== null) {
          const speakerRefElapsed = (now - (speakerTrack.received_at_ms || now)) / 1000;
          const speakerExpectedPos = speakerTrack.position + speakerRefElapsed;

          // Only snap if speaker seeked by a large delta (> 3.0s forward, or > 5.0s backward)
          if (speakerExpectedPos > currentProgress + 3.0) {
            nextProgress = speakerExpectedPos;
          } else if (speakerExpectedPos < currentProgress - 5.0) {
            nextProgress = speakerExpectedPos;
          } else if (speakerExpectedPos > currentProgress) {
            // Gentle forward convergence when slightly behind speaker
            nextProgress += (speakerExpectedPos - currentProgress) * 0.05;
          }
          // If speakerExpectedPos is slightly behind currentProgress (e.g. coarse integer reporting or network latency):
          // NEVER jump backwards! Autonomous follow simulation continues forward.
        }

        nextProgress = Math.min(duration, Math.max(currentProgress, nextProgress));
        setProgress(nextProgress);
      } else if (speakerTrack.position !== undefined && speakerTrack.position !== null) {
        setProgress(speakerTrack.position);
      }
    }, 250);

    return () => clearInterval(interval);
  }, [setProgress]);

  // Synchronize speaker progress, playing state, track metadata, and hardware volume when SberCast pushes updates
  useEffect(() => {
    return useSberCastStore.subscribe((state) => {
      if (!state.isConnected) return;

      // Ensure pre-cast volume is saved before applying speaker volume
      savePreCastVolume();

      // Sync volume from speaker to player store if changed
      if (state.speakerVolume !== undefined && state.speakerVolume !== null) {
        const speakerVolRatio = state.speakerVolume / 100;
        const currentVol = usePlayerStore.getState().volume;
        if (Math.abs(speakerVolRatio - currentVol) >= 0.01) {
          usePlayerStore.setState({ volume: speakerVolRatio });
        }
      }
      if (state.speakerMuted !== undefined && state.speakerMuted !== null) {
        if (state.speakerMuted !== usePlayerStore.getState().isMuted) {
          usePlayerStore.setState({ isMuted: state.speakerMuted });
        }
      }

      if (!state.speakerTrack) return;
      const speakerTrack = state.speakerTrack;

      // Sync duration
      if (speakerTrack.duration) {
        setDuration(speakerTrack.duration);
      }

      // Sync playing state if different
      if (
        speakerTrack.playing !== undefined &&
        speakerTrack.playing !== usePlayerStore.getState().isPlaying
      ) {
        usePlayerStore.setState({ isPlaying: speakerTrack.playing });
      }

      // Sync track if speaker changed to another track
      if (speakerTrack.track_id) {
        const currentTrack = usePlayerStore.getState().currentTrack;
        const speakerTid = String(speakerTrack.track_id);

        if (!currentTrack || String(currentTrack.id) !== speakerTid) {
          // Record so loadStream does NOT send play back to speaker
          lastCastTrackIdRef.current = speakerTid;

          const queue = usePlayerStore.getState().queue;
          const foundIdx = queue.findIndex((t) => String(t.id) === speakerTid);
          if (foundIdx !== -1) {
            usePlayerStore.setState((prev) => ({
              queueIndex: foundIdx,
              currentTrack: queue[foundIdx],
              progress: speakerTrack.position ?? 0,
              playRevision: prev.playRevision + 1,
            }));
          } else {
            getTrack(Number(speakerTid))
              .then((fetchedTrack) => {
                if (fetchedTrack) {
                  usePlayerStore.setState((prev) => ({
                    currentTrack: fetchedTrack,
                    progress: speakerTrack.position ?? 0,
                    playRevision: prev.playRevision + 1,
                  }));
                }
              })
              .catch(() => {
                const fallbackTrack: Track = {
                  id: Number(speakerTid) || 0,
                  title: speakerTrack.title || 'Неизвестный трек',
                  artist: speakerTrack.artists.join(', ') || 'Неизвестный исполнитель',
                  artist_id: null,
                  album: speakerTrack.album || null,
                  album_id: null,
                  duration: speakerTrack.duration || 0,
                  cover_url: null,
                  is_explicit: false,
                  is_liked: speakerTrack.liked,
                  has_flac: false,
                  release_year: null,
                };
                usePlayerStore.setState((prev) => ({
                  currentTrack: fallbackTrack,
                  progress: speakerTrack.position ?? 0,
                  playRevision: prev.playRevision + 1,
                }));
              });
          }
        }
      }
    });
  }, [setDuration, setProgress]);
}
