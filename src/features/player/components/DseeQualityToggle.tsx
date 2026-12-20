import { showToast } from '../../../components/Toast';
import { useNativeAudioSettingsStore } from '../../settings/nativeAudioSettingsStore';

interface DseeQualityToggleProps {
  variant?: 'bar' | 'fullscreen';
}

export function DseeQualityToggle({ variant = 'bar' }: DseeQualityToggleProps) {
  const { useNativeAudio, dseeEnabled, upsampleFactor, setUseNativeAudio, setDseeEnabled } =
    useNativeAudioSettingsStore();

  const isDseeOn = useNativeAudio && dseeEnabled;

  const handleToggle = () => {
    if (!useNativeAudio) {
      setUseNativeAudio(true);
      if (!dseeEnabled) {
        setDseeEnabled(true);
      }
      showToast('DSEE HX включён (нативный движок, со следующего трека)', 'info');
      return;
    }

    const next = !dseeEnabled;
    setDseeEnabled(next);
    showToast(
      next
        ? 'DSEE HX включён (со следующего трека)'
        : 'DSEE HX выключен (со следующего трека)',
      'info'
    );
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDseeOn}
      className={`dsee-quality-toggle dsee-quality-toggle--${variant} ${
        isDseeOn ? 'dsee-quality-toggle--active' : ''
      }`}
      onClick={handleToggle}
      title="Sony DSEE HX — восстановление высоких частот и апскейл сжатого аудио"
    >
      <div className="dsee-quality-toggle__info">
        <div className="dsee-quality-toggle__title-row">
          <span className="dsee-quality-toggle__label">DSEE HX</span>
          <span className="dsee-quality-toggle__pill">
            {isDseeOn ? `×${upsampleFactor}` : 'DSP'}
          </span>
        </div>
        <div className="dsee-quality-toggle__desc">
          Восстановление частот
        </div>
      </div>
      <span className={`dsee-quality-toggle__switch ${isDseeOn ? 'is-on' : ''}`} aria-hidden="true">
        <span className="dsee-quality-toggle__thumb" />
      </span>
    </button>
  );
}
