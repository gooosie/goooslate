import { isApiConfigured } from '@shared/siteRules';
import {
  applySettingsPatchSerialized,
  getSettings,
  onSettingsChanged,
  toPublicSettings,
} from '@shared/storage';
import type {
  ExtensionSettings,
  PublicSettings,
  RuntimeMessage,
  TranslateItemInput,
  TranslateItemsResponse,
} from '@shared/types';
import { translationCache } from './cache';
import { testProviderConnection } from './providers';
import { translateItems } from './translator';

const CONTEXT_MENU_ID = 'goooslate-toggle-page';
const MAX_ITEMS_PER_REQUEST = 64;
const MAX_TOTAL_CHARS_PER_REQUEST = 60_000;

function restrictStorageToTrustedContexts(): void {
  try {
    chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
  } catch {
    // Older Chromium versions may not support setAccessLevel
  }
}

restrictStorageToTrustedContexts();

chrome.runtime.onInstalled.addListener(() => {
  restrictStorageToTrustedContexts();
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: 'GoooSlate: 切换当前页双语翻译',
      contexts: ['page', 'selection'],
    });
  });
});

// Broadcast sanitized PublicSettings (without API Key) to all tabs whenever settings change
onSettingsChanged((next) => {
  const pub = toPublicSettings(next);
  chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] }, (tabs) => {
    for (const tab of tabs) {
      if (tab.id === undefined) continue;
      chrome.tabs
        .sendMessage(tab.id, {
          type: 'PUBLIC_SETTINGS_UPDATED',
          settings: pub,
        } satisfies RuntimeMessage)
        .catch(() => {
          // Tab might not have content script injected yet
        });
    }
  });
});

async function sendToggleToTab(tabId?: number): Promise<void> {
  const settings = await getSettings();
  if (!isApiConfigured(settings)) {
    chrome.runtime.openOptionsPage();
    return;
  }

  let targetTabId = tabId;
  if (targetTabId === undefined) {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTabId = activeTab?.id;
  }
  if (targetTabId === undefined) return;
  try {
    await chrome.tabs.sendMessage(targetTabId, {
      type: 'TOGGLE_TRANSLATION',
    } satisfies RuntimeMessage);
  } catch {
    // Tab might be a chrome:// page or not yet injected
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === CONTEXT_MENU_ID) {
    void sendToggleToTab(tab?.id);
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-translate') {
    void sendToggleToTab();
  }
});

function isFromThisExtension(sender: chrome.runtime.MessageSender): boolean {
  return sender.id === chrome.runtime.id;
}

function isTrustedExtensionPage(sender: chrome.runtime.MessageSender): boolean {
  if (!isFromThisExtension(sender)) return false;
  if (sender.tab) {
    const extPrefix = chrome.runtime.getURL('');
    return Boolean(sender.url && sender.url.startsWith(extPrefix));
  }
  return true;
}

function validateTranslateItems(rawItems: unknown): TranslateItemInput[] | string {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return '待翻译列表为空';
  }
  if (rawItems.length > MAX_ITEMS_PER_REQUEST) {
    return `单次请求段落数超限 (最多 ${MAX_ITEMS_PER_REQUEST} 段)`;
  }
  let totalChars = 0;
  const validated: TranslateItemInput[] = [];
  for (const item of rawItems) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof (item as TranslateItemInput).id !== 'string' ||
      typeof (item as TranslateItemInput).text !== 'string'
    ) {
      return '待翻译消息格式无效';
    }
    const id = (item as TranslateItemInput).id.trim();
    const text = (item as TranslateItemInput).text;
    if (!id || !text.trim()) continue;
    totalChars += text.length;
    if (totalChars > MAX_TOTAL_CHARS_PER_REQUEST) {
      return '单次请求字符数超限';
    }
    validated.push({ id, text });
  }
  if (validated.length === 0) {
    return '待翻译文本为空';
  }
  return validated;
}

chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
  if (!isFromThisExtension(sender) || !message || typeof message !== 'object') {
    return false;
  }

  if (message.type === 'GET_PUBLIC_SETTINGS') {
    (async () => {
      const settings = await getSettings();
      sendResponse({ ok: true, settings: toPublicSettings(settings) } satisfies {
        ok: boolean;
        settings: PublicSettings;
      });
    })();
    return true;
  }

  if (message.type === 'TRANSLATE_ITEMS') {
    (async () => {
      try {
        const validated = validateTranslateItems(message.items);
        if (typeof validated === 'string') {
          sendResponse({ ok: false, error: validated } satisfies TranslateItemsResponse);
          return;
        }
        const settings = await getSettings();
        if (!isApiConfigured(settings)) {
          sendResponse({
            ok: false,
            error: '未配置 API Key 或接口地址，请先在设置中填写。',
          } satisfies TranslateItemsResponse);
          return;
        }
        const results = await translateItems(validated, settings);
        sendResponse({ ok: true, results } satisfies TranslateItemsResponse);
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        } satisfies TranslateItemsResponse);
      }
    })();
    return true;
  }

  // Privileged operations: only allowed from trusted extension pages (Options / Popup)
  if (message.type === 'PATCH_SETTINGS') {
    if (!isTrustedExtensionPage(sender)) {
      sendResponse({ ok: false, error: '未授权的调用来源' });
      return false;
    }
    if (!message.patch || typeof message.patch !== 'object' || Array.isArray(message.patch)) {
      sendResponse({ ok: false, error: '无效的设置补丁' });
      return false;
    }
    (async () => {
      try {
        const next = await applySettingsPatchSerialized(
          message.patch as Partial<ExtensionSettings>
        );
        sendResponse({ ok: true, settings: next });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return true;
  }

  if (message.type === 'TEST_CONNECTION') {
    if (!isTrustedExtensionPage(sender)) {
      sendResponse({ ok: false, error: '未授权的调用来源' });
      return false;
    }
    (async () => {
      const result = await testProviderConnection(message.settings);
      sendResponse(result);
    })();
    return true;
  }

  if (message.type === 'CLEAR_CACHE') {
    if (!isTrustedExtensionPage(sender)) {
      sendResponse({ ok: false, error: '未授权的调用来源' });
      return false;
    }
    (async () => {
      await translationCache.clear();
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message.type === 'GET_CACHE_STATS') {
    if (!isTrustedExtensionPage(sender)) {
      sendResponse({ ok: false, error: '未授权的调用来源' });
      return false;
    }
    (async () => {
      const stats = await translationCache.getStats();
      sendResponse({ ok: true, ...stats });
    })();
    return true;
  }

  return false;
});
