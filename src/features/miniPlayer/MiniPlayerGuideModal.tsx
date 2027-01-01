import { useEffect, useState } from 'react';
import { formatShortcutLabel, useMiniPlayerSettingsStore } from './miniPlayerSettingsStore';

const GUIDE_ANIMATIONS_CSS = `
@keyframes mpgBackdropIn {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes mpgDialogIn {
  from { opacity: 0; transform: translateY(12px) scale(0.97); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes mpgSlideInNext {
  from { opacity: 0; transform: translateX(18px); }
  to { opacity: 1; transform: translateX(0); }
}
@keyframes mpgSlideInPrev {
  from { opacity: 0; transform: translateX(-18px); }
  to { opacity: 1; transform: translateX(0); }
}
@keyframes mpgFloatMini {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-4px); }
}
@keyframes mpgPulseGlow {
  0%, 100% { box-shadow: 0 6px 20px rgba(0, 208, 116, 0.16); }
  50% { box-shadow: 0 6px 26px rgba(0, 208, 116, 0.36); }
}
@keyframes mpgCursorGlide {
  0%, 15% { transform: translate(-110px, 6px); opacity: 0.85; }
  45%, 80% { transform: translate(0px, 0px); opacity: 1; }
  92%, 100% { transform: translate(-110px, 6px); opacity: 0.85; }
}
@keyframes mpgMiniPop {
  0%, 35% { opacity: 0.25; transform: scale(0.86) translateY(4px); }
  50%, 82% { opacity: 1; transform: scale(1) translateY(0); }
  95%, 100% { opacity: 0.25; transform: scale(0.86) translateY(4px); }
}
@keyframes mpgDrawerSlide {
  0%, 15% { opacity: 0; transform: translateX(36px); }
  35%, 80% { opacity: 1; transform: translateX(0); }
  95%, 100% { opacity: 0; transform: translateX(36px); }
}
@keyframes mpgPlayerFade {
  0%, 15% { opacity: 1; }
  35%, 80% { opacity: 0.12; }
  95%, 100% { opacity: 1; }
}
`;

const kbdStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '2px 7px',
  borderRadius: '6px',
  fontSize: '11.5px',
  fontWeight: 600,
  fontFamily: 'inherit',
  background: 'rgba(255, 255, 255, 0.09)',
  border: '1px solid rgba(255, 255, 255, 0.16)',
  color: 'var(--text-primary)',
  whiteSpace: 'nowrap',
};

function StepIllustration({ step, shortcutLabel }: { step: number; shortcutLabel: string }) {
  const frameStyle: React.CSSProperties = {
    width: '100%',
    height: '164px',
    borderRadius: '14px',
    background: 'linear-gradient(145deg, rgba(255, 255, 255, 0.04) 0%, rgba(0, 0, 0, 0.28) 100%)',
    border: '1px solid var(--border-subtle)',
    position: 'relative',
    overflow: 'hidden',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
    boxSizing: 'border-box',
  };

  if (step === 0) {
    return (
      <div style={frameStyle}>
        {/* Background app window */}
        <div
          style={{
            width: '230px',
            height: '120px',
            borderRadius: '10px',
            background: 'rgba(255, 255, 255, 0.04)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            padding: '10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', gap: '5px' }}>
            <div style={{ width: '7px', height: '7px', borderRadius: '50%', background: 'rgba(255,255,255,0.22)' }} />
            <div style={{ width: '7px', height: '7px', borderRadius: '50%', background: 'rgba(255,255,255,0.22)' }} />
            <div style={{ width: '7px', height: '7px', borderRadius: '50%', background: 'rgba(255,255,255,0.22)' }} />
          </div>
          <div style={{ width: '55%', height: '6px', borderRadius: '3px', background: 'rgba(255,255,255,0.1)' }} />
          <div style={{ width: '38%', height: '6px', borderRadius: '3px', background: 'rgba(255,255,255,0.07)' }} />
        </div>

        {/* Shortcut pill */}
        <div
          style={{
            position: 'absolute',
            top: '20px',
            left: '28px',
            padding: '5px 10px',
            borderRadius: '8px',
            background: 'rgba(18, 22, 20, 0.9)',
            border: '1px solid rgba(0, 208, 116, 0.45)',
            boxShadow: '0 6px 20px rgba(0, 208, 116, 0.16)',
            fontSize: '12px',
            fontWeight: 700,
            color: '#fff',
            animation: 'mpgPulseGlow 2.4s ease-in-out infinite',
          }}
        >
          {shortcutLabel}
        </div>

        {/* Floating mini-player */}
        <div
          style={{
            position: 'absolute',
            right: '28px',
            bottom: '20px',
            width: '154px',
            height: '58px',
            borderRadius: '12px',
            background: 'linear-gradient(135deg, rgba(0, 208, 116, 0.22), rgba(20, 24, 22, 0.96))',
            border: '1.5px solid var(--accent, #00d074)',
            boxShadow: '0 10px 28px rgba(0, 0, 0, 0.5)',
            padding: '8px 10px',
            display: 'flex',
            alignItems: 'center',
            gap: '9px',
            boxSizing: 'border-box',
            animation: 'mpgFloatMini 3s ease-in-out infinite',
          }}
        >
          <div style={{ width: '34px', height: '34px', borderRadius: '8px', background: 'rgba(255,255,255,0.16)', flexShrink: 0 }} />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '5px' }}>
            <div style={{ width: '80%', height: '6px', borderRadius: '3px', background: 'rgba(255,255,255,0.88)' }} />
            <div style={{ width: '55%', height: '4px', borderRadius: '2px', background: 'rgba(255,255,255,0.45)' }} />
          </div>
        </div>
      </div>
    );
  }

  if (step === 1) {
    return (
      <div style={{ ...frameStyle, gap: '18px', alignItems: 'flex-end', paddingBottom: '18px' }}>
        {/* Monitor 1 + Stand */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div
            style={{
              width: '146px',
              height: '88px',
              borderRadius: '10px',
              background: 'rgba(255, 255, 255, 0.03)',
              border: '1px solid rgba(255, 255, 255, 0.14)',
              position: 'relative',
              padding: '8px',
              boxSizing: 'border-box',
            }}
          >
            <span style={{ fontSize: '10px', color: 'var(--text-muted)', fontWeight: 600 }}>Экран 1</span>
            <div
              style={{
                position: 'absolute',
                top: '28px',
                left: '14px',
                width: '48px',
                height: '20px',
                borderRadius: '6px',
                border: '1px dashed rgba(255, 255, 255, 0.25)',
                background: 'rgba(255, 255, 255, 0.04)',
              }}
            />
          </div>
          {/* Stand neck + base */}
          <div style={{ width: '16px', height: '10px', background: 'rgba(255, 255, 255, 0.14)' }} />
          <div
            style={{
              width: '54px',
              height: '4px',
              borderRadius: '999px',
              background: 'rgba(255, 255, 255, 0.2)',
            }}
          />
        </div>

        {/* Monitor 2 + Stand (active with cursor) */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative' }}>
          <div
            style={{
              width: '164px',
              height: '98px',
              borderRadius: '10px',
              background: 'rgba(0, 208, 116, 0.06)',
              border: '1.5px solid rgba(0, 208, 116, 0.55)',
              position: 'relative',
              padding: '8px',
              boxSizing: 'border-box',
            }}
          >
            <span style={{ fontSize: '10px', color: 'var(--accent, #00d074)', fontWeight: 600 }}>Экран 2</span>

            {/* Mouse cursor SVG */}
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="#fff"
              stroke="#111"
              strokeWidth="1.5"
              style={{
                position: 'absolute',
                top: '28px',
                left: '48px',
                animation: 'mpgCursorGlide 3.4s cubic-bezier(0.22, 1, 0.36, 1) infinite',
                zIndex: 2,
              }}
            >
              <path d="M5 3l14 9-6 1.5L10 20z" />
            </svg>

            {/* Mini-player in bottom-right */}
            <div
              style={{
                position: 'absolute',
                right: '8px',
                bottom: '8px',
                width: '62px',
                height: '24px',
                borderRadius: '7px',
                background: 'var(--accent, #00d074)',
                boxShadow: '0 4px 14px rgba(0, 208, 116, 0.35)',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                padding: '0 5px',
                boxSizing: 'border-box',
                animation: 'mpgMiniPop 3.4s cubic-bezier(0.22, 1, 0.36, 1) infinite',
              }}
            >
              <div style={{ width: '12px', height: '12px', borderRadius: '3px', background: 'rgba(0,0,0,0.28)' }} />
              <div style={{ flex: 1, height: '3px', borderRadius: '2px', background: 'rgba(0,0,0,0.38)' }} />
            </div>
          </div>
          {/* Stand neck + base */}
          <div style={{ width: '18px', height: '10px', background: 'rgba(0, 208, 116, 0.4)' }} />
          <div
            style={{
              width: '60px',
              height: '4px',
              borderRadius: '999px',
              background: 'rgba(0, 208, 116, 0.5)',
            }}
          />
        </div>
      </div>
    );
  }

  if (step === 2) {
    const items = [
      { keys: ['Space'], label: 'Пауза' },
      { keys: ['←', '→'], label: '±5 сек / Shift: трек' },
      { keys: ['↑', '↓', 'M'], label: 'Громкость' },
      { keys: ['L', 'D'], label: 'Лайк / Дизлайк' },
    ];
    return (
      <div style={frameStyle}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: '10px',
            width: '100%',
            maxWidth: '380px',
          }}
        >
          {items.map((item) => (
            <div
              key={item.label}
              style={{
                padding: '9px 10px',
                borderRadius: '10px',
                background: 'rgba(255, 255, 255, 0.04)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                display: 'flex',
                flexDirection: 'column',
                gap: '5px',
              }}
            >
              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                {item.keys.map((k) => (
                  <kbd key={k} style={kbdStyle}>{k}</kbd>
                ))}
              </div>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{item.label}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Step 4: Drawer & Idle Lyrics
  return (
    <div style={{ ...frameStyle, gap: '14px' }}>
      {/* Mini-player with inner sliding drawer */}
      <div
        style={{
          width: '176px',
          height: '64px',
          borderRadius: '12px',
          background: 'rgba(255, 255, 255, 0.06)',
          border: '1px solid rgba(255, 255, 255, 0.16)',
          padding: '8px 10px',
          position: 'relative',
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          boxSizing: 'border-box',
        }}
      >
        {/* Base player content (fades when drawer slides in) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            animation: 'mpgPlayerFade 3.4s ease-in-out infinite',
          }}
        >
          <div style={{ width: '32px', height: '32px', borderRadius: '7px', background: 'rgba(255,255,255,0.16)' }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div style={{ width: '54px', height: '5px', borderRadius: '2px', background: 'rgba(255,255,255,0.85)' }} />
            <div style={{ width: '34px', height: '4px', borderRadius: '2px', background: 'rgba(255,255,255,0.4)' }} />
          </div>
        </div>

        {/* Inner horizontal drawer (slides in from right inside the card) */}
        <div
          style={{
            position: 'absolute',
            inset: '6px 24px 6px 10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-around',
            gap: '6px',
            animation: 'mpgDrawerSlide 3.4s cubic-bezier(0.22, 1, 0.36, 1) infinite',
          }}
        >
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '4px',
              }}
            >
              <div
                style={{
                  width: '16px',
                  height: '16px',
                  borderRadius: '5px',
                  background: i === 0 ? 'rgba(0, 208, 116, 0.35)' : 'rgba(255, 255, 255, 0.22)',
                  border: i === 0 ? '1px solid rgba(0, 208, 116, 0.7)' : '1px solid rgba(255, 255, 255, 0.14)',
                }}
              />
              <div
                style={{
                  width: '22px',
                  height: '3px',
                  borderRadius: '2px',
                  background: i === 0 ? 'rgba(255, 255, 255, 0.85)' : 'rgba(255, 255, 255, 0.4)',
                }}
              />
            </div>
          ))}
        </div>

        {/* Right-edge chevron */}
        <span style={{ fontSize: '13px', color: 'var(--accent, #00d074)', fontWeight: 700, zIndex: 2 }}>›</span>
      </div>

      {/* Karaoke lyrics preview */}
      <div
        style={{
          width: '154px',
          height: '64px',
          borderRadius: '12px',
          background: 'rgba(255, 255, 255, 0.04)',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '4px',
          padding: '8px',
          boxSizing: 'border-box',
        }}
      >
        <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>4 сек без фокуса</span>
        <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#fff' }}>♪ Строка текста...</span>
      </div>
    </div>
  );
}

export function MiniPlayerGuideModal() {
  const isGuideOpen = useMiniPlayerSettingsStore((s) => s.isGuideOpen);
  const shortcut = useMiniPlayerSettingsStore((s) => s.shortcut);
  const closeGuide = useMiniPlayerSettingsStore((s) => s.closeGuide);
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');

  const goToStep = (nextStep: number) => {
    setDirection(nextStep >= step ? 'next' : 'prev');
    setStep(nextStep);
  };

  const shortcutLabel = formatShortcutLabel(shortcut);

  const steps = [
    {
      title: 'Вызов поверх всех окон',
      text: (
        <>
          Нажмите <kbd style={kbdStyle}>{shortcutLabel}</kbd> из любого приложения. Клавиша{' '}
          <kbd style={kbdStyle}>Esc</kbd> скрывает плеер.
        </>
      ),
    },
    {
      title: 'Мониторы и позиция',
      text: 'Открывается на экране с курсором мыши. Позиция запоминается отдельно для каждого монитора.',
    },
    {
      title: 'Управление с клавиатуры',
      text: 'Горячие клавиши работают, когда окно мини-плеера находится в фокусе.',
    },
    {
      title: 'Действия и текст песни',
      text: (
        <>
          Стрелка <strong>»</strong> или <kbd style={kbdStyle}>O</kbd> открывает быстрые действия. Через 4 сек без фокуса покажет строку текста.
        </>
      ),
    },
  ];

  useEffect(() => {
    if (isGuideOpen) {
      setStep(0);
    }
  }, [isGuideOpen]);

  useEffect(() => {
    if (!isGuideOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeGuide();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setDirection('next');
        setStep((s) => Math.min(3, s + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setDirection('prev');
        setStep((s) => Math.max(0, s - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isGuideOpen, closeGuide]);

  if (!isGuideOpen) return null;

  const current = steps[step];
  const isLast = step === steps.length - 1;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(0, 0, 0, 0.72)',
        backdropFilter: 'blur(10px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
        animation: 'mpgBackdropIn 0.2s ease-out',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeGuide();
      }}
    >
      <style>{GUIDE_ANIMATIONS_CSS}</style>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mini-player-guide-title"
        style={{
          position: 'relative',
          width: '100%',
          maxWidth: '460px',
          background: 'var(--bg-secondary)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-lg)',
          padding: '20px 22px',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.55)',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
          animation: 'mpgDialogIn 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span
              style={{
                fontSize: '11px',
                fontWeight: 600,
                color: 'var(--accent, #00d074)',
                background: 'rgba(0, 208, 116, 0.12)',
                padding: '2px 8px',
                borderRadius: '999px',
              }}
            >
              {step + 1} / {steps.length}
            </span>
            <h3
              id="mini-player-guide-title"
              key={`title-${step}`}
              style={{
                margin: 0,
                fontSize: '16px',
                fontWeight: 700,
                color: 'var(--text-primary)',
                animation: `${direction === 'next' ? 'mpgSlideInNext' : 'mpgSlideInPrev'} 0.22s cubic-bezier(0.22, 1, 0.36, 1)`,
              }}
            >
              {current.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={closeGuide}
            aria-label="Закрыть"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-muted)',
              fontSize: '18px',
              lineHeight: 1,
              cursor: 'pointer',
              padding: '4px',
            }}
          >
            ✕
          </button>
        </div>

        {/* Animated step content */}
        <div
          key={`content-${step}`}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '14px',
            animation: `${direction === 'next' ? 'mpgSlideInNext' : 'mpgSlideInPrev'} 0.24s cubic-bezier(0.22, 1, 0.36, 1)`,
          }}
        >
          {/* Schematic illustration */}
          <StepIllustration step={step} shortcutLabel={shortcutLabel} />

          {/* Short description */}
          <div
            style={{
              fontSize: '13px',
              color: 'var(--text-muted)',
              lineHeight: 1.5,
              minHeight: '38px',
            }}
          >
            {current.text}
          </div>
        </div>

        {/* Footer: dots + navigation */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            {steps.map((s, idx) => (
              <button
                key={s.title}
                type="button"
                aria-label={`Этап ${idx + 1}`}
                onClick={() => goToStep(idx)}
                style={{
                  width: idx === step ? '18px' : '7px',
                  height: '7px',
                  borderRadius: '999px',
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                  background: idx === step ? 'var(--accent, #00d074)' : 'rgba(255, 255, 255, 0.2)',
                  transition: 'width 0.18s ease, background 0.18s ease',
                }}
              />
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {step > 0 && (
              <button
                type="button"
                className="btn btn--ghost"
                style={{ padding: '7px 12px', fontSize: '12.5px' }}
                onClick={() => goToStep(Math.max(0, step - 1))}
              >
                Назад
              </button>
            )}
            <button
              type="button"
              className="btn btn--primary"
              style={{ padding: '7px 16px', fontSize: '12.5px' }}
              onClick={() => {
                if (isLast) {
                  closeGuide();
                } else {
                  goToStep(Math.min(steps.length - 1, step + 1));
                }
              }}
            >
              {isLast ? 'Готово' : 'Далее'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
