import {
  TARGET_LANGUAGES,
  THEME_OPTIONS,
} from '@shared/defaults';
import { isLoopbackBaseUrl, validateCustomSiteRules } from '@shared/siteRules';
import { getSettings, getUrlOriginKey, onSettingsChanged, saveSettings } from '@shared/storage';
import type {
  ApiFormat,
  ExtensionSettings,
  RuntimeMessage,
  SubtitleDisplayMode,
  TestConnectionResponse,
  TranslationTheme,
} from '@shared/types';
import {
  assertSafeEndpointUrl,
  resolveAnthropicEndpoint,
  resolveOpenAiEndpoint,
} from '../background/providers';

const form = document.getElementById('settings-form') as HTMLFormElement;
const apiFormatGroup = document.getElementById('api-format-group') as HTMLDivElement;
const baseUrlInput = document.getElementById('base-url') as HTMLInputElement;
const endpointPreview = document.getElementById('endpoint-preview') as HTMLParagraphElement;
const apiKeyInput = document.getElementById('api-key') as HTMLInputElement;
const apiKeyHint = document.getElementById('api-key-hint') as HTMLParagraphElement;
const toggleKeyBtn = document.getElementById('toggle-key-btn') as HTMLButtonElement;
const modelInput = document.getElementById('model') as HTMLInputElement;
const targetLangSelect = document.getElementById('target-lang') as HTMLSelectElement;
const themeGroup = document.getElementById('theme-group') as HTMLDivElement;
const themePreviewBadge = document.getElementById('theme-preview-badge') as HTMLSpanElement;
const themePreviewLang = document.getElementById('theme-preview-lang') as HTMLSpanElement;
const themePreviewSource = document.getElementById('theme-preview-source') as HTMLParagraphElement;
const themePreviewTranslation = document.getElementById('theme-preview-translation') as HTMLDivElement;
const themePreviewTarget = document.getElementById('theme-preview-target') as HTMLSpanElement;
const autoTranslateAllInput = document.getElementById('auto-translate-all') as HTMLInputElement;
const youtubeAutoModeGroup = document.getElementById('youtube-auto-mode-group') as HTMLDivElement;
const youtubeAutoModeHint = document.getElementById('youtube-auto-mode-hint') as HTMLSpanElement;
const concurrencyInput = document.getElementById('concurrency') as HTMLInputElement;
const batchMaxItemsInput = document.getElementById('batch-max-items') as HTMLInputElement;
const customPromptInput = document.getElementById('custom-prompt') as HTMLTextAreaElement;
const excludedDomainsInput = document.getElementById('excluded-domains') as HTMLTextAreaElement;
const autoDomainsInput = document.getElementById('auto-domains') as HTMLTextAreaElement;
const autoDomainsField = document.getElementById('auto-domains-field') as HTMLDivElement;
const excludedDomainsField = document.getElementById('excluded-domains-field') as HTMLDivElement;
const autoDomainsBadge = document.getElementById('auto-domains-badge') as HTMLSpanElement;
const excludedDomainsBadge = document.getElementById('excluded-domains-badge') as HTMLSpanElement;
const detailsCard = document.querySelector('details.details-card') as HTMLDetailsElement;
const customRulesInput = document.getElementById('custom-rules') as HTMLTextAreaElement;
const rulesHint = document.getElementById('rules-hint') as HTMLParagraphElement;
const testBtn = document.getElementById('test-btn') as HTMLButtonElement;
const testResult = document.getElementById('test-result') as HTMLSpanElement;
const clearCacheBtn = document.getElementById('clear-cache-btn') as HTMLButtonElement;
const cacheStats = document.getElementById('cache-stats') as HTMLSpanElement;
const submitBar = document.getElementById('submit-bar') as HTMLDivElement;
const saveToast = document.getElementById('save-toast') as HTMLSpanElement;
const saveHint = document.getElementById('save-hint') as HTMLSpanElement;

const DEFAULT_RULES_HINT = '留空则使用内置站点规则。';
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
const SAVE_SHORTCUT = IS_MAC ? '⌘S' : 'Ctrl+S';

type EditableField = keyof Omit<ExtensionSettings, 'apiKeysByOrigin' | 'batchMaxChars'>;
type YouTubeAutoOption = 'off' | SubtitleDisplayMode;

const YOUTUBE_AUTO_OPTIONS: YouTubeAutoOption[] = ['off', 'bilingual', 'target-only'];

const CONTROL_TO_FIELD: Record<string, EditableField> = {
  'base-url': 'baseUrl',
  'api-key': 'apiKey',
  model: 'model',
  'target-lang': 'targetLang',
  'auto-translate-all': 'autoTranslateAll',
  concurrency: 'concurrency',
  'batch-max-items': 'batchMaxItems',
  'custom-prompt': 'customPrompt',
  'excluded-domains': 'excludedDomains',
  'auto-domains': 'autoTranslateDomains',
  'custom-rules': 'customSiteRulesJson',
};

const PREVIEW_SAMPLES: Record<string, { source: string; target: string }> = {
  'zh-CN': {
    source:
      'Reading foreign articles works best when translations blend naturally into the layout.',
    target:
      '阅读外文文章时，最舒适的译文应当自然融入页面排版，既能随时对照，也不会打断阅读节奏。',
  },
  'zh-TW': {
    source:
      'Reading foreign articles works best when translations blend naturally into the layout.',
    target:
      '閱讀外文文章時，最舒適的譯文應當自然融入頁面排版，既能隨時對照，也不會打斷閱讀節奏。',
  },
  en: {
    source:
      '阅读外文文章时，最舒适的译文应当自然融入页面排版，既能随时对照，也不会打断阅读节奏。',
    target:
      'Reading foreign articles works best when translations blend naturally into the layout without breaking your reading flow.',
  },
  ja: {
    source:
      'Reading foreign articles works best when translations blend naturally into the layout.',
    target:
      '外国語の記事を読むときは、翻訳がレイアウトに自然に溶け込み、読書の流れを妨げないのが最も快適です。',
  },
  ko: {
    source:
      'Reading foreign articles works best when translations blend naturally into the layout.',
    target:
      '외국어 기사를 읽을 때는 번역문이 페이지 레이아웃에 자연스럽게 어우러져 읽기 흐름을 방해하지 않는 것이 가장 편안합니다.',
  },
  fr: {
    source:
      'Reading foreign articles works best when translations blend naturally into the layout.',
    target:
      'La lecture d’articles étrangers est plus agréable lorsque la traduction s’intègre naturellement à la mise en page.',
  },
  de: {
    source:
      'Reading foreign articles works best when translations blend naturally into the layout.',
    target:
      'Fremdsprachige Artikel lesen sich am angenehmsten, wenn sich die Übersetzung natürlich in das Seitenlayout einfügt.',
  },
  es: {
    source:
      'Reading foreign articles works best when translations blend naturally into the layout.',
    target:
      'Leer artículos en otro idioma resulta más cómodo cuando la traducción se integra de forma natural en el diseño.',
  },
};

const dirtyFields = new Set<EditableField>();
let currentApiFormat: ApiFormat = 'openai';
let currentTheme: TranslationTheme = 'subtle';
let currentAutoYouTubeSubtitles = false;
let currentYouTubeSubtitleMode: SubtitleDisplayMode = 'bilingual';
let apiKeysByOrigin: Record<string, string> = {};
let persistedOriginKeys = new Set<string>();
let lastOriginKey: string | null = null;

function createCheckIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '10');
  svg.setAttribute('height', '10');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '3.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const poly = document.createElementNS(ns, 'polyline');
  poly.setAttribute('points', '20 6 9 17 4 12');
  svg.appendChild(poly);
  return svg;
}

function populateSelects(): void {
  targetLangSelect.innerHTML = '';
  for (const lang of TARGET_LANGUAGES) {
    const opt = document.createElement('option');
    opt.value = lang.code;
    opt.textContent = lang.label;
    targetLangSelect.appendChild(opt);
  }

  themeGroup.innerHTML = '';
  for (const theme of THEME_OPTIONS) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'theme-card';
    card.dataset.theme = theme.id;
    card.setAttribute('role', 'radio');
    card.setAttribute('aria-checked', 'false');

    const check = document.createElement('span');
    check.className = 'theme-check';
    check.setAttribute('aria-hidden', 'true');
    check.appendChild(createCheckIcon());

    const swatch = document.createElement('span');
    swatch.className = 'theme-swatch';
    swatch.setAttribute('aria-hidden', 'true');

    const swatchSrc = document.createElement('span');
    swatchSrc.className = 'swatch-src';
    swatchSrc.textContent = 'Read clearly';

    const swatchTgt = document.createElement('span');
    swatchTgt.className = 'swatch-tgt';
    swatchTgt.dataset.swatch = theme.id;

    const swatchTgtInner = document.createElement('span');
    swatchTgtInner.className = 'swatch-tgt-inner';
    swatchTgtInner.textContent = '双语译文示例';

    swatchTgt.appendChild(swatchTgtInner);
    swatch.appendChild(check);
    swatch.appendChild(swatchSrc);
    swatch.appendChild(swatchTgt);

    const meta = document.createElement('span');
    meta.className = 'theme-card-meta';

    const titleRow = document.createElement('span');
    titleRow.className = 'theme-card-title-row';

    const title = document.createElement('span');
    title.className = 'theme-card-title';
    title.textContent = theme.shortLabel;
    titleRow.appendChild(title);

    if (theme.badge) {
      const pill = document.createElement('span');
      pill.className = 'theme-default-pill';
      pill.textContent = theme.badge;
      titleRow.appendChild(pill);
    }

    const desc = document.createElement('span');
    desc.className = 'theme-card-desc';
    desc.textContent = theme.description;

    meta.appendChild(titleRow);
    meta.appendChild(desc);

    card.appendChild(swatch);
    card.appendChild(meta);
    themeGroup.appendChild(card);
  }
}

function updateThemePreview(): void {
  const themeMeta = THEME_OPTIONS.find((item) => item.id === currentTheme) ?? THEME_OPTIONS[0];
  const langCode = targetLangSelect.value || 'zh-CN';
  const langMeta = TARGET_LANGUAGES.find((item) => item.code === langCode) ?? TARGET_LANGUAGES[0];
  const sample = PREVIEW_SAMPLES[langCode] ?? PREVIEW_SAMPLES['zh-CN'];

  themePreviewTranslation.dataset.theme = currentTheme;
  themePreviewBadge.textContent = `${themeMeta.shortLabel} · ${themeMeta.previewNote}`;
  themePreviewLang.textContent = langMeta.label;
  themePreviewSource.textContent = sample.source;
  themePreviewTarget.textContent = sample.target;
  themePreviewTarget.setAttribute('lang', langCode);
}

function setTheme(theme: TranslationTheme, markDirty = false): void {
  const changed = currentTheme !== theme;
  currentTheme = theme;

  const cards = themeGroup.querySelectorAll<HTMLButtonElement>('.theme-card');
  for (const card of Array.from(cards)) {
    const active = card.dataset.theme === theme;
    card.classList.toggle('active', active);
    card.setAttribute('aria-checked', String(active));
    card.tabIndex = active ? 0 : -1;
  }

  updateThemePreview();

  if (markDirty && changed) {
    markFieldDirty('theme');
  }
}

function getActiveYouTubeAutoOption(): YouTubeAutoOption {
  return currentAutoYouTubeSubtitles ? currentYouTubeSubtitleMode : 'off';
}

function renderYouTubeAutoMode(): void {
  const activeOption = getActiveYouTubeAutoOption();
  const buttons = youtubeAutoModeGroup.querySelectorAll<HTMLButtonElement>('.seg-btn');
  for (const btn of Array.from(buttons)) {
    const active = btn.dataset.ytMode === activeOption;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
    btn.tabIndex = active ? 0 : -1;
  }

  if (activeOption === 'off') {
    youtubeAutoModeHint.textContent = '默认手动开启，可在观看 YouTube 时随时从弹窗开启';
  } else if (activeOption === 'target-only') {
    youtubeAutoModeHint.textContent = '进入桌面版视频页时自动开启仅译文字幕';
  } else {
    youtubeAutoModeHint.textContent = '进入桌面版视频页时自动开启双语字幕';
  }
}

function setYouTubeAutoOption(option: YouTubeAutoOption, markDirty = false): void {
  if (option === 'off') {
    const changed = currentAutoYouTubeSubtitles !== false;
    currentAutoYouTubeSubtitles = false;
    renderYouTubeAutoMode();
    if (markDirty && changed) {
      markFieldDirty('autoStartYouTubeSubtitles');
    }
    return;
  }

  const autoChanged = currentAutoYouTubeSubtitles !== true;
  const modeChanged = currentYouTubeSubtitleMode !== option;
  currentAutoYouTubeSubtitles = true;
  currentYouTubeSubtitleMode = option;
  renderYouTubeAutoMode();

  if (markDirty) {
    if (autoChanged) markFieldDirty('autoStartYouTubeSubtitles');
    if (modeChanged) markFieldDirty('youtubeSubtitleMode');
  }
}

function setApiFormat(format: ApiFormat, markDirty = false): void {
  const changed = currentApiFormat !== format;
  currentApiFormat = format;

  const buttons = apiFormatGroup.querySelectorAll<HTMLButtonElement>('.seg-btn');
  for (const btn of Array.from(buttons)) {
    const active = btn.dataset.format === format;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
    btn.tabIndex = active ? 0 : -1;
  }

  if (format === 'anthropic') {
    baseUrlInput.placeholder = 'https://api.example.com';
    modelInput.placeholder = '输入模型名称';
  } else {
    baseUrlInput.placeholder = 'https://api.example.com/v1';
    modelInput.placeholder = '输入模型名称';
  }

  if (markDirty && changed) {
    markFieldDirty('apiFormat');
    clearTestResult();
  }
  updateEndpointPreview();
}

function clearTestResult(): void {
  if (!testResult.textContent) return;
  testResult.textContent = '';
  testResult.className = 'test-result';
}

function updateApiKeyHint(): void {
  if (isLoopbackBaseUrl(baseUrlInput.value)) {
    apiKeyHint.textContent = '检测到本地地址，API Key 可留空。';
  } else {
    apiKeyHint.textContent = '本地接口可留空，密钥仅保存在当前浏览器本地。';
  }
}

function updateEndpointPreview(): void {
  const raw = baseUrlInput.value.trim();
  if (!raw) {
    endpointPreview.textContent = '';
    endpointPreview.style.color = '';
    return;
  }
  try {
    const resolved =
      currentApiFormat === 'anthropic'
        ? resolveAnthropicEndpoint(raw)
        : resolveOpenAiEndpoint(raw);
    endpointPreview.textContent = `实际请求端点: ${resolved}`;
    endpointPreview.style.color = '';
  } catch (err) {
    endpointPreview.textContent = err instanceof Error ? err.message : '无效的 URL';
    endpointPreview.style.color = 'var(--err)';
  }
}

/**
 * Isolate API keys by URL origin on committed URL changes so switching providers
 * never leaks one saved provider's key to another origin, while fixing a URL typo
 * after pasting a fresh key does not wipe what the user just typed.
 */
function syncKeyForCurrentOrigin(): void {
  const nextOrigin = getUrlOriginKey(baseUrlInput.value);
  if (!nextOrigin || nextOrigin === lastOriginKey) return;

  const trimmedKey = apiKeyInput.value.trim();
  const prevWasPersisted = Boolean(lastOriginKey && persistedOriginKeys.has(lastOriginKey));
  if (prevWasPersisted && lastOriginKey) {
    if (trimmedKey) {
      apiKeysByOrigin[lastOriginKey] = trimmedKey;
    } else {
      delete apiKeysByOrigin[lastOriginKey];
    }
    apiKeyInput.value = apiKeysByOrigin[nextOrigin] ?? '';
    dirtyFields.add('apiKey');
  } else if (apiKeysByOrigin[nextOrigin]) {
    apiKeyInput.value = apiKeysByOrigin[nextOrigin];
    dirtyFields.add('apiKey');
  }
  lastOriginKey = nextOrigin;
}

function collectFullDraftSettings(): ExtensionSettings {
  const autoTranslateDomains = autoDomainsInput.value
    .split('\n')
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean);
  const excludedDomains = excludedDomainsInput.value
    .split('\n')
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean);

  return {
    apiFormat: currentApiFormat,
    baseUrl: baseUrlInput.value.trim(),
    apiKey: apiKeyInput.value.trim(),
    model: modelInput.value.trim(),
    targetLang: targetLangSelect.value,
    theme: currentTheme,
    concurrency: Math.max(1, Math.min(8, Number(concurrencyInput.value) || 3)),
    batchMaxChars: 1600,
    batchMaxItems: Math.max(1, Math.min(20, Number(batchMaxItemsInput.value) || 10)),
    customPrompt: customPromptInput.value.trim(),
    autoTranslateAll: autoTranslateAllInput.checked,
    autoTranslateDomains,
    excludedDomains,
    autoStartYouTubeSubtitles: currentAutoYouTubeSubtitles,
    youtubeSubtitleMode: currentYouTubeSubtitleMode,
    customSiteRulesJson: customRulesInput.value.trim(),
  };
}

/**
 * Build a field-level PATCH containing ONLY the fields edited in this Options tab
 * so saving never overwrites changes made concurrently in Popup or another tab.
 */
function collectDirtyPatch(): Partial<ExtensionSettings> {
  const full = collectFullDraftSettings();
  const patch: Partial<ExtensionSettings> = {};
  for (const field of dirtyFields) {
    (patch as Record<string, unknown>)[field] = full[field];
  }
  if (dirtyFields.has('apiKey') || dirtyFields.has('baseUrl')) {
    patch.apiKeysByOrigin = { ...apiKeysByOrigin };
  }
  return patch;
}

function updateDomainListBadges(): void {
  const allOn = autoTranslateAllInput.checked;
  autoDomainsBadge.textContent = allOn ? '关闭全站自动时生效' : '当前生效';
  autoDomainsBadge.classList.toggle('muted', allOn);
  autoDomainsField.classList.toggle('dimmed', allOn);

  excludedDomainsBadge.textContent = '始终优先排除';
  excludedDomainsBadge.classList.remove('muted');
  excludedDomainsField.classList.remove('dimmed');
}

function markFieldDirty(field?: EditableField): void {
  if (field) {
    dirtyFields.add(field);
  }
  submitBar.classList.remove('has-toast');
  submitBar.classList.add('is-dirty');
  saveToast.className = 'save-toast dirty';
  saveToast.textContent = `有未保存的更改（${SAVE_SHORTCUT} 保存）`;
}

function showValidationToast(text: string): void {
  submitBar.classList.add('is-dirty');
  saveToast.className = 'save-toast err';
  saveToast.textContent = text;
}

function showToast(text: string): void {
  dirtyFields.clear();
  submitBar.classList.remove('is-dirty');
  submitBar.classList.add('has-toast');
  saveToast.className = 'save-toast';
  saveToast.textContent = text;
  window.setTimeout(() => {
    if (dirtyFields.size === 0 && saveToast.textContent === text) {
      saveToast.textContent = '';
      submitBar.classList.remove('has-toast');
    }
  }, 2600);
}

const onControlMutated = (event: Event) => {
  const target = event.target as HTMLElement | null;
  const field = target?.id ? CONTROL_TO_FIELD[target.id] : undefined;
  markFieldDirty(field);
};

form.addEventListener('input', onControlMutated);
form.addEventListener('change', onControlMutated);
autoTranslateAllInput.addEventListener('change', updateDomainListBadges);
targetLangSelect.addEventListener('change', updateThemePreview);

themeGroup.addEventListener('click', (event) => {
  const card = (event.target as HTMLElement).closest<HTMLButtonElement>('.theme-card');
  const theme = card?.dataset.theme as TranslationTheme | undefined;
  if (!theme) return;
  setTheme(theme, true);
});

themeGroup.addEventListener('keydown', (event) => {
  if (
    event.key !== 'ArrowLeft' &&
    event.key !== 'ArrowRight' &&
    event.key !== 'ArrowUp' &&
    event.key !== 'ArrowDown'
  ) {
    return;
  }
  event.preventDefault();
  const themes = THEME_OPTIONS.map((item) => item.id);
  const idx = Math.max(0, themes.indexOf(currentTheme));
  const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
  const nextTheme = themes[(idx + delta + themes.length) % themes.length];
  setTheme(nextTheme, true);
  themeGroup.querySelector<HTMLButtonElement>(`.theme-card[data-theme="${nextTheme}"]`)?.focus();
});

youtubeAutoModeGroup.addEventListener('click', (event) => {
  const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('.seg-btn');
  const option = btn?.dataset.ytMode as YouTubeAutoOption | undefined;
  if (!option) return;
  setYouTubeAutoOption(option, true);
});

youtubeAutoModeGroup.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const current = getActiveYouTubeAutoOption();
  const idx = Math.max(0, YOUTUBE_AUTO_OPTIONS.indexOf(current));
  const delta = event.key === 'ArrowRight' ? 1 : -1;
  const nextOption =
    YOUTUBE_AUTO_OPTIONS[(idx + delta + YOUTUBE_AUTO_OPTIONS.length) % YOUTUBE_AUTO_OPTIONS.length];
  setYouTubeAutoOption(nextOption, true);
  youtubeAutoModeGroup
    .querySelector<HTMLButtonElement>(`.seg-btn[data-yt-mode="${nextOption}"]`)
    ?.focus();
});

window.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    form.requestSubmit();
  }
});

apiFormatGroup.addEventListener('click', (event) => {
  const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('.seg-btn');
  const format = btn?.dataset.format as ApiFormat | undefined;
  if (!format) return;
  setApiFormat(format, true);
});

apiFormatGroup.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const nextFormat: ApiFormat = currentApiFormat === 'openai' ? 'anthropic' : 'openai';
  setApiFormat(nextFormat, true);
  const nextBtn = apiFormatGroup.querySelector<HTMLButtonElement>(
    `.seg-btn[data-format="${nextFormat}"]`
  );
  nextBtn?.focus();
});

baseUrlInput.addEventListener('input', () => {
  clearTestResult();
  updateEndpointPreview();
  updateApiKeyHint();
});

baseUrlInput.addEventListener('change', () => {
  syncKeyForCurrentOrigin();
  updateEndpointPreview();
  updateApiKeyHint();
});

modelInput.addEventListener('input', clearTestResult);
apiKeyInput.addEventListener('input', clearTestResult);

customRulesInput.addEventListener('input', () => {
  if (rulesHint.style.color || rulesHint.textContent !== DEFAULT_RULES_HINT) {
    rulesHint.textContent = DEFAULT_RULES_HINT;
    rulesHint.style.color = '';
  }
});

toggleKeyBtn.addEventListener('click', () => {
  const isPassword = apiKeyInput.type === 'password';
  apiKeyInput.type = isPassword ? 'text' : 'password';
  toggleKeyBtn.textContent = isPassword ? '隐藏' : '显示';
  toggleKeyBtn.setAttribute('aria-pressed', String(isPassword));
  toggleKeyBtn.setAttribute('aria-label', isPassword ? '隐藏 API Key' : '显示 API Key');
});

window.addEventListener('beforeunload', (event) => {
  if (dirtyFields.size > 0) {
    event.preventDefault();
    event.returnValue = '';
  }
});

testBtn.addEventListener('click', async () => {
  const draft = collectFullDraftSettings();
  testBtn.disabled = true;
  testResult.className = 'test-result';
  testResult.textContent = '测试连接中...';

  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'TEST_CONNECTION',
      settings: draft,
    } satisfies RuntimeMessage)) as TestConnectionResponse;

    if (res.ok) {
      testResult.className = 'test-result ok';
      const saveTip = dirtyFields.size > 0 ? '（记得点击下方保存设置）' : '';
      testResult.textContent = `连接成功 (${res.latencyMs}ms): "${res.sample}"${saveTip}`;
    } else {
      testResult.className = 'test-result err';
      testResult.textContent = `连接失败: ${res.error ?? '未知错误'}`;
    }
  } catch (err) {
    testResult.className = 'test-result err';
    testResult.textContent = `测试异常: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    testBtn.disabled = false;
  }
});

async function refreshCacheStats(): Promise<void> {
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'GET_CACHE_STATS',
    } satisfies RuntimeMessage)) as { ok: boolean; memoryCount: number; dbCount: number };
    if (res?.ok) {
      cacheStats.textContent = `当前已缓存 ${Math.max(res.memoryCount, res.dbCount)} 条译文`;
    }
  } catch {
    // ignore
  }
}

clearCacheBtn.addEventListener('click', async () => {
  clearCacheBtn.disabled = true;
  try {
    await chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' } satisfies RuntimeMessage);
    cacheStats.textContent = '缓存已清空';
  } finally {
    clearCacheBtn.disabled = false;
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  try {
    assertSafeEndpointUrl(baseUrlInput.value);
  } catch (err) {
    endpointPreview.textContent = err instanceof Error ? err.message : 'API Base URL 无效';
    endpointPreview.style.color = 'var(--err)';
    showValidationToast('请先修正 API Base URL');
    baseUrlInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    baseUrlInput.focus();
    return;
  }

  if (!modelInput.value.trim()) {
    showValidationToast('请先填写模型名称');
    modelInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    modelInput.focus();
    return;
  }

  const rawRules = customRulesInput.value.trim();
  if (rawRules) {
    const validation = validateCustomSiteRules(rawRules);
    if (validation.errors.length > 0) {
      detailsCard.open = true;
      rulesHint.textContent = `规则校验失败: ${validation.errors[0]}`;
      rulesHint.style.color = 'var(--err)';
      showValidationToast('请先修正高级选项中的自定义规则');
      customRulesInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
      customRulesInput.focus();
      return;
    }
    rulesHint.textContent = `自定义站点规则校验通过（共 ${validation.rules.length} 条）。`;
    rulesHint.style.color = '';
  } else {
    rulesHint.textContent = DEFAULT_RULES_HINT;
    rulesHint.style.color = '';
  }

  const patch = dirtyFields.size > 0 ? collectDirtyPatch() : {};
  const saved = await saveSettings(patch);
  apiKeysByOrigin = { ...(saved.apiKeysByOrigin ?? {}) };
  persistedOriginKeys = new Set(Object.keys(apiKeysByOrigin));
  lastOriginKey = getUrlOriginKey(saved.baseUrl);
  showToast('✓ 设置已保存');
  syncNonDirtyControls(saved);
});

function syncNonDirtyControls(next: ExtensionSettings): void {
  apiKeysByOrigin = { ...(next.apiKeysByOrigin ?? {}) };
  persistedOriginKeys = new Set(Object.keys(apiKeysByOrigin));
  if (!dirtyFields.has('apiFormat')) setApiFormat(next.apiFormat, false);
  if (!dirtyFields.has('baseUrl')) {
    baseUrlInput.value = next.baseUrl;
    lastOriginKey = getUrlOriginKey(next.baseUrl);
  }
  if (!dirtyFields.has('apiKey')) apiKeyInput.value = next.apiKey;
  if (!dirtyFields.has('model')) modelInput.value = next.model;
  if (!dirtyFields.has('targetLang')) targetLangSelect.value = next.targetLang;
  if (!dirtyFields.has('theme')) setTheme(next.theme, false);
  if (!dirtyFields.has('autoTranslateAll')) autoTranslateAllInput.checked = next.autoTranslateAll;
  if (!dirtyFields.has('autoStartYouTubeSubtitles')) {
    currentAutoYouTubeSubtitles = next.autoStartYouTubeSubtitles;
  }
  if (!dirtyFields.has('youtubeSubtitleMode')) {
    currentYouTubeSubtitleMode = next.youtubeSubtitleMode;
  }
  renderYouTubeAutoMode();
  if (!dirtyFields.has('concurrency')) concurrencyInput.value = String(next.concurrency);
  if (!dirtyFields.has('batchMaxItems')) batchMaxItemsInput.value = String(next.batchMaxItems);
  if (!dirtyFields.has('customPrompt')) customPromptInput.value = next.customPrompt;
  if (!dirtyFields.has('excludedDomains')) {
    excludedDomainsInput.value = next.excludedDomains.join('\n');
  }
  if (!dirtyFields.has('autoTranslateDomains')) {
    autoDomainsInput.value = next.autoTranslateDomains.join('\n');
  }
  if (!dirtyFields.has('customSiteRulesJson')) {
    customRulesInput.value = next.customSiteRulesJson;
  }
  updateThemePreview();
  updateEndpointPreview();
  updateApiKeyHint();
  updateDomainListBadges();
}

async function init(): Promise<void> {
  saveHint.textContent = `修改后点击保存，或按 ${SAVE_SHORTCUT}`;
  populateSelects();
  // Apply default visual states synchronously to avoid an unstyled first-paint flash.
  setTheme(currentTheme, false);
  renderYouTubeAutoMode();
  updateDomainListBadges();

  const s = await getSettings();

  apiKeysByOrigin = { ...(s.apiKeysByOrigin ?? {}) };
  lastOriginKey = getUrlOriginKey(s.baseUrl);
  if (lastOriginKey && s.apiKey.trim() && !apiKeysByOrigin[lastOriginKey]) {
    apiKeysByOrigin[lastOriginKey] = s.apiKey.trim();
  }
  persistedOriginKeys = new Set(Object.keys(apiKeysByOrigin));

  syncNonDirtyControls(s);
  await refreshCacheStats();

  // Live-sync untouched fields if updated from Popup while Options is open
  onSettingsChanged((next) => {
    syncNonDirtyControls(next);
  });
}

void init();
