import {
  API_QUICK_TEMPLATES,
  TARGET_LANGUAGES,
  THEME_OPTIONS,
} from '@shared/defaults';
import { isLoopbackBaseUrl, validateCustomSiteRules } from '@shared/siteRules';
import { getSettings, getUrlOriginKey, onSettingsChanged, saveSettings } from '@shared/storage';
import type {
  ApiFormat,
  ExtensionSettings,
  RuntimeMessage,
  TestConnectionResponse,
  TranslationTheme,
} from '@shared/types';
import {
  assertSafeEndpointUrl,
  resolveAnthropicEndpoint,
  resolveOpenAiEndpoint,
} from '../background/providers';

const form = document.getElementById('settings-form') as HTMLFormElement;
const quickFillChips = document.getElementById('quick-fill-chips') as HTMLDivElement;
const apiFormatGroup = document.getElementById('api-format-group') as HTMLDivElement;
const baseUrlInput = document.getElementById('base-url') as HTMLInputElement;
const endpointPreview = document.getElementById('endpoint-preview') as HTMLParagraphElement;
const apiKeyInput = document.getElementById('api-key') as HTMLInputElement;
const apiKeyHint = document.getElementById('api-key-hint') as HTMLParagraphElement;
const toggleKeyBtn = document.getElementById('toggle-key-btn') as HTMLButtonElement;
const modelInput = document.getElementById('model') as HTMLInputElement;
const targetLangSelect = document.getElementById('target-lang') as HTMLSelectElement;
const themeSelect = document.getElementById('theme') as HTMLSelectElement;
const autoTranslateAllInput = document.getElementById('auto-translate-all') as HTMLInputElement;
const concurrencyInput = document.getElementById('concurrency') as HTMLInputElement;
const batchMaxItemsInput = document.getElementById('batch-max-items') as HTMLInputElement;
const customPromptInput = document.getElementById('custom-prompt') as HTMLTextAreaElement;
const excludedDomainsInput = document.getElementById('excluded-domains') as HTMLTextAreaElement;
const autoDomainsInput = document.getElementById('auto-domains') as HTMLTextAreaElement;
const autoDomainsField = document.getElementById('auto-domains-field') as HTMLDivElement;
const excludedDomainsField = document.getElementById('excluded-domains-field') as HTMLDivElement;
const autoDomainsBadge = document.getElementById('auto-domains-badge') as HTMLSpanElement;
const excludedDomainsBadge = document.getElementById('excluded-domains-badge') as HTMLSpanElement;
const customRulesInput = document.getElementById('custom-rules') as HTMLTextAreaElement;
const rulesHint = document.getElementById('rules-hint') as HTMLParagraphElement;
const testBtn = document.getElementById('test-btn') as HTMLButtonElement;
const testResult = document.getElementById('test-result') as HTMLSpanElement;
const clearCacheBtn = document.getElementById('clear-cache-btn') as HTMLButtonElement;
const cacheStats = document.getElementById('cache-stats') as HTMLSpanElement;
const saveToast = document.getElementById('save-toast') as HTMLSpanElement;

type EditableField = keyof Omit<ExtensionSettings, 'apiKeysByOrigin' | 'batchMaxChars'>;

const CONTROL_TO_FIELD: Record<string, EditableField> = {
  'base-url': 'baseUrl',
  'api-key': 'apiKey',
  model: 'model',
  'target-lang': 'targetLang',
  theme: 'theme',
  'auto-translate-all': 'autoTranslateAll',
  concurrency: 'concurrency',
  'batch-max-items': 'batchMaxItems',
  'custom-prompt': 'customPrompt',
  'excluded-domains': 'excludedDomains',
  'auto-domains': 'autoTranslateDomains',
  'custom-rules': 'customSiteRulesJson',
};

const dirtyFields = new Set<EditableField>();
let currentApiFormat: ApiFormat = 'openai';
let apiKeysByOrigin: Record<string, string> = {};
let lastOriginKey: string | null = null;
let chipFlashTimer: number | null = null;

function populateSelects(): void {
  quickFillChips.innerHTML = '';
  for (const tpl of API_QUICK_TEMPLATES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip-btn';
    btn.dataset.templateId = tpl.id;
    btn.textContent = tpl.label;
    quickFillChips.appendChild(btn);
  }

  targetLangSelect.innerHTML = '';
  for (const lang of TARGET_LANGUAGES) {
    const opt = document.createElement('option');
    opt.value = lang.code;
    opt.textContent = lang.label;
    targetLangSelect.appendChild(opt);
  }

  themeSelect.innerHTML = '';
  for (const theme of THEME_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = theme.id;
    opt.textContent = theme.label;
    themeSelect.appendChild(opt);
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
    baseUrlInput.placeholder = 'https://api.anthropic.com';
    modelInput.placeholder = 'claude-haiku-5-5';
  } else {
    baseUrlInput.placeholder = 'https://api.deepseek.com';
    modelInput.placeholder = 'deepseek-flash';
  }

  if (markDirty && changed) {
    markFieldDirty('apiFormat');
  }
  updateEndpointPreview();
}

function updateApiKeyHint(): void {
  if (isLoopbackBaseUrl(baseUrlInput.value)) {
    apiKeyHint.textContent = '检测到本地地址，API Key 可留空。';
  } else {
    apiKeyHint.textContent = '密钥保存在此浏览器本地，请求时作为认证信息发送至你配置的接口；不经过开发者中转服务器。';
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
 * Isolate API keys by URL origin so switching presets/providers never accidentally sends
 * one provider's key to another origin.
 */
function syncKeyForCurrentOrigin(): void {
  const nextOrigin = getUrlOriginKey(baseUrlInput.value);
  if (nextOrigin === lastOriginKey) return;

  if (lastOriginKey && apiKeyInput.value.trim()) {
    apiKeysByOrigin[lastOriginKey] = apiKeyInput.value.trim();
  }
  apiKeyInput.value = nextOrigin ? (apiKeysByOrigin[nextOrigin] ?? '') : '';
  lastOriginKey = nextOrigin;
  dirtyFields.add('apiKey');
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
    theme: themeSelect.value as TranslationTheme,
    concurrency: Math.max(1, Math.min(8, Number(concurrencyInput.value) || 3)),
    batchMaxChars: 1600,
    batchMaxItems: Math.max(1, Math.min(20, Number(batchMaxItemsInput.value) || 10)),
    customPrompt: customPromptInput.value.trim(),
    autoTranslateAll: autoTranslateAllInput.checked,
    autoTranslateDomains,
    excludedDomains,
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
  saveToast.className = 'save-toast dirty';
  saveToast.textContent = '有未保存的更改（Ctrl+S 保存）';
}

function showToast(text: string): void {
  dirtyFields.clear();
  saveToast.className = 'save-toast';
  saveToast.textContent = text;
  window.setTimeout(() => {
    if (dirtyFields.size === 0 && saveToast.textContent === text) {
      saveToast.textContent = '';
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

quickFillChips.addEventListener('click', (event) => {
  const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('.chip-btn');
  const id = btn?.dataset.templateId;
  if (!btn || !id) return;
  const tpl = API_QUICK_TEMPLATES.find((item) => item.id === id);
  if (!tpl) return;

  setApiFormat(tpl.apiFormat, false);
  baseUrlInput.value = tpl.baseUrl;
  modelInput.value = tpl.model;
  markFieldDirty('apiFormat');
  markFieldDirty('baseUrl');
  markFieldDirty('model');
  syncKeyForCurrentOrigin();
  updateEndpointPreview();
  updateApiKeyHint();

  for (const chip of Array.from(quickFillChips.querySelectorAll('.chip-btn'))) {
    chip.classList.remove('applied');
  }
  btn.classList.add('applied');
  if (chipFlashTimer !== null) window.clearTimeout(chipFlashTimer);
  chipFlashTimer = window.setTimeout(() => {
    btn.classList.remove('applied');
    chipFlashTimer = null;
  }, 900);

  if (!isLoopbackBaseUrl(tpl.baseUrl) && !apiKeyInput.value.trim()) {
    apiKeyInput.focus();
  }
});

baseUrlInput.addEventListener('input', () => {
  syncKeyForCurrentOrigin();
  updateEndpointPreview();
  updateApiKeyHint();
});

toggleKeyBtn.addEventListener('click', () => {
  const isPassword = apiKeyInput.type === 'password';
  apiKeyInput.type = isPassword ? 'text' : 'password';
  toggleKeyBtn.textContent = isPassword ? '隐藏' : '显示';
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
    baseUrlInput.focus();
    return;
  }

  const rawRules = customRulesInput.value.trim();
  if (rawRules) {
    const validation = validateCustomSiteRules(rawRules);
    if (validation.errors.length > 0) {
      rulesHint.textContent = `规则校验失败: ${validation.errors[0]}`;
      rulesHint.style.color = 'var(--err)';
      customRulesInput.focus();
      return;
    }
    rulesHint.textContent = `自定义站点规则校验通过（共 ${validation.rules.length} 条）。`;
    rulesHint.style.color = '';
  } else {
    rulesHint.style.color = '';
  }

  const patch = dirtyFields.size > 0 ? collectDirtyPatch() : {};
  const saved = await saveSettings(patch);
  apiKeysByOrigin = { ...(saved.apiKeysByOrigin ?? {}) };
  lastOriginKey = getUrlOriginKey(saved.baseUrl);
  showToast('✓ 设置已保存');
});

function syncNonDirtyControls(next: ExtensionSettings): void {
  apiKeysByOrigin = { ...(next.apiKeysByOrigin ?? {}) };
  if (!dirtyFields.has('apiFormat')) setApiFormat(next.apiFormat, false);
  if (!dirtyFields.has('baseUrl')) {
    baseUrlInput.value = next.baseUrl;
    lastOriginKey = getUrlOriginKey(next.baseUrl);
  }
  if (!dirtyFields.has('apiKey')) apiKeyInput.value = next.apiKey;
  if (!dirtyFields.has('model')) modelInput.value = next.model;
  if (!dirtyFields.has('targetLang')) targetLangSelect.value = next.targetLang;
  if (!dirtyFields.has('theme')) themeSelect.value = next.theme;
  if (!dirtyFields.has('autoTranslateAll')) autoTranslateAllInput.checked = next.autoTranslateAll;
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
  updateEndpointPreview();
  updateApiKeyHint();
  updateDomainListBadges();
}

async function init(): Promise<void> {
  populateSelects();
  const s = await getSettings();

  apiKeysByOrigin = { ...(s.apiKeysByOrigin ?? {}) };
  lastOriginKey = getUrlOriginKey(s.baseUrl);
  if (lastOriginKey && s.apiKey.trim() && !apiKeysByOrigin[lastOriginKey]) {
    apiKeysByOrigin[lastOriginKey] = s.apiKey.trim();
  }

  syncNonDirtyControls(s);
  await refreshCacheStats();

  // Live-sync untouched fields if updated from Popup while Options is open
  onSettingsChanged((next) => {
    syncNonDirtyControls(next);
  });
}

void init();
