import { DEFAULT_SETTINGS } from '@shared/defaults';
import { toPublicSettings } from '@shared/storage';
import type { PageState, PublicSettings, RuntimeMessage } from '@shared/types';
import { AutoStartController } from './autoStart';
import { PageTranslator } from './scheduler';
import { YouTubeSubtitles } from './youtube/subtitles';

let translator: PageTranslator | null = null;
let autoStart: AutoStartController | null = null;
let subtitles: YouTubeSubtitles | undefined;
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
  if (location.hostname === 'www.youtube.com' || location.hostname === 'youtube.com') {
    subtitles = new YouTubeSubtitles(currentSettings);
  }
  autoStart = new AutoStartController(translator, currentSettings);
  autoStart.tryAutoStart(currentSettings);
}

chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;

  if (message.type === 'PUBLIC_SETTINGS_UPDATED') {
    currentSettings = message.settings;
    subtitles?.updateSettings(currentSettings);
    if (translator) {
      autoStart?.setSettings(currentSettings);
      translator.updateSettings(currentSettings);
      autoStart?.tryAutoStart(currentSettings);
    }
    return false;
  }

  if (!translator) {
    sendResponse({ ok: false });
    return false;
  }

  const respond = (state: PageState) =>
    sendResponse({ ...state, subtitles: subtitles?.state() });
  switch (message.type) {
    case 'GET_PAGE_STATE':
      respond(translator.getState());
      return false;
    case 'RESCAN_PAGE':
      respond(translator.rescan());
      return false;
    case 'SET_SUBTITLE_MODE':
      subtitles?.setMode(message.mode, true);
      respond(translator.getState());
      return false;
    case 'RETRY_SUBTITLES':
      subtitles?.retry();
      respond(translator.getState());
      return false;
    case 'TOGGLE_TRANSLATION': {
      autoStart?.stopAllWatches();
      const nextState = translator.toggle();
      autoStart?.setUserManuallyStopped(!nextState.active);
      respond(nextState);
      return false;
    }
    case 'SET_DISPLAY_MODE': {
      autoStart?.stopAllWatches();
      const nextState = translator.setDisplayMode(message.mode);
      autoStart?.setUserManuallyStopped(message.mode === 'off');
      respond(nextState);
      return false;
    }
    default:
      return false;
  }
});

void init();
