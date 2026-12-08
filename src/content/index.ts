import { DEFAULT_SETTINGS } from '@shared/defaults';
import { toPublicSettings } from '@shared/storage';
import type { PublicSettings, RuntimeMessage } from '@shared/types';
import { AutoStartController } from './autoStart';
import { PageTranslator } from './scheduler';

let translator: PageTranslator | null = null;
let autoStart: AutoStartController | null = null;
let currentSettings: PublicSettings = toPublicSettings(DEFAULT_SETTINGS);

async function fetchPublicSettings(): Promise<PublicSettings> {
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'GET_PUBLIC_SETTINGS',
    } satisfies RuntimeMessage)) as { ok: boolean; settings?: PublicSettings } | undefined;
    if (res?.ok && res.settings) {
      return res.settings;
    }
  } catch {
    // Fallback to safe defaults if background is unavailable
  }
  return toPublicSettings(DEFAULT_SETTINGS);
}

async function init() {
  currentSettings = await fetchPublicSettings();
  translator = new PageTranslator(currentSettings);
  autoStart = new AutoStartController(translator, currentSettings);
  autoStart.tryAutoStart(currentSettings);
}

chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;

  if (message.type === 'PUBLIC_SETTINGS_UPDATED') {
    currentSettings = message.settings;
    if (translator) {
      translator.updateSettings(currentSettings);
      autoStart?.setSettings(currentSettings);
      autoStart?.tryAutoStart(currentSettings);
    }
    return false;
  }

  if (!translator) {
    sendResponse({ ok: false });
    return false;
  }

  switch (message.type) {
    case 'GET_PAGE_STATE':
      sendResponse(translator.getState());
      return false;
    case 'TOGGLE_TRANSLATION': {
      autoStart?.stopAllWatches();
      const nextState = translator.toggle();
      autoStart?.setUserManuallyStopped(!nextState.active);
      sendResponse(nextState);
      return false;
    }
    case 'SET_DISPLAY_MODE': {
      autoStart?.stopAllWatches();
      const nextState = translator.setDisplayMode(message.mode);
      autoStart?.setUserManuallyStopped(message.mode === 'off');
      sendResponse(nextState);
      return false;
    }
    default:
      return false;
  }
});

void init();
