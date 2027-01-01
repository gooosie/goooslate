import { DEFAULT_SETTINGS, THEME_OPTIONS } from './defaults';
import { hashString, normalizeBaseUrlIdentity } from './hash';
import { isApiConfigured } from './siteRules';
import type {
  ExtensionSettings,
  PublicSettings,
  RuntimeMessage,
  SubtitleDisplayMode,
  TranslationTheme,
} from './types';

const STORAGE_KEY = 'goooslate_settings';
const VALID_THEMES = new Set<string>(THEME_OPTIONS.map((t) => t.id));

let localWriteQueue: Promise<unknown> = Promise.resolve();

function normalizeTheme(theme: unknown): TranslationTheme {
  return typeof theme === 'string' && VALID_THEMES.has(theme)
    ? (theme as TranslationTheme)
    : DEFAULT_SETTINGS.theme;
}

function normalizeSubtitleMode(mode: unknown): SubtitleDisplayMode {
  return mode === 'target-only' ? 'target-only' : 'bilingual';
}

export function getUrlOriginKey(baseUrl: string): string | null {
  try {
    return new URL(baseUrl.trim()).origin.toLowerCase();
  } catch {
    return null;
  }
}

export function buildTranslationConfigVersion(
  settings: Pick<
    ExtensionSettings,
    'targetLang' | 'apiFormat' | 'baseUrl' | 'model' | 'customPrompt' | 'customSiteRulesJson'
  >
): string {
  return hashString(
    JSON.stringify([
      settings.targetLang,
      settings.apiFormat,
      normalizeBaseUrlIdentity(settings.baseUrl),
      settings.model.trim(),
      settings.customPrompt.trim(),
      settings.customSiteRulesJson.trim(),
    ])
  );
}

export function toPublicSettings(settings: ExtensionSettings): PublicSettings {
  return {
    apiConfigured: isApiConfigured(settings),
    configVersion: buildTranslationConfigVersion(settings),
    targetLang: settings.targetLang,
    theme: settings.theme,
    batchMaxChars: settings.batchMaxChars,
    batchMaxItems: settings.batchMaxItems,
    autoTranslateAll: settings.autoTranslateAll,
    autoTranslateDomains: settings.autoTranslateDomains,
    excludedDomains: settings.excludedDomains,
    autoStartYouTubeSubtitles: Boolean(settings.autoStartYouTubeSubtitles),
    youtubeSubtitleMode: normalizeSubtitleMode(settings.youtubeSubtitleMode),
    customSiteRulesJson: settings.customSiteRulesJson,
  };
}

export async function getSettings(): Promise<ExtensionSettings> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const stored = result[STORAGE_KEY] as Partial<ExtensionSettings> | undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...(stored ?? {}),
    theme: normalizeTheme(stored?.theme),
    autoStartYouTubeSubtitles: Boolean(stored?.autoStartYouTubeSubtitles),
    youtubeSubtitleMode: normalizeSubtitleMode(stored?.youtubeSubtitleMode),
    apiKeysByOrigin:
      stored?.apiKeysByOrigin && typeof stored.apiKeysByOrigin === 'object'
        ? { ...stored.apiKeysByOrigin }
        : {},
    autoTranslateDomains: Array.isArray(stored?.autoTranslateDomains)
      ? stored.autoTranslateDomains
      : DEFAULT_SETTINGS.autoTranslateDomains,
    excludedDomains: Array.isArray(stored?.excludedDomains)
      ? stored.excludedDomains
      : DEFAULT_SETTINGS.excludedDomains,
  };
}

/**
 * Authoritative serialized patch writer — executed directly inside Background Service Worker
 * (or locally in unit tests). Never drops concurrent field updates.
 */
export function applySettingsPatchSerialized(
  partial: Partial<ExtensionSettings>
): Promise<ExtensionSettings> {
  const task = localWriteQueue.then(async () => {
    const current = await getSettings();
    const prevOriginKey = getUrlOriginKey(current.baseUrl);
    const next: ExtensionSettings = {
      ...current,
      ...partial,
    };
    next.theme = normalizeTheme(next.theme);
    next.autoStartYouTubeSubtitles = Boolean(next.autoStartYouTubeSubtitles);
    next.youtubeSubtitleMode = normalizeSubtitleMode(next.youtubeSubtitleMode);

    const originKey = getUrlOriginKey(next.baseUrl);
    const keysMap = {
      ...(current.apiKeysByOrigin ?? {}),
      ...(partial.apiKeysByOrigin ?? {}),
    };
    if (originKey) {
      if (partial.apiKey !== undefined) {
        if (partial.apiKey.trim()) {
          keysMap[originKey] = partial.apiKey.trim();
        } else {
          delete keysMap[originKey];
        }
      } else if (originKey !== prevOriginKey) {
        // Switching baseUrl without supplying an explicit apiKey must not inherit the old origin's key
        next.apiKey = keysMap[originKey] ?? '';
      } else if (next.apiKey.trim() && !keysMap[originKey]) {
        keysMap[originKey] = next.apiKey.trim();
      }
    } else if (partial.apiKey === undefined && prevOriginKey !== null) {
      next.apiKey = '';
    }
    next.apiKeysByOrigin = keysMap;

    await chrome.storage.local.set({ [STORAGE_KEY]: next });
    return next;
  });

  localWriteQueue = task.catch(() => {
    // Keep queue alive if one write fails
  });
  return task;
}

/**
 * Save a field-level settings patch. In extension UI pages (Popup / Options),
 * routes through Background's single serialized PATCH_SETTINGS handler so
 * cross-context concurrent updates never clobber each other.
 */
export async function saveSettings(
  partial: Partial<ExtensionSettings>
): Promise<ExtensionSettings> {
  const isWindowUi =
    typeof window !== 'undefined' &&
    typeof chrome !== 'undefined' &&
    typeof chrome.runtime?.sendMessage === 'function';

  if (isWindowUi) {
    let res: { ok: boolean; settings?: ExtensionSettings; error?: string } | undefined;
    try {
      res = (await chrome.runtime.sendMessage({
        type: 'PATCH_SETTINGS',
        patch: partial,
      } satisfies RuntimeMessage)) as
        | { ok: boolean; settings?: ExtensionSettings; error?: string }
        | undefined;
    } catch {
      // Fall back to local serialized write (e.g. in unit tests without SW listener)
      return applySettingsPatchSerialized(partial);
    }

    if (res?.ok && res.settings) {
      return res.settings;
    }
    if (res && res.ok === false) {
      throw new Error(res.error || '保存设置失败');
    }
  }

  return applySettingsPatchSerialized(partial);
}

export function onSettingsChanged(
  callback: (next: ExtensionSettings) => void
): () => void {
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string
  ) => {
    if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
    const raw = changes[STORAGE_KEY].newValue as Partial<ExtensionSettings> | undefined;
    const next: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      ...(raw ?? {}),
      theme: normalizeTheme(raw?.theme),
      autoStartYouTubeSubtitles: Boolean(raw?.autoStartYouTubeSubtitles),
      youtubeSubtitleMode: normalizeSubtitleMode(raw?.youtubeSubtitleMode),
      apiKeysByOrigin:
        raw?.apiKeysByOrigin && typeof raw.apiKeysByOrigin === 'object'
          ? { ...raw.apiKeysByOrigin }
          : {},
      autoTranslateDomains: Array.isArray(raw?.autoTranslateDomains)
        ? raw.autoTranslateDomains
        : DEFAULT_SETTINGS.autoTranslateDomains,
      excludedDomains: Array.isArray(raw?.excludedDomains)
        ? raw.excludedDomains
        : DEFAULT_SETTINGS.excludedDomains,
    };
    callback(next);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
