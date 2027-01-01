import { TARGET_LANGUAGES } from '@shared/defaults';
import { htmlLangMatchesTarget } from '@shared/language';
import { syncTranslationShortcut } from '@shared/shortcut';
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
const ruleBadge = document.getElementById('rule-badge') as HTMLButtonElement;
const keyAlert = document.getElementById('key-alert') as HTMLDivElement;
const alertOpenOptions = document.getElementById('alert-open-options') as HTMLButtonElement;
const unsupportedAlert = document.getElementById('unsupported-alert') as HTMLDivElement;
const unsupportedText = document.getElementById('unsupported-text') as HTMLSpanElement;
const reloadTabBtn = document.getElementById('reload-tab-btn') as HTMLButtonElement;
const toggleBtn = document.getElementById('toggle-btn') as HTMLButtonElement;
const toggleBtnText = document.getElementById('toggle-btn-text') as HTMLSpanElement;
const toggleBtnSub = document.getElementById('toggle-btn-sub') as HTMLSpanElement;
const toggleShortcut = document.getElementById('toggle-shortcut') as HTMLElement;
const setShortcutBtn = document.getElementById('set-shortcut') as HTMLButtonElement;
const shortcutError = document.getElementById('shortcut-error') as HTMLDivElement;
const modeGroup = document.getElementById('mode-group') as HTMLDivElement;
const subtitlesPanel = document.getElementById('subtitles-panel') as HTMLElement;
const subtitleGroup = document.getElementById('subtitle-group') as HTMLDivElement;
const subtitleTrack = document.getElementById('subtitle-track') as HTMLSpanElement;
const subtitleStatus = document.getElementById('subtitle-status') as HTMLSpanElement;
const subtitleRetryBtn = document.getElementById('subtitle-retry-btn') as HTMLButtonElement;
const autoSubtitlesCheckbox = document.getElementById('auto-subtitles-checkbox') as HTMLInputElement;
const autoSubtitlesSub = document.getElementById('auto-subtitles-sub') as HTMLSpanElement;
const targetLangSelect = document.getElementById('target-lang') as HTMLSelectElement;
const autoDomainCheckbox = document.getElementById('auto-domain-checkbox') as HTMLInputElement;
const autoDomainSub = document.getElementById('auto-domain-sub') as HTMLSpanElement;
const modelChip = document.getElementById('model-chip') as HTMLButtonElement;
const modelLabel = document.getElementById('model-label') as HTMLSpanElement;
const statusText = document.getElementById('status-text') as HTMLSpanElement;
const openOptionsBtn = document.getElementById('open-options-btn') as HTMLButtonElement;

let activeTabId: number | null = null;
let shortcut = '';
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

setShortcutBtn.addEventListener('click', async () => {
  try {
    await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
    window.close();
  } catch {
    shortcutError.classList.remove('hidden');
  }
});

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

const languageNames =
  typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['zh-CN'], { type: 'language' })
    : null;

function formatTrackLanguage(code: string): string {
  try {
    return languageNames?.of(code) || code;
  } catch {
    return code;
  }
}

function attachRadioArrowKeys(group: HTMLElement): void {
  group.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>('.seg-btn:not(:disabled)'));
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0 || buttons.length < 2) return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const next = buttons[(current + delta + buttons.length) % buttons.length];
    next.focus();
    next.click();
  });
}

attachRadioArrowKeys(modeGroup);
attachRadioArrowKeys(subtitleGroup);

function updateModeButtons(mode: DisplayMode): void {
  const buttons = modeGroup.querySelectorAll<HTMLButtonElement>('.seg-btn');
  for (const btn of Array.from(buttons)) {
    const isSelected = btn.dataset.mode === mode;
    btn.classList.toggle('active', isSelected);
    btn.setAttribute('aria-checked', String(isSelected));
    btn.tabIndex = isSelected ? 0 : -1;
  }
}

function updateModelChip(): void {
  const configured = isApiConfigured(settings);
  modelChip.classList.toggle('unconfigured', !configured);
  modelLabel.textContent = settings.model.trim() || '未配置模型';
}

function syncAutoSubtitlesControl(): void {
  const enabled = Boolean(settings?.autoStartYouTubeSubtitles);
  const excluded = inspectDomainAutoTranslate(currentDomain, settings).source === 'excluded';
  autoSubtitlesCheckbox.checked = enabled && !excluded;
  autoSubtitlesCheckbox.disabled = excluded;
  if (excluded) {
    autoSubtitlesSub.textContent = '此网站已排除，仅可为当前视频手动开启字幕';
    return;
  }
  const modeLabel = settings?.youtubeSubtitleMode === 'target-only' ? '仅译文' : '双语字幕';
  autoSubtitlesSub.textContent = enabled
    ? `打开视频页自动开启${modeLabel}`
    : '默认手动开启，打开后记住上次字幕模式';
}

function showSubtitles(state: PageState['subtitles']) {
  subtitlesPanel.classList.toggle('hidden', !state);
  if (!state) return;
  syncAutoSubtitlesControl();
  for (const button of subtitleGroup.querySelectorAll<HTMLButtonElement>('button')) {
    const selected = button.dataset.mode === state.mode;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-checked', String(selected));
    button.tabIndex = selected ? 0 : -1;
  }

  const configured = isApiConfigured(settings);
  const trackLabel = state.language === '' ? '视频文稿'
    : state.language ? [formatTrackLanguage(state.language), state.automatic ? '自动生成' : '人工字幕'].join(' · ')
      : state.status === 'off' ? '未开启'
        : state.reason === 'ad' ? '广告中'
          : state.reason === 'live' ? '暂不支持直播'
            : state.status === 'unavailable' ? '无可用字幕'
              : '读取中';
  if (subtitleTrack.textContent !== trackLabel) subtitleTrack.textContent = trackLabel;

  const sameLanguage = state.language
    ? htmlLangMatchesTarget(state.language, settings.targetLang)
    : Boolean(state.sameLanguage);
  let status: string;
  let tone: '' | 'warn' | 'error' = '';
  let panelState: '' | 'active' | 'busy' | 'warn' | 'error' = '';
  let showRetry = false;

  if (!configured && state.mode === 'off') {
    status = '需先配置 API Key 后才能开启字幕翻译。';
    tone = 'warn';
    panelState = 'warn';
  } else if (state.reason === 'ad') {
    status = '广告播放中，正片开始后自动加载字幕。';
    panelState = 'busy';
  } else if (state.status === 'unavailable' && state.reason === 'live') {
    status = '暂不支持直播实时字幕。';
    tone = 'warn';
    panelState = 'warn';
  } else {
    switch (state.status) {
      case 'off':
        status = '开启后会向已配置的接口发送接下来约 45 秒的字幕。';
        break;
      case 'loading':
        status = '正在读取字幕轨…';
        panelState = 'busy';
        break;
      case 'unavailable':
        status = '未读到字幕。请确认视频有字幕，打开 CC 后重试。';
        tone = 'warn';
        panelState = 'warn';
        showRetry = true;
        break;
      case 'translating':
        status = '正在预翻译，等待时显示原文。';
        panelState = 'busy';
        break;
      case 'ready':
        status = sameLanguage
          ? '字幕已是目标语言。可在 YouTube 中选择其他字幕轨。'
          : '已同步播放进度，预翻译接下来约 45 秒的字幕。';
        panelState = 'active';
        break;
      case 'error':
        status = state.error
          ? `部分字幕翻译失败（${state.error}），保留原文。`
          : '部分字幕翻译失败，保留原文。';
        tone = 'error';
        panelState = 'error';
        showRetry = true;
        break;
    }
  }

  if (subtitleStatus.textContent !== status) subtitleStatus.textContent = status;
  if (tone) subtitleStatus.setAttribute('data-tone', tone);
  else subtitleStatus.removeAttribute('data-tone');
  if (panelState) subtitlesPanel.setAttribute('data-state', panelState);
  else subtitlesPanel.removeAttribute('data-state');
  subtitleRetryBtn.classList.toggle('hidden', !showRetry);
}

function syncAutoDomainControl(): void {
  if (!currentDomain) return;
  const match = inspectDomainAutoTranslate(currentDomain, settings);
  autoDomainCheckbox.checked = match.auto;

  if (match.source === 'excluded' && !settings.autoTranslateAll) {
    autoDomainCheckbox.disabled = true;
    autoDomainSub.textContent = '此网站已排除，可在设置中移除排除规则';
    return;
  }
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
    ? `自动翻译 ${currentDomain} 网页文字`
    : settings.autoTranslateAll
      ? `已排除 ${currentDomain}，需手动开启`
      : '开启后自动翻译此站的网页文字';
}

function applyPageState(state: PageState): void {
  lastPageState = state;
  currentDomain = state.domain;
  domainLabel.textContent = state.domain || '当前页面';
  ruleBadge.textContent = state.matchedRule;

  const configured = isApiConfigured(settings);
  const isRunning = state.active && state.displayMode !== 'off';
  const coverage = state.coverage;
  ruleBadge.disabled = !isRunning || coverage?.status === 'restricted';
  ruleBadge.title = ruleBadge.disabled ? state.matchedRule : '点击重新扫描本页';
  if (coverage && !ruleBadge.disabled) {
    ruleBadge.title += ` · 匹配 ${coverage.matched} · 待滚动 ${coverage.observed} · 补充 ${coverage.recovered} · 失败 ${coverage.failed}`;
  }
  toggleBtn.classList.toggle('is-active', isRunning);
  toggleBtn.classList.toggle('is-busy', isRunning && state.pendingCount > 0);

  if (!configured && !isRunning) {
    toggleBtnText.textContent = '先配置 API Key';
    toggleBtnSub.textContent = '点击前往设置填写你的 API 配置';
  } else if (isRunning) {
    const label = state.displayMode === 'target-only' ? '仅译文已开启' : '双语对照已开启';
    toggleBtnText.textContent = state.subtitles ? '网页' + label : label;
    toggleBtnSub.textContent =
      state.pendingCount > 0
        ? '正在翻译当前页面…'
        : '点击可暂时关闭当前页翻译';
  } else {
    toggleBtnText.textContent = state.subtitles ? '开启网页翻译' : '开启双语翻译';
    toggleBtnSub.textContent = shortcut ? `点击或按 ${shortcut} 开启` : '点击开启';
  }

  updateModeButtons(state.displayMode);
  showSubtitles(state.subtitles);

  if (!isRunning) {
    if (!configured) {
      statusText.textContent = '待配置 Key';
    } else if (state.subtitles && state.subtitles.mode !== 'off') {
      const sub = state.subtitles;
      if (sub.reason === 'ad') {
        statusText.textContent = '等待广告结束';
      } else if (sub.status === 'unavailable') {
        statusText.textContent = sub.reason === 'live' ? '暂不支持直播' : '未读到字幕';
      } else if (sub.status === 'error') {
        statusText.textContent = '字幕部分失败';
      } else if (sub.status === 'loading') {
        statusText.textContent = '读取字幕中…';
      } else if (sub.status === 'translating') {
        statusText.textContent = '预翻译字幕中…';
      } else {
        statusText.textContent = '字幕翻译已开启';
      }
    } else if (state.skippedReason === 'target-language') {
      statusText.textContent = '页面已是目标语言';
      toggleBtnSub.textContent = '已自动跳过 · 点击可强制翻译';
    } else {
      statusText.textContent = state.translatedCount > 0 ? '已暂停' : '未开启';
    }
  } else if (coverage?.status === 'restricted') {
    statusText.textContent = '已限制扫描';
    toggleBtnSub.textContent = '此页仅使用自定义规则';
  } else if (coverage?.status === 'waiting') {
    statusText.textContent = '等待正文加载';
  } else if (coverage?.status === 'unmatched' || coverage?.status === 'filtered') {
    statusText.textContent = coverage.status === 'unmatched' ? '未匹配到正文' : '无可译正文';
    toggleBtnSub.textContent = '点击上方站点规则重新扫描';
  } else if (state.pendingCount > 0) {
    statusText.textContent = '翻译中…';
  } else if (state.subtitles && state.subtitles.mode !== 'off' && state.subtitles.status === 'error') {
    statusText.textContent = '翻译已开启 · 字幕失败';
  } else if (state.subtitles && state.subtitles.mode !== 'off' && state.subtitles.status === 'unavailable') {
    statusText.textContent = '翻译已开启 · 无字幕';
  } else if (coverage?.failed) {
    statusText.textContent = '部分翻译失败';
  } else if (!state.translatedCount && coverage?.observed) {
    statusText.textContent = '滚动到正文后翻译';
  } else if (coverage?.recovered) {
    statusText.textContent = coverage.status === 'fallback' ? '已补扫正文' : '已使用备用规则';
  } else {
    statusText.textContent = '翻译已开启';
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

ruleBadge.addEventListener('click', async () => {
  const state = await sendToActiveTab<PageState>({ type: 'RESCAN_PAGE' });
  if (state) applyPageState(state);
});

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

subtitleGroup.addEventListener('click', async event => {
  const mode = (event.target as HTMLElement).closest('button')?.dataset.mode as DisplayMode | undefined;
  if (!mode) return;
  if (mode !== 'off' && !isApiConfigured(settings)) {
    openOptions();
    return;
  }
  if (mode !== 'off' && settings.youtubeSubtitleMode !== mode) {
    settings = await saveSettings({ youtubeSubtitleMode: mode });
    syncAutoSubtitlesControl();
  }
  const state = await sendToActiveTab<PageState>({ type: 'SET_SUBTITLE_MODE', mode });
  if (state) applyPageState(state);
});

autoSubtitlesCheckbox.addEventListener('change', async () => {
  const enabled = autoSubtitlesCheckbox.checked;
  settings = await saveSettings({ autoStartYouTubeSubtitles: enabled });
  syncAutoSubtitlesControl();
  // The settings broadcast starts/stops automatic sessions. Sending a mode
  // command as well would mark this as an independent manual start.
  const state = await sendToActiveTab<PageState>({ type: 'GET_PAGE_STATE' });
  if (state) applyPageState(state);
});

subtitleRetryBtn.addEventListener('click', async () => {
  if (!isApiConfigured(settings)) {
    openOptions();
    return;
  }
  const state = await sendToActiveTab<PageState>({ type: 'RETRY_SUBTITLES' });
  if (state) applyPageState(state);
});

targetLangSelect.addEventListener('change', async () => {
  settings = await saveSettings({ targetLang: targetLangSelect.value });
  const isWebRunning = Boolean(lastPageState?.active && lastPageState.displayMode !== 'off');
  const isSubRunning = Boolean(lastPageState?.subtitles && lastPageState.subtitles.mode !== 'off');
  const isRunning = isWebRunning || isSubRunning;
  if (lastPageState?.subtitles) showSubtitles(lastPageState.subtitles);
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
  if (lastPageState?.subtitles) syncAutoSubtitlesControl();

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
  [settings, shortcut] = await Promise.all([getSettings(), syncTranslationShortcut()]);
  toggleShortcut.textContent = shortcut;
  toggleShortcut.classList.toggle('hidden', !shortcut);
  toggleBtn.classList.toggle('no-shortcut', !shortcut);
  setShortcutBtn.classList.toggle('hidden', Boolean(shortcut));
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
