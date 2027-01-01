import type { ExtensionSettings, TranslationTheme } from './types';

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

export interface ThemeOption {
  id: TranslationTheme;
  label: string;
  shortLabel: string;
  badge?: string;
  description: string;
  previewNote: string;
}

export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'subtle',
    label: '柔和（默认）',
    shortLabel: '柔和',
    badge: '默认',
    description: '轻度柔化，融入原文',
    previewNote: '轻度柔化（86% 透明度）',
  },
  {
    id: 'plain',
    label: '纯文本（无装饰）',
    shortLabel: '纯文本',
    description: '同色混排，无装饰',
    previewNote: '与原文同色，无额外装饰',
  },
  {
    id: 'quote',
    label: '引用线',
    shortLabel: '引用线',
    description: '左侧蓝线与浅色底纹',
    previewNote: '左侧蓝色引用线与浅色底纹',
  },
  {
    id: 'underline',
    label: '下划线',
    shortLabel: '下划线',
    description: '蓝色虚线轻量标注',
    previewNote: '蓝色虚线下划线标注',
  },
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
  autoStartYouTubeSubtitles: false,
  youtubeSubtitleMode: 'bilingual',
  customSiteRulesJson: '',
};

export function getTargetLanguagePromptName(code: string): string {
  return TARGET_LANGUAGES.find((l) => l.code === code)?.promptName ?? code;
}
