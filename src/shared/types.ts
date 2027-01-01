export type ApiFormat = 'openai' | 'anthropic';

export type DisplayMode = 'bilingual' | 'target-only' | 'off';

export type SubtitleDisplayMode = 'bilingual' | 'target-only';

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
  autoStartYouTubeSubtitles: boolean;
  youtubeSubtitleMode: SubtitleDisplayMode;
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
  autoStartYouTubeSubtitles: boolean;
  youtubeSubtitleMode: SubtitleDisplayMode;
  customSiteRulesJson: string;
}

export interface SiteRule {
  name: string;
  matches: string[];
  selectors: string[];
  /** Built-in alternatives for individual missing elements, never read from custom JSON. */
  backupSelectors?: string[];
  /** Scoped prose selectors on known public reading pages, after layout settlement. */
  fallbackSelectors?: string[];
  restricted?: boolean;
  watchExpansion?: string;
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

export interface SubtitleContext {
  before?: string;
  after?: string;
}

export interface TranslateItemInput {
  id: string;
  text: string;
  context?: SubtitleContext;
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
  coverage?: {
    status: 'waiting' | 'unmatched' | 'filtered' | 'restricted' | 'normal' | 'supplemented' | 'fallback';
    matched: number;
    observed: number;
    recovered: number;
    failed: number;
  };
  skippedReason?: 'target-language';
  subtitles?: {
    mode: DisplayMode;
    status: 'off' | 'loading' | 'unavailable' | 'translating' | 'ready' | 'error';
    language?: string;
    automatic?: boolean;
    reason?: 'live' | 'ad';
    error?: string;
    sameLanguage?: boolean;
  };
}

export type SubtitleTopic = 'painting' | 'programming' | '3d';

export type RuntimeMessage =
  | {
      type: 'TRANSLATE_ITEMS';
      items: TranslateItemInput[];
      subtitles?: boolean;
      subtitleTopic?: SubtitleTopic;
      requestId?: string;
    }
  | {
      type: 'CANCEL_SUBTITLE_TRANSLATION';
      requestId: string;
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
      type: 'RESCAN_PAGE';
    }
  | {
      type: 'TOGGLE_TRANSLATION';
    }
  | {
      type: 'SET_DISPLAY_MODE';
      mode: DisplayMode;
    }
  | {
      type: 'SET_SUBTITLE_MODE';
      mode: DisplayMode;
    }
  | {
      type: 'RETRY_SUBTITLES';
    };

export interface TranslateItemsResponse {
  ok: boolean;
  results?: TranslateItemResult[];
  error?: string;
  retryAfterMs?: number;
}

export interface TestConnectionResponse {
  ok: boolean;
  sample?: string;
  latencyMs?: number;
  error?: string;
}
