import type { ApiFormat, ExtensionSettings, TranslationTheme } from './types';

export interface ApiQuickTemplate {
  id: string;
  label: string;
  apiFormat: ApiFormat;
  baseUrl: string;
  model: string;
}

export const API_QUICK_TEMPLATES: ApiQuickTemplate[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    apiFormat: 'openai',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-flash',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    apiFormat: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-5.4-mini',
  },
  {
    id: 'claude',
    label: 'Claude',
    apiFormat: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-haiku-5-5',
  },
  {
    id: 'ollama',
    label: 'Ollama 本地',
    apiFormat: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:7b',
  },
];

export interface LanguageOption {
  code: string;
  label: string;
  promptName: string;
}

export const TARGET_LANGUAGES: LanguageOption[] = [
  { code: 'zh-CN', label: '简体中文', promptName: 'Simplified Chinese' },
  { code: 'zh-TW', label: '繁體中文', promptName: 'Traditional Chinese' },
  { code: 'en', label: 'English', promptName: 'English' },
  { code: 'ja', label: '日本語', promptName: 'Japanese' },
  { code: 'ko', label: '한국어', promptName: 'Korean' },
  { code: 'fr', label: 'Français', promptName: 'French' },
  { code: 'de', label: 'Deutsch', promptName: 'German' },
  { code: 'es', label: 'Español', promptName: 'Spanish' },
];

export const THEME_OPTIONS: { id: TranslationTheme; label: string }[] = [
  { id: 'subtle', label: '柔和（默认）' },
  { id: 'plain', label: '纯文本（无装饰）' },
  { id: 'quote', label: '引用线' },
  { id: 'underline', label: '下划线' },
];

export const DEFAULT_SETTINGS: ExtensionSettings = {
  apiFormat: 'openai',
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  model: 'deepseek-flash',
  targetLang: 'zh-CN',
  theme: 'subtle',
  customPrompt: '',
  concurrency: 3,
  batchMaxChars: 1600,
  batchMaxItems: 10,
  autoTranslateAll: false,
  autoTranslateDomains: [],
  excludedDomains: [],
  customSiteRulesJson: '',
};

export function getTargetLanguagePromptName(code: string): string {
  return TARGET_LANGUAGES.find((l) => l.code === code)?.promptName ?? code;
}
