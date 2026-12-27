import {
  getSettings,
  saveSettings,
  type TransitionMode,
  type ProtocolScheme,
} from '../../utils/settings';

const enabledToggle = document.getElementById('enabled-toggle') as HTMLInputElement;
const suggestToggle = document.getElementById('suggest-toggle') as HTMLInputElement;
const externalOnlyToggle = document.getElementById('external-only-toggle') as HTMLInputElement;
const protocolSelect = document.getElementById('protocol-select') as HTMLSelectElement;
const modeCards = document.querySelectorAll<HTMLLabelElement>('.mode-card');
const modeRadios = document.querySelectorAll<HTMLInputElement>('input[name="transitionMode"]');
const testBtn = document.getElementById('btn-test') as HTMLButtonElement;

function updateCardStyles(selectedMode: TransitionMode) {
  modeCards.forEach((card) => {
    const cardMode = card.dataset.mode;
    if (cardMode === selectedMode) {
      card.classList.add('active');
    } else {
      card.classList.remove('active');
    }
  });
}

async function init() {
  const settings = await getSettings();

  enabledToggle.checked = settings.enabled;
  suggestToggle.checked = settings.suggestWhileBrowsing;
  externalOnlyToggle.checked = settings.onlyExternalShares;
  protocolSelect.value = settings.protocolScheme;

  modeRadios.forEach((radio) => {
    if (radio.value === settings.transitionMode) {
      radio.checked = true;
    }
  });
  updateCardStyles(settings.transitionMode);

  // Event Listeners
  enabledToggle.addEventListener('change', () => {
    saveSettings({ enabled: enabledToggle.checked });
  });

  suggestToggle.addEventListener('change', () => {
    saveSettings({ suggestWhileBrowsing: suggestToggle.checked });
  });

  externalOnlyToggle.addEventListener('change', () => {
    saveSettings({ onlyExternalShares: externalOnlyToggle.checked });
  });

  protocolSelect.addEventListener('change', () => {
    saveSettings({ protocolScheme: protocolSelect.value as ProtocolScheme });
  });

  modeRadios.forEach((radio) => {
    radio.addEventListener('change', () => {
      const mode = radio.value as TransitionMode;
      updateCardStyles(mode);
      saveSettings({ transitionMode: mode });
    });
  });

  testBtn.addEventListener('click', () => {
    const scheme = protocolSelect.value;
    // Example test deep link
    window.location.href = `${scheme}://track/54100868`;
  });
}

document.addEventListener('DOMContentLoaded', init);
