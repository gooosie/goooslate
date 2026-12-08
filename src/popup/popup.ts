import { TARGET_LANGUAGES } from '@shared/defaults';
import {
  inspectDomainAutoTranslate,
  isApiConfigured,
} from '@shared/siteRules';
import { getSettings, saveSettings } from '@shared/storage';
import type {
  DisplayMode,
  ExtensionSettings,
  PageState,
  RuntimeMessage,
} from '@shared/types';

const domainLabel = document.getElementById('domain-label') as HTMLDivElement;
const ruleBadge = document.getElementById('rule-badge') as HTMLSpanElement;
const keyAlert = document.getElementById('key-alert') as HTMLDivElement;
const alertOpenOptions = document.getElementById('alert-open-options') as HTMLButtonElement;
const unsupportedAlert = document.getElementById('unsupported-alert') as HTMLDivElement;
const unsupportedText = document.getElementById('unsupported-text') as HTMLSpanElement;
const reloadTabBtn = document.getElementById('reload-tab-btn') as HTMLButtonElement;
const toggleBtn = document.getElementById('toggle-btn') as HTMLButtonElement;
const toggleBtnText = document.getElementById('toggle-btn-text') as HTMLSpanElement;
const toggleBtnSub = document.getElementById('toggle-btn-sub') as HTMLSpanElement;
const modeGroup = document.getElementById('mode-group') as HTMLDivElement;
const targetLangSelect = document.getElementById('target-lang') as HTMLSelectElement;
const autoDomainCheckbox = document.getElementById('auto-domain-checkbox') as HTMLInputElement;
const autoDomainSub = document.getElementById('auto-domain-sub') as HTMLSpanElement;
const modelChip = document.getElementById('model-chip') as HTMLButtonElement;
const modelLabel = document.getElementById('model-label') as HTMLSpanElement;
const statusText = document.getElementById('status-text') as HTMLSpanElement;
const openOptionsBtn = document.getElementById('open-options-btn') as HTMLButtonElement;

let activeTabId: number | null = null;
let currentDomain = '';
let settings: ExtensionSettings;
let lastPageState: PageState | null = null;
let pollTimer: number | null = null;

function openOptions(): void {
  chrome.runtime.openOptionsPage();
}

openOptionsBtn.addEventListener('click', openOptions);
alertOpenOptions.addEventListener('click', openOptions);
modelChip.addEventListener('click', openOptions);

reloadTabBtn.addEventListener('click', async () => {
  if (activeTabId !== null) {
    await chrome.tabs.reload(activeTabId);
    window.close();
  }
});

function renderLanguages(): void {
  targetLangSelect.innerHTML = '';
  for (const lang of TARGET_LANGUAGES) {
    const opt = document.createElement('option');
    opt.value = lang.code;
    opt.textContent = lang.label;
    targetLangSelect.appendChild(opt);
  }
}

function setModeButtonsDisabled(disabled: boolean): void {
  const buttons = modeGroup.querySelectorAll<HTMLButtonElement>('.seg-btn');
  for (const btn of Array.from(buttons)) {
    btn.disabled = disabled;
  }
}

function updateModeButtons(mode: DisplayMode): void {
  const buttons = modeGroup.querySelectorAll<HTMLButtonElement>('.seg-btn');
  for (const btn of Array.from(buttons)) {
    const isSelected = btn.dataset.mode === mode;
    btn.classList.toggle('active', isSelected);
    btn.setAttribute('aria-checked', String(isSelected));
  }
}

function updateModelChip(): void {
  const configured = isApiConfigured(settings);
  modelChip.classList.toggle('unconfigured', !configured);
  modelLabel.textContent = settings.model.trim() || '未配置模型';
}

function syncAutoDomainControl(): void {
  if (!currentDomain) return;
  const match = inspectDomainAutoTranslate(currentDomain, settings);
  autoDomainCheckbox.checked = match.auto;

  if (match.inheritedParent && match.matchedBy) {
    autoDomainCheckbox.disabled = true;
    autoDomainSub.textContent =
      match.source === 'excluded'
        ? `受父域名 ${match.matchedBy} 排除规则控制（在设置中修改）`
        : `受父域名 ${match.matchedBy} 白名单控制（在设置中修改）`;
    return;
  }

  autoDomainCheckbox.disabled = false;
  autoDomainSub.textContent = match.auto
    ? `访问 ${currentDomain} 时自动开启`
    : settings.autoTranslateAll
      ? `已排除 ${currentDomain}，需手动开启`
      : `默认手动开启（Alt+T），打开后此站自动翻`;
}

function applyPageState(state: PageState): void {
  lastPageState = state;
  currentDomain = state.domain;
  domainLabel.textContent = state.domain || '当前页面';
  ruleBadge.textContent = state.matchedRule;

  const configured = isApiConfigured(settings);
  const isRunning = state.active && state.displayMode !== 'off';
  toggleBtn.classList.toggle('is-active', isRunning);
  toggleBtn.classList.toggle('is-busy', isRunning && state.pendingCount > 0);

  if (!configured && !isRunning) {
    toggleBtnText.textContent = '先配置 API Key';
    toggleBtnSub.textContent = '点击前往设置填写你的 API 配置';
  } else if (isRunning) {
    toggleBtnText.textContent =
      state.displayMode === 'target-only' ? '仅译文已开启' : '双语对照已开启';
    toggleBtnSub.textContent =
      state.pendingCount > 0
        ? `正在翻译 ${state.pendingCount} 个段落…`
        : '点击可暂时关闭当前页翻译';
  } else {
    toggleBtnText.textContent = '开启双语翻译';
    toggleBtnSub.textContent = '点击或按 Alt+T 开启';
  }

  updateModeButtons(state.displayMode);

  if (!isRunning) {
    if (!configured) {
      statusText.textContent = '待配置 Key';
    } else if (state.skippedReason === 'target-language') {
      statusText.textContent = '页面已是目标语言';
      toggleBtnSub.textContent = '已自动跳过 · 点击可强制翻译';
    } else {
      statusText.textContent = state.translatedCount > 0 ? `已暂停 (${state.translatedCount} 段)` : '未开启';
    }
  } else if (state.pendingCount > 0) {
    statusText.textContent = `已译 ${state.translatedCount} · 队列 ${state.pendingCount}`;
  } else {
    statusText.textContent = `已译 ${state.translatedCount} 段`;
  }

  syncAutoDomainControl();
}

async function sendToActiveTab<T>(message: RuntimeMessage): Promise<T | null> {
  if (activeTabId === null) return null;
  try {
    return (await chrome.tabs.sendMessage(activeTabId, message)) as T;
  } catch {
    return null;
  }
}

toggleBtn.addEventListener('click', async () => {
  if (!isApiConfigured(settings) && !lastPageState?.active) {
    openOptions();
    return;
  }
  const state = await sendToActiveTab<PageState>({ type: 'TOGGLE_TRANSLATION' });
  if (state) applyPageState(state);
});

modeGroup.addEventListener('click', async (event) => {
  const target = (event.target as HTMLElement).closest<HTMLButtonElement>('.seg-btn');
  const mode = target?.dataset.mode as DisplayMode | undefined;
  if (!mode || target?.disabled) return;
  if (mode !== 'off' && !isApiConfigured(settings) && !lastPageState?.active) {
    openOptions();
    return;
  }
  const state = await sendToActiveTab<PageState>({ type: 'SET_DISPLAY_MODE', mode });
  if (state) applyPageState(state);
});

targetLangSelect.addEventListener('change', async () => {
  settings = await saveSettings({ targetLang: targetLangSelect.value });
  const isRunning = Boolean(lastPageState?.active && lastPageState.displayMode !== 'off');
  statusText.textContent = isRunning ? '正在按新语言重新翻译…' : '目标语言已保存';
  if (isRunning) {
    window.setTimeout(async () => {
      const state = await sendToActiveTab<PageState>({ type: 'GET_PAGE_STATE' });
      if (state) applyPageState(state);
    }, 250);
  }
});

autoDomainCheckbox.addEventListener('change', async () => {
  if (!currentDomain) return;
  const enabled = autoDomainCheckbox.checked;
  if (settings.autoTranslateAll) {
    const excluded = new Set(settings.excludedDomains);
    if (enabled) {
      excluded.delete(currentDomain);
    } else {
      excluded.add(currentDomain);
    }
    settings = await saveSettings({ excludedDomains: Array.from(excluded) });
  } else {
    const allowed = new Set(settings.autoTranslateDomains);
    if (enabled) {
      allowed.add(currentDomain);
    } else {
      allowed.delete(currentDomain);
    }
    settings = await saveSettings({ autoTranslateDomains: Array.from(allowed) });
  }
  syncAutoDomainControl();

  // Immediately start translating the current page when user enables auto-translate for this site
  if (enabled && isApiConfigured(settings) && (!lastPageState?.active || lastPageState.displayMode === 'off')) {
    const state = await sendToActiveTab<PageState>({ type: 'SET_DISPLAY_MODE', mode: 'bilingual' });
    if (state) applyPageState(state);
  }
});

function startLivePolling(): void {
  if (pollTimer !== null) return;
  pollTimer = window.setInterval(async () => {
    const state = await sendToActiveTab<PageState>({ type: 'GET_PAGE_STATE' });
    if (state) applyPageState(state);
  }, 800);
}

window.addEventListener('unload', () => {
  if (pollTimer !== null) window.clearInterval(pollTimer);
});

async function init(): Promise<void> {
  settings = await getSettings();
  renderLanguages();
  targetLangSelect.value = settings.targetLang;
  updateModelChip();

  const configured = isApiConfigured(settings);
  keyAlert.classList.toggle('hidden', configured);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
    domainLabel.textContent = '浏览器内置页面';
    ruleBadge.textContent = '不可用';
    unsupportedText.textContent = '当前页面不支持注入翻译（如设置页或扩展商店）。';
    unsupportedAlert.classList.remove('hidden');
    toggleBtn.disabled = true;
    autoDomainCheckbox.disabled = true;
    setModeButtonsDisabled(true);
    statusText.textContent = '不支持';
    return;
  }

  activeTabId = tab.id;
  try {
    currentDomain = new URL(tab.url).hostname;
    domainLabel.textContent = currentDomain;
    syncAutoDomainControl();
  } catch {
    // ignore
  }

  const state = await sendToActiveTab<PageState>({ type: 'GET_PAGE_STATE' });
  if (!state) {
    unsupportedText.textContent = '翻译脚本尚未注入，刷新后即可生效。';
    reloadTabBtn.classList.remove('hidden');
    unsupportedAlert.classList.remove('hidden');
    toggleBtn.disabled = true;
    setModeButtonsDisabled(true);
    statusText.textContent = '需刷新';
    return;
  }

  applyPageState(state);
  startLivePolling();
}

void init();
