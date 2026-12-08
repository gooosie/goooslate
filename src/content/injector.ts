import type { DisplayMode, TranslationTheme } from '@shared/types';
import { ATTR_ID, ATTR_SOURCE, ATTR_TRANSLATED, TRANSLATION_TAG } from './domWalker';

export interface InjectedTranslation {
  id: string;
  sourceEl: HTMLElement;
  targetEl: HTMLElement;
  insertMode: 'append' | 'after';
}

const MODE_ATTR = 'data-goooslate-mode';
const THEME_ATTR = 'data-goooslate-theme';
export const UNCLAMP_ATTR = 'data-goooslate-unclamp';

function hasLineClamp(el: HTMLElement): boolean {
  const inlineClamp =
    el.style.getPropertyValue('-webkit-line-clamp') ||
    el.style.getPropertyValue('line-clamp') ||
    el.style.webkitLineClamp;
  if (inlineClamp && inlineClamp !== 'none' && inlineClamp !== '0') {
    return true;
  }
  const rawStyle = el.getAttribute('style');
  if (rawStyle && /(?:^|;)\s*(?:-webkit-)?line-clamp\s*:\s*[1-9]/i.test(rawStyle)) {
    return true;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const computed = window.getComputedStyle(el);
    const clamp =
      computed.getPropertyValue('-webkit-line-clamp') ||
      computed.getPropertyValue('line-clamp');
    if (clamp && clamp !== 'none' && clamp !== '0') {
      return true;
    }
  }
  return false;
}

function unclampIfNeeded(sourceEl: HTMLElement, insertMode: 'append' | 'after'): void {
  if (hasLineClamp(sourceEl)) {
    sourceEl.setAttribute(UNCLAMP_ATTR, 'true');
  }
  if (insertMode === 'after' && sourceEl.parentElement && hasLineClamp(sourceEl.parentElement)) {
    sourceEl.parentElement.setAttribute(UNCLAMP_ATTR, 'true');
  }
}

/**
 * Detect actual vertical clipping caused by a fixed-height `overflow: hidden`
 * container (only unclamping when the injected translation truly overflows).
 */
function unclampClippedContainerIfNeeded(targetEl: HTMLElement, sourceEl: HTMLElement): void {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return;
  const targetRect = targetEl.getBoundingClientRect?.();
  if (!targetRect || targetRect.height <= 0) return;

  let ancestor: HTMLElement | null = sourceEl.parentElement;
  let depth = 0;
  while (ancestor && ancestor !== document.body && depth < 3) {
    const style = window.getComputedStyle(ancestor);
    const clipsY = style.overflowY === 'hidden' || style.overflow === 'hidden';
    if (clipsY) {
      const ancRect = ancestor.getBoundingClientRect?.();
      if (ancRect && ancRect.height > 0 && targetRect.bottom > ancRect.bottom + 1) {
        ancestor.setAttribute(UNCLAMP_ATTR, 'true');
        return;
      }
    }
    ancestor = ancestor.parentElement;
    depth++;
  }
}

export function applyDocumentDisplayMode(mode: DisplayMode): void {
  document.documentElement.setAttribute(MODE_ATTR, mode);
}

export function applyDocumentTheme(theme: TranslationTheme): void {
  document.documentElement.setAttribute(THEME_ATTR, theme);
}

export function injectTranslationPlaceholder(
  id: string,
  sourceEl: HTMLElement,
  insertMode: 'append' | 'after',
  targetLang: string,
  onRetry: () => void,
  inline = false
): InjectedTranslation {
  sourceEl.setAttribute(ATTR_ID, id);
  sourceEl.setAttribute(ATTR_SOURCE, insertMode);
  sourceEl.removeAttribute(ATTR_TRANSLATED);

  unclampIfNeeded(sourceEl, insertMode);

  const targetEl = document.createElement(TRANSLATION_TAG);
  targetEl.setAttribute('data-goooslate-for', id);
  targetEl.setAttribute('data-state', 'loading');
  targetEl.setAttribute('translate', 'no');
  targetEl.setAttribute('lang', targetLang);
  targetEl.setAttribute('dir', 'auto');
  targetEl.className = 'goooslate-block';
  if (inline) {
    targetEl.setAttribute('data-inline', 'true');
  }

  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const computed = window.getComputedStyle(sourceEl);
    if (computed.fontSize) {
      sourceEl.style.setProperty('--gs-source-fs', computed.fontSize);
      if (insertMode === 'after') {
        targetEl.style.setProperty('--gs-target-fs', computed.fontSize);
      }
    }
    if (computed.lineHeight && computed.lineHeight !== 'normal') {
      sourceEl.style.setProperty('--gs-source-lh', computed.lineHeight);
      if (insertMode === 'after') {
        targetEl.style.setProperty('--gs-target-lh', computed.lineHeight);
      }
    }
    if (insertMode === 'after') {
      if (computed.fontWeight && Number(computed.fontWeight) >= 600) {
        targetEl.style.setProperty('--gs-target-fw', computed.fontWeight);
      }
      if (computed.textAlign && computed.textAlign !== 'start') {
        targetEl.style.setProperty('--gs-target-ta', computed.textAlign);
      }
    }
  }

  const inner = document.createElement('span');
  inner.className = 'goooslate-inner';
  inner.textContent = '翻译中…';
  targetEl.appendChild(inner);

  targetEl.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.classList.contains('goooslate-retry')) {
      event.preventDefault();
      event.stopPropagation();
      setTranslationLoading(targetEl, sourceEl);
      onRetry();
    }
  });

  if (insertMode === 'after' && sourceEl.parentNode) {
    sourceEl.insertAdjacentElement('afterend', targetEl);
  } else {
    sourceEl.appendChild(targetEl);
  }

  unclampClippedContainerIfNeeded(targetEl, sourceEl);

  return { id, sourceEl, targetEl, insertMode };
}

export function setTranslationLoading(
  targetEl: HTMLElement,
  sourceEl?: HTMLElement
): void {
  sourceEl?.removeAttribute(ATTR_TRANSLATED);
  targetEl.setAttribute('data-state', 'loading');
  targetEl.innerHTML = '';
  const inner = document.createElement('span');
  inner.className = 'goooslate-inner';
  inner.textContent = '翻译中…';
  targetEl.appendChild(inner);
}

export function setTranslationUpdating(targetEl: HTMLElement): void {
  if (targetEl.getAttribute('data-state') !== 'done') {
    setTranslationLoading(targetEl);
    return;
  }
  targetEl.setAttribute('data-state', 'updating');
  if (!targetEl.querySelector('.goooslate-updating-badge')) {
    const badge = document.createElement('span');
    badge.className = 'goooslate-updating-badge';
    badge.textContent = ' (更新译文中…)';
    targetEl.appendChild(badge);
  }
}

export function setTranslationDone(
  targetEl: HTMLElement,
  text: string,
  sourceEl?: HTMLElement
): void {
  targetEl.setAttribute('data-state', 'done');
  targetEl.innerHTML = '';
  const inner = document.createElement('span');
  inner.className = 'goooslate-inner';
  inner.textContent = text;
  targetEl.appendChild(inner);
  if (sourceEl) {
    sourceEl.setAttribute(ATTR_TRANSLATED, 'done');
    unclampClippedContainerIfNeeded(targetEl, sourceEl);
  }
}

export function setTranslationError(
  targetEl: HTMLElement,
  errorMessage: string,
  sourceEl?: HTMLElement
): void {
  // Never leave source hidden in target-only mode if translation fails
  sourceEl?.removeAttribute(ATTR_TRANSLATED);
  targetEl.setAttribute('data-state', 'error');
  targetEl.innerHTML = '';

  const compactMsg =
    errorMessage.length > 90 ? `${errorMessage.slice(0, 88)}…` : errorMessage;
  const errSpan = document.createElement('span');
  errSpan.className = 'goooslate-error-text';
  errSpan.textContent = `翻译失败: ${compactMsg}`;
  targetEl.appendChild(errSpan);

  const retryBtn = document.createElement('button');
  retryBtn.type = 'button';
  retryBtn.className = 'goooslate-retry';
  retryBtn.textContent = '重试';
  targetEl.appendChild(retryBtn);
}

export function cleanSourceElementAttributes(sourceEl: HTMLElement): void {
  sourceEl.removeAttribute(ATTR_ID);
  sourceEl.removeAttribute(ATTR_SOURCE);
  sourceEl.removeAttribute(ATTR_TRANSLATED);
  sourceEl.removeAttribute(UNCLAMP_ATTR);
  sourceEl.style.removeProperty('--gs-source-fs');
  sourceEl.style.removeProperty('--gs-source-lh');
  sourceEl.parentElement?.removeAttribute(UNCLAMP_ATTR);
}

export function removeAllInjectedTranslations(
  trackedPairs?: Iterable<{ element: HTMLElement; targetEl?: HTMLElement }>
): void {
  document.documentElement.removeAttribute(MODE_ATTR);
  document.documentElement.removeAttribute(THEME_ATTR);

  // Clean up directly tracked references first (covers Shadow DOM nodes too)
  if (trackedPairs) {
    for (const pair of trackedPairs) {
      pair.targetEl?.remove();
      cleanSourceElementAttributes(pair.element);
    }
  }

  const injected = document.querySelectorAll(TRANSLATION_TAG);
  for (const el of Array.from(injected)) {
    el.remove();
  }

  const sources = document.querySelectorAll<HTMLElement>(`[${ATTR_ID}]`);
  for (const el of Array.from(sources)) {
    cleanSourceElementAttributes(el);
  }

  const unclamped = document.querySelectorAll<HTMLElement>(`[${UNCLAMP_ATTR}]`);
  for (const el of Array.from(unclamped)) {
    el.removeAttribute(UNCLAMP_ATTR);
  }
}
