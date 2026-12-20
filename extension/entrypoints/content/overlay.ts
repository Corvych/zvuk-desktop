import type { TransitionMode } from '../../utils/settings';

const OVERLAY_STYLES = `
:host {
  all: initial;
  position: fixed;
  top: 0;
  left: 0;
  width: 100vw;
  pointer-events: none;
  z-index: 2147483647;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
}

/* Ambient emerald glow spreading across the top of the viewport */
.zvuk-ambient-glow {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: 220px;
  background: radial-gradient(
    ellipse 75% 160px at 50% 0%,
    rgba(34, 197, 94, 0.55) 0%,
    rgba(34, 197, 94, 0.28) 42%,
    rgba(34, 197, 94, 0.08) 72%,
    transparent 100%
  );
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 1) 0%, rgba(0, 0, 0, 1) 60%, rgba(0, 0, 0, 0) 100%);
  -webkit-mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 1) 0%, rgba(0, 0, 0, 1) 60%, rgba(0, 0, 0, 0) 100%);
  pointer-events: none;
  opacity: 0;
  transform: translateY(-25px);
  transition: opacity 0.45s cubic-bezier(0.16, 1, 0.3, 1), transform 0.45s cubic-bezier(0.16, 1, 0.3, 1);
}

.zvuk-ambient-glow--visible {
  opacity: 1;
  transform: translateY(0);
}

/* Floating content directly immersed in the glow */
.zvuk-stage-container {
  position: fixed;
  top: 26px;
  left: 50%;
  transform: translateX(-50%) translateY(-25px) scale(0.96);
  opacity: 0;
  pointer-events: auto;
  transition: opacity 0.35s cubic-bezier(0.16, 1, 0.3, 1), transform 0.35s cubic-bezier(0.16, 1, 0.3, 1);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  user-select: none;
}

.zvuk-stage-container--visible {
  opacity: 1;
  transform: translateX(-50%) translateY(0) scale(1);
}

.zvuk-stage-container--exiting {
  opacity: 0;
  transform: translateX(-50%) translateY(-15px) scale(0.96);
  transition: opacity 0.25s ease-in, transform 0.25s ease-in;
}

/* Large glowing title text */
.zvuk-text {
  font-size: 22px;
  font-weight: 700;
  color: #FFFFFF;
  letter-spacing: -0.02em;
  text-shadow: 0 2px 14px rgba(0, 0, 0, 0.9), 0 0 35px rgba(34, 197, 94, 0.7);
  white-space: nowrap;
}

/* Animated Countdown Digit Container */
.zvuk-countdown-wrap {
  position: relative;
  width: 28px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: visible;
}

.zvuk-countdown-digit {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  font-size: 30px;
  font-weight: 900;
  color: #4ADE80;
  text-shadow: 0 0 24px rgba(34, 197, 94, 0.95), 0 0 45px rgba(34, 197, 94, 0.5), 0 0 8px rgba(255, 255, 255, 0.8);
  line-height: 1;
  pointer-events: none;
}

.zvuk-countdown-digit--enter {
  animation: zvukDigitSlideInRight 0.28s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

.zvuk-countdown-digit--exit {
  animation: zvukDigitSlideOutLeft 0.28s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes zvukDigitSlideInRight {
  0% {
    transform: translate(calc(-50% + 18px), -50%);
    opacity: 0;
  }
  100% {
    transform: translate(-50%, -50%);
    opacity: 1;
  }
}

@keyframes zvukDigitSlideOutLeft {
  0% {
    transform: translate(-50%, -50%);
    opacity: 1;
  }
  100% {
    transform: translate(calc(-50% - 18px), -50%);
    opacity: 0;
  }
}

/* Esc button / badge */
.zvuk-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.zvuk-btn-esc {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 12px;
  border-radius: 9999px;
  background: rgba(0, 0, 0, 0.4);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid rgba(255, 255, 255, 0.2);
  color: #CBD5E1;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s ease;
  box-shadow: 0 4px 15px rgba(0, 0, 0, 0.4);
}

.zvuk-btn-esc:hover {
  background: rgba(0, 0, 0, 0.6);
  color: #FFFFFF;
  border-color: rgba(255, 255, 255, 0.35);
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.6);
  transform: translateY(-1px);
}

.zvuk-btn-esc kbd {
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
  background: rgba(255, 255, 255, 0.18);
  padding: 1px 6px;
  border-radius: 4px;
  color: #FFFFFF;
}

.zvuk-btn-confirm {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 18px;
  border-radius: 9999px;
  background: #22C55E;
  border: none;
  color: #052e16;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.2s ease;
  box-shadow: 0 0 20px rgba(34, 197, 94, 0.6);
}

.zvuk-btn-confirm:hover {
  background: #16A34A;
  box-shadow: 0 0 26px rgba(34, 197, 94, 0.85);
  transform: translateY(-1px);
}

.zvuk-btn-confirm kbd {
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
  background: rgba(0, 0, 0, 0.2);
  padding: 1px 6px;
  border-radius: 4px;
  color: #052e16;
}
`;

let activeHost: HTMLElement | null = null;
let activeCleanUp: (() => void) | null = null;

export function showDeepLinkOverlay({
  deepLink,
  mode,
  typeLabel,
}: {
  deepLink: string;
  mode: TransitionMode | 'suggest';
  typeLabel?: string;
}) {
  if (activeCleanUp) {
    activeCleanUp();
  }

  const host = document.createElement('div');
  host.id = 'zvuk-desktop-overlay-host';
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = OVERLAY_STYLES;
  shadow.appendChild(style);

  // 1. Ambient Top Glow
  const ambientGlow = document.createElement('div');
  ambientGlow.className = 'zvuk-ambient-glow';
  shadow.appendChild(ambientGlow);

  // 2. Stage Container (floating directly inside the glow)
  const stageContainer = document.createElement('div');
  stageContainer.className = 'zvuk-stage-container';
  shadow.appendChild(stageContainer);

  // Text label
  const textElem = document.createElement('span');
  textElem.className = 'zvuk-text';
  stageContainer.appendChild(textElem);

  // Actions Container
  const actions = document.createElement('div');
  actions.className = 'zvuk-actions';
  stageContainer.appendChild(actions);

  let timerId: number | null = null;
  let isCancelled = false;

  const dismiss = () => {
    if (timerId !== null) {
      window.clearInterval(timerId);
      timerId = null;
    }
    window.removeEventListener('keydown', handleKeyDown);
    stageContainer.classList.remove('zvuk-stage-container--visible');
    stageContainer.classList.add('zvuk-stage-container--exiting');
    ambientGlow.classList.remove('zvuk-ambient-glow--visible');

    setTimeout(() => {
      if (host.parentNode) {
        host.parentNode.removeChild(host);
      }
      if (activeHost === host) {
        activeHost = null;
        activeCleanUp = null;
      }
    }, 300);
  };

  const isEditable = (el: EventTarget | null): boolean => {
    if (!el || !(el instanceof HTMLElement)) return false;
    const tag = el.tagName.toLowerCase();
    return (
      tag === 'input' ||
      tag === 'textarea' ||
      el.isContentEditable ||
      el.getAttribute('contenteditable') === 'true'
    );
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      isCancelled = true;
      dismiss();
    } else if (e.key === 'Enter' && (mode === 'confirm' || mode === 'suggest')) {
      if (!isEditable(e.target)) {
        e.preventDefault();
        window.location.href = deepLink;
        dismiss();
      }
    }
  };

  window.addEventListener('keydown', handleKeyDown);
  activeHost = host;
  activeCleanUp = dismiss;

  const targetParent = document.body || document.documentElement;
  if (targetParent) {
    targetParent.appendChild(host);
  }

  // Animate in
  requestAnimationFrame(() => {
    ambientGlow.classList.add('zvuk-ambient-glow--visible');
    stageContainer.classList.add('zvuk-stage-container--visible');
  });

  if (mode === 'immediate') {
    textElem.textContent = 'Открываем в Zvuk Desktop...';
    window.location.href = deepLink;
    setTimeout(dismiss, 1200);
    return;
  }

  if (mode === 'suggest') {
    textElem.textContent = 'Послушаем в приложении?';

    const confirmBtn = document.createElement('button');
    confirmBtn.className = 'zvuk-btn-confirm';
    confirmBtn.innerHTML = '<span>В приложение</span> <kbd>Enter</kbd>';
    confirmBtn.onclick = () => {
      window.location.href = deepLink;
      dismiss();
    };
    actions.appendChild(confirmBtn);

    const escBtn = document.createElement('button');
    escBtn.className = 'zvuk-btn-esc';
    escBtn.innerHTML = '<kbd>Esc</kbd> <span>Свернуть</span>';
    escBtn.onclick = () => {
      isCancelled = true;
      dismiss();
    };
    actions.appendChild(escBtn);
    return;
  }

  if (mode === 'confirm') {
    const label = typeLabel ? ` ${typeLabel}` : '';
    textElem.textContent = `Открыть${label} в Zvuk Desktop?`;

    const confirmBtn = document.createElement('button');
    confirmBtn.className = 'zvuk-btn-confirm';
    confirmBtn.innerHTML = '<span>Перейти</span> <kbd>Enter</kbd>';
    confirmBtn.onclick = () => {
      window.location.href = deepLink;
      dismiss();
    };
    actions.appendChild(confirmBtn);

    const escBtn = document.createElement('button');
    escBtn.className = 'zvuk-btn-esc';
    escBtn.innerHTML = '<kbd>Esc</kbd> <span>Отмена</span>';
    escBtn.onclick = () => {
      isCancelled = true;
      dismiss();
    };
    actions.appendChild(escBtn);
    return;
  }

  // mode === 'countdown'
  textElem.textContent = 'Переход в Desktop через';

  const countdownWrap = document.createElement('div');
  countdownWrap.className = 'zvuk-countdown-wrap';
  stageContainer.insertBefore(countdownWrap, actions);

  const escBtn = document.createElement('button');
  escBtn.className = 'zvuk-btn-esc';
  escBtn.innerHTML = '<kbd>Esc</kbd> <span>Отмена</span>';
  escBtn.onclick = () => {
    isCancelled = true;
    dismiss();
  };
  actions.appendChild(escBtn);

  let currentDigit = 3;
  let currentDigitElem: HTMLElement | null = document.createElement('span');
  currentDigitElem.className = 'zvuk-countdown-digit zvuk-countdown-digit--enter';
  currentDigitElem.textContent = '3';
  countdownWrap.appendChild(currentDigitElem);

  const setDigit = (newDigit: number) => {
    if (currentDigitElem) {
      const exiting = currentDigitElem;
      exiting.className = 'zvuk-countdown-digit zvuk-countdown-digit--exit';
      setTimeout(() => {
        if (exiting.parentNode) exiting.parentNode.removeChild(exiting);
      }, 280);
    }

    const entering = document.createElement('span');
    entering.className = 'zvuk-countdown-digit zvuk-countdown-digit--enter';
    entering.textContent = String(newDigit);
    countdownWrap.appendChild(entering);
    currentDigitElem = entering;
  };

  timerId = window.setInterval(() => {
    currentDigit--;
    if (currentDigit > 0) {
      setDigit(currentDigit);
    } else {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
      if (!isCancelled) {
        textElem.textContent = 'Открываем Zvuk Desktop...';
        if (countdownWrap.parentNode) countdownWrap.parentNode.removeChild(countdownWrap);
        window.location.href = deepLink;
        setTimeout(dismiss, 1000);
      }
    }
  }, 1000);
}
