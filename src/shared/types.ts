export type ApiFormat = 'openai' | 'anthropic';

export type DisplayMode = 'bilingual' | 'target-only' | 'off';

export type TranslationTheme = 'subtle' | 'plain' | 'quote' | 'underline';

export interface ExtensionSettings {
  apiFormat: ApiFormat;
  baseUrl: string;
  apiKey: string;
  apiKeysByOrigin?: Record<string, string>;
  model: string;
  targetLang: string;
  theme: TranslationTheme;
  customPrompt: string;
  concurrency: number;
  batchMaxChars: number;
  batchMaxItems: number;
  autoTranslateAll: boolean;
  autoTranslateDomains: string[];
  excludedDomains: string[];
  customSiteRulesJson: string;
}

/**
 * Credential-free settings projection safe to share with Content Scripts.
 */
export interface PublicSettings {
  apiConfigured: boolean;
  configVersion: string;
  targetLang: string;
  theme: TranslationTheme;
  batchMaxChars: number;
  batchMaxItems: number;
  autoTranslateAll: boolean;
  autoTranslateDomains: string[];
  excludedDomains: string[];
  customSiteRulesJson: string;
}

export interface SiteRule {
  name: string;
  matches: string[];
  selectors: string[];
  atomicBlockSelectors?: string[];
  excludeSelectors?: string[];
  /**
   * 'append' injects <goooslate-translation> inside the matched element at the end.
   * 'after' injects <goooslate-translation> as the next sibling element (safer for React/X).
   */
  insertMode?: 'append' | 'after';
  minLength?: number;
  /**
   * True for mixed-language social/feed platforms (e.g. X, Reddit, GitHub) where UI chrome
   * may be in the target language while user posts are in foreign languages.
   */
  multilingual?: boolean;
}

export interface TranslateItemInput {
  id: string;
  text: string;
}

export interface TranslateItemResult {
  id: string;
  translation?: string;
  error?: string;
  fromCache?: boolean;
}

export interface PageState {
  active: boolean;
  displayMode: DisplayMode;
  theme: TranslationTheme;
  domain: string;
  translatedCount: number;
  pendingCount: number;
  matchedRule: string;
  skippedReason?: 'target-language';
}

export type RuntimeMessage =
  | {
      type: 'TRANSLATE_ITEMS';
      items: TranslateItemInput[];
    }
  | {
      type: 'GET_PUBLIC_SETTINGS';
    }
  | {
      type: 'PUBLIC_SETTINGS_UPDATED';
      settings: PublicSettings;
    }
  | {
      type: 'PATCH_SETTINGS';
      patch: Partial<ExtensionSettings>;
    }
  | {
      type: 'TEST_CONNECTION';
      settings: ExtensionSettings;
    }
  | {
      type: 'CLEAR_CACHE';
    }
  | {
      type: 'GET_CACHE_STATS';
    }
  | {
      type: 'GET_PAGE_STATE';
    }
  | {
      type: 'TOGGLE_TRANSLATION';
    }
  | {
      type: 'SET_DISPLAY_MODE';
      mode: DisplayMode;
    };

export interface TranslateItemsResponse {
  ok: boolean;
  results?: TranslateItemResult[];
  error?: string;
}

export interface TestConnectionResponse {
  ok: boolean;
  sample?: string;
  latencyMs?: number;
  error?: string;
}
