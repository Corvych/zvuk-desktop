import type { StreamInfo } from '../api';
import type { AudioQuality } from '../features/player/playerStore';
import type { LiveDseeInfo } from '../features/settings/nativeAudioSettingsStore';

export interface AudioQualityDetails {
  codec: string;
  bitrateText: string;
  sampleRateText: string;
  bitDepthText: string;
  channelsText: string;
  isHiRes: boolean;
  dseeActive: boolean;
  dseeSummary: string | null;
  badgeLabel: 'Hi-Res' | 'HiFi' | 'HQ' | 'SQ';
  fullSummary: string;
}

function formatKhz(rate: number): string {
  const khz = (rate / 1000).toFixed(rate % 1000 === 0 ? 0 : 1);
  return `${khz} кГц`;
}

/**
 * Parses and formats audio quality details (codec, bit depth, sample rate, bitrate, channels)
 * from real-time stream metadata with graceful fallbacks.
 */
export function getAudioQualityDetails(
  streamInfo: StreamInfo | null | undefined,
  fallbackQuality: AudioQuality = 'high',
  dseeInfo?: LiveDseeInfo | null
): AudioQualityDetails {
  const dseeActive = Boolean(dseeInfo?.dspActive);
  const dseeOutputRate = dseeActive && dseeInfo ? dseeInfo.outputRate : null;
  const dseeSummary =
    dseeActive && dseeInfo
      ? dseeInfo.outputRate > dseeInfo.inputRate
        ? `DSEE HX (${formatKhz(dseeInfo.inputRate)} → ${formatKhz(dseeInfo.outputRate)} / 24 бит)`
        : `DSEE HX (${formatKhz(dseeInfo.outputRate)} / 24 бит)`
      : null;

  // If we have live stream metadata from playback
  if (streamInfo) {
    const rawCodec = (streamInfo.codec || '').toUpperCase();
    const isFlac = rawCodec.includes('FLAC') || streamInfo.quality === 'Flac';
    const baseCodec = isFlac ? 'FLAC' : rawCodec.includes('AAC') ? 'AAC' : 'MP3';
    const codec = dseeActive ? 'PCM' : baseCodec;

    const bitDepth = dseeActive ? 24 : streamInfo.bit_depth || 16;
    const sampleRate = dseeOutputRate || streamInfo.sample_rate || 44100;
    const channels = streamInfo.channels || 2;
    // When DSEE HX is active, report the uncompressed output PCM bitrate (rate * bits * channels / 1000).
    // For FLAC, bitrates are variable lossless (~700-1100 kbps).
    // Guard against erroneous values (< 300 kbps) with typical lossless estimate (920 kbps).
    const bitrate = dseeActive
      ? Math.round((sampleRate * bitDepth * channels) / 1000)
      : isFlac
      ? (streamInfo.bitrate && streamInfo.bitrate >= 300 ? streamInfo.bitrate : 920)
      : (streamInfo.bitrate || (streamInfo.quality === 'High' ? 320 : 128));

    const isHiRes = (isFlac || dseeActive) && (bitDepth > 16 || sampleRate > 48000);
    const badgeLabel = isHiRes
      ? 'Hi-Res'
      : isFlac
      ? 'HiFi'
      : (streamInfo.quality === 'High' || bitrate >= 320)
      ? 'HQ'
      : 'SQ';

    const sampleRateText = formatKhz(sampleRate);
    const bitDepthText = `${bitDepth} бит`;
    const bitrateText = `${bitrate} кбит/с`;
    const channelsText = channels === 1 ? 'Моно' : 'Стерео';

    const parts: string[] = [codec];
    if (isFlac || dseeActive) {
      parts.push(`${bitDepthText} / ${sampleRateText}`);
    } else {
      parts.push(sampleRateText);
    }
    parts.push(bitrateText);
    if (dseeActive) {
      parts.push('DSEE HX');
    }

    return {
      codec,
      bitrateText,
      sampleRateText,
      bitDepthText,
      channelsText,
      isHiRes,
      dseeActive,
      dseeSummary,
      badgeLabel,
      fullSummary: parts.join(' • '),
    };
  }

  // Static fallback before stream metadata is loaded
  if (fallbackQuality === 'flac') {
    return {
      codec: 'FLAC',
      bitrateText: 'до 1411 кбит/с',
      sampleRateText: '44.1 кГц',
      bitDepthText: '16 бит',
      channelsText: 'Стерео',
      isHiRes: false,
      dseeActive: false,
      dseeSummary: null,
      badgeLabel: 'HiFi',
      fullSummary: 'FLAC • 16 бит / 44.1 кГц • до 1411 кбит/с',
    };
  }

  if (fallbackQuality === 'high') {
    return {
      codec: 'MP3',
      bitrateText: '320 кбит/с',
      sampleRateText: '44.1 кГц',
      bitDepthText: '16 бит',
      channelsText: 'Стерео',
      isHiRes: false,
      dseeActive: false,
      dseeSummary: null,
      badgeLabel: 'HQ',
      fullSummary: 'MP3 • 320 кбит/с • 44.1 кГц',
    };
  }

  return {
    codec: 'MP3',
    bitrateText: '128 кбит/с',
    sampleRateText: '44.1 кГц',
    bitDepthText: '16 бит',
    channelsText: 'Стерео',
    isHiRes: false,
    dseeActive: false,
    dseeSummary: null,
    badgeLabel: 'SQ',
    fullSummary: 'MP3 • 128 кбит/с • 44.1 кГц',
  };
}

