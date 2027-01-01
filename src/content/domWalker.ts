import { normalizeText, shouldTranslateText } from '@shared/language';
import type { SiteRule } from '@shared/types';

export const TRANSLATION_TAG = 'goooslate-translation';
export const ATTR_ID = 'data-goooslate-id';
export const ATTR_SOURCE = 'data-goooslate-source';
export const ATTR_TRANSLATED = 'data-goooslate-translated';

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'CODE',
  'PRE',
  'KBD',
  'SAMP',
  'VAR',
  'SVG',
  'MATH',
  'CANVAS',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'TEXTAREA',
  'INPUT',
  'SELECT',
  'OPTION',
  'BUTTON',
  'VIDEO',
  'AUDIO',
  'IMG',
  'PICTURE',
  'SOURCE',
  'BR',
  'HR',
  'HEAD',
  'META',
  'LINK',
  'TITLE',
  'GOOOSLATE-TRANSLATION',
]);

const BLOCK_TAGS = new Set([
  'P',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'LI',
  'BLOCKQUOTE',
  'FIGCAPTION',
  'DT',
  'DD',
  'TD',
  'TH',
  'SUMMARY',
  'ARTICLE',
  'SECTION',
  'DIV',
  'MAIN',
  'ASIDE',
  'HEADER',
  'FOOTER',
  'NAV',
  'UL',
  'OL',
  'DL',
  'TABLE',
  'TR',
  'TBODY',
  'THEAD',
  'FIGURE',
  'ADDRESS',
]);

const PREFERRED_PARAGRAPH_TAGS = new Set([
  'P',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'LI',
  'BLOCKQUOTE',
  'FIGCAPTION',
  'DT',
  'DD',
  'TD',
  'TH',
  'SUMMARY',
]);

const ALWAYS_EXCLUDE_SELECTORS = [
  '[contenteditable="true"]',
  '[contenteditable=""]',
  '[translate="no"]',
  '.notranslate',
  '.katex',
  '.MathJax',
  '[aria-hidden="true"]',
];

const GENERIC_LAYOUT_EXCLUDE_SELECTORS = [
  'nav',
  'header',
  'footer',
  'aside',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
];

export interface TranslationCandidate {
  element: HTMLElement;
  text: string;
  insertMode: 'append' | 'after';
  inline: boolean;
  recovery?: 'backup' | 'fallback';
}

export interface CandidateScanResult {
  candidates: TranslationCandidate[];
  shadowRoots: ShadowRoot[];
  matchedElements: HTMLElement[];
}

const COMPACT_INLINE_TAGS = new Set(['TD', 'TH', 'DT', 'SUMMARY']);

function shouldRenderInline(
  el: HTMLElement,
  text: string,
  insertMode: 'append' | 'after'
): boolean {
  if (insertMode !== 'append') return false;
  if (!COMPACT_INLINE_TAGS.has(el.tagName)) return false;
  return text.length <= 28 && !text.includes('\n');
}

function getComposedParent(el: Element): Element | null {
  if (el.assignedSlot) return el.assignedSlot;
  if (el.parentElement) return el.parentElement;
  const rootNode = el.getRootNode?.();
  return rootNode instanceof ShadowRoot ? rootNode.host : null;
}

function closestAcrossShadow(el: Element, selector: string): Element | null {
  let curr: Element | null = el;
  while (curr) {
    try {
      if (curr.matches(selector)) return curr;
    } catch {
      return null;
    }
    curr = getComposedParent(curr);
  }
  return null;
}

function isHiddenByExtensionTargetOnly(el: HTMLElement): boolean {
  if (document.documentElement?.getAttribute('data-goooslate-mode') !== 'target-only') {
    return false;
  }
  if (
    el.getAttribute(ATTR_SOURCE) === 'after' &&
    el.getAttribute(ATTR_TRANSLATED) === 'done'
  ) {
    return true;
  }
  const parent = el.parentElement;
  if (
    parent &&
    parent.getAttribute(ATTR_SOURCE) === 'append' &&
    parent.getAttribute(ATTR_TRANSLATED) === 'done' &&
    el.tagName !== 'GOOOSLATE-TRANSLATION'
  ) {
    return true;
  }
  return false;
}

function isSelfHidden(el: HTMLElement): boolean {
  if (el.hidden) return true;
  if (el.getAttribute('aria-hidden') === 'true') return true;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    // Extension target-only CSS never sets visibility:hidden; always honor site visibility
    if (style.visibility === 'hidden') return true;
    if (style.display === 'none') {
      if (isHiddenByExtensionTargetOnly(el)) {
        // Avoid mutating documentElement attributes (which triggers whole-page style recalc);
        // only trust explicit inline display:none on target-only hidden source nodes.
        return el.style.display === 'none';
      }
      return true;
    }
  }
  return false;
}

function isHiddenBySite(el: HTMLElement): boolean {
  let curr: Element | null = el;
  while (curr && curr !== document.documentElement) {
    if (curr instanceof HTMLElement && isSelfHidden(curr)) return true;
    curr = getComposedParent(curr);
  }
  return false;
}

function isEditableOrInsideEditable(el: Element): boolean {
  let curr: Element | null = el;
  while (curr) {
    if (curr instanceof HTMLElement && curr.isContentEditable) return true;
    const editableAttr = curr.getAttribute('contenteditable');
    if (editableAttr === '' || editableAttr === 'true') return true;
    if (curr.tagName === 'TEXTAREA' || curr.tagName === 'INPUT') return true;
    curr = getComposedParent(curr);
  }
  return false;
}

export function matchesAnySelector(el: Element, selectors: string[], checkAncestors = true): boolean {
  for (const sel of selectors) {
    try {
      if (el.matches(sel)) return true;
      if (checkAncestors) {
        let ancestor = getComposedParent(el);
        while (ancestor) {
          if (ancestor.matches(sel)) return true;
          ancestor = getComposedParent(ancestor);
        }
      }
    } catch {
      // Skip invalid individual selector without breaking other exclusions
    }
  }
  return false;
}

export function buildExcludeSelectorsForRule(rule: SiteRule | null): string[] {
  if (rule) {
    return [...ALWAYS_EXCLUDE_SELECTORS, ...(rule.excludeSelectors ?? [])];
  }
  return [...ALWAYS_EXCLUDE_SELECTORS, ...GENERIC_LAYOUT_EXCLUDE_SELECTORS];
}

/**
 * Full privacy & eligibility check for a root source element (used on both
 * initial scan AND re-checks of already-tracked elements so elements switched
 * into contenteditable/translate=no/hidden are immediately revoked, including
 * across ShadowRoot -> host boundaries).
 */
export function isSourceElementEligible(
  el: Element,
  excludeSelectors: string[]
): boolean {
  if (SKIP_TAGS.has(el.tagName)) return false;
  if (closestAcrossShadow(el, TRANSLATION_TAG)) return false;
  if (isEditableOrInsideEditable(el)) return false;
  if (matchesAnySelector(el, excludeSelectors, true)) return false;
  if (el instanceof HTMLElement && isHiddenBySite(el)) return false;
  return true;
}

function isSkippedElement(el: Element, excludeSelectors: string[]): boolean {
  if (el.hasAttribute(ATTR_ID)) return true;
  return !isSourceElementEligible(el, excludeSelectors);
}

/**
 * Find the nearest explicit HTML `lang` attribute on the element or its ancestors
 * (crossing ShadowRoot -> host boundaries and falling back to documentElement lang)
 * so pure-Kanji Japanese or zh-TW content is not misclassified by script heuristics alone.
 */
export function getEffectiveSourceLang(el: Element): string | undefined {
  let curr: Element | null = el;
  while (curr) {
    const lang = curr.getAttribute('lang')?.trim();
    if (lang) return lang;
    curr = getComposedParent(curr);
  }
  return document.documentElement?.getAttribute('lang')?.trim() || undefined;
}

/**
 * Extract clean prose text from an element while enforcing exclusion selectors,
 * translate="no", hidden subtrees, and editable descendants so sensitive/excluded
 * content is never sent to translation APIs.
 */
export function extractCleanText(
  el: HTMLElement,
  excludeSelectors: string[] = ALWAYS_EXCLUDE_SELECTORS
): string {
  const parts: string[] = [];

  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.nodeValue) parts.push(node.nodeValue);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const elem = node as Element;
    const tag = elem.tagName;

    if (tag === 'GOOOSLATE-TRANSLATION') return;
    if (tag === 'BR') {
      parts.push('\n');
      return;
    }
    // Preserve Twitter/X emoji images (<img alt="🔥">)
    if (tag === 'IMG') {
      const alt = elem.getAttribute('alt');
      if (alt && alt.length <= 4) {
        parts.push(alt);
      }
      return;
    }
    // Skip non-translatable / excluded / editable descendants
    if (elem !== el) {
      if (elem.getAttribute('translate') === 'no' || elem.classList.contains('notranslate')) {
        return;
      }
      if (isEditableOrInsideEditable(elem)) return;
      if (matchesAnySelector(elem, excludeSelectors, false)) return;
      if (elem instanceof HTMLElement && isSelfHidden(elem)) return;
    }

    // Keep inline <code> text inside a sentence so translation retains technical terms
    if (tag === 'CODE' && !elem.closest('pre')) {
      if (elem.textContent) parts.push(elem.textContent);
      return;
    }
    if (SKIP_TAGS.has(tag)) return;

    // An atomic comment can start with a bare text node followed by <p> blocks.
    if (tag === 'P' && elem !== el && parts.length) parts.push('\n');
    for (const child of Array.from(elem.childNodes)) {
      visit(child);
    }
  };

  visit(el);
  return normalizeText(parts.join(''));
}

function hasNestedBlockElement(el: HTMLElement): boolean {
  for (const child of Array.from(el.children)) {
    if (child.tagName === 'GOOOSLATE-TRANSLATION') continue;
    if (BLOCK_TAGS.has(child.tagName)) return true;
    if (child instanceof HTMLElement && hasNestedBlockElement(child)) return true;
  }
  return false;
}

function hasDirectTextContent(el: HTMLElement): boolean {
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE && node.nodeValue && node.nodeValue.trim().length > 0) {
      return true;
    }
  }
  return false;
}

function resolveInsertMode(
  el: HTMLElement,
  preferred?: 'append' | 'after'
): 'append' | 'after' {
  const parentTag = el.parentElement?.tagName;
  if (
    el.tagName === 'LI' ||
    el.tagName === 'TD' ||
    el.tagName === 'TH' ||
    el.tagName === 'DT' ||
    el.tagName === 'DD' ||
    el.tagName === 'FIGCAPTION' ||
    el.tagName === 'SUMMARY' ||
    parentTag === 'UL' ||
    parentTag === 'OL' ||
    parentTag === 'TR' ||
    parentTag === 'DL'
  ) {
    return 'append';
  }

  // Layout safety: never insert a sibling into a transformed or column-reverse parent
  if (
    el.parentElement &&
    typeof window !== 'undefined' &&
    typeof window.getComputedStyle === 'function'
  ) {
    const parentStyle = window.getComputedStyle(el.parentElement);
    if (
      (parentStyle.transform && parentStyle.transform !== 'none') ||
      parentStyle.flexDirection === 'column-reverse'
    ) {
      return 'append';
    }
  }

  if (preferred) return preferred;

  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (
      (style.display === 'flex' || style.display === 'inline-flex') &&
      !style.flexDirection.startsWith('column')
    ) {
      return 'after';
    }
    if (style.display === 'grid' || style.display === 'inline-grid') {
      return 'after';
    }
  }

  if (PREFERRED_PARAGRAPH_TAGS.has(el.tagName)) {
    return 'append';
  }

  return 'after';
}

/**
 * Discover root + all open ShadowRoots ONCE per scan pass.
 */
function collectSearchScopes(root: ParentNode): {
  scopes: ParentNode[];
  shadowRoots: ShadowRoot[];
} {
  const scopes: ParentNode[] = [];
  const shadowRoots: ShadowRoot[] = [];
  const visited = new Set<ParentNode>();

  const discover = (scope: ParentNode) => {
    if (visited.has(scope)) return;
    visited.add(scope);
    scopes.push(scope);

    if (scope instanceof HTMLElement && scope.shadowRoot && !visited.has(scope.shadowRoot)) {
      shadowRoots.push(scope.shadowRoot);
      discover(scope.shadowRoot);
    }

    const all = scope.querySelectorAll('*');
    for (const el of Array.from(all)) {
      if (el.shadowRoot && !visited.has(el.shadowRoot)) {
        shadowRoots.push(el.shadowRoot);
        discover(el.shadowRoot);
      }
    }
  };

  discover(root);
  return { scopes, shadowRoots };
}

function querySelectorsAcrossScopes(
  root: ParentNode,
  scopes: ParentNode[],
  selectors: string[]
): HTMLElement[] {
  const found: HTMLElement[] = [];
  const seen = new Set<Element>();

  for (const sel of selectors) {
    // Also test root itself when scanning a local subtree HTMLElement
    if (root instanceof HTMLElement && !seen.has(root)) {
      try {
        if (root.matches(sel)) {
          seen.add(root);
          found.push(root);
        }
      } catch {
        // ignore invalid selector
      }
    }

    for (const scope of scopes) {
      try {
        const matches = scope.querySelectorAll(sel);
        for (const el of Array.from(matches)) {
          if (el instanceof HTMLElement && !seen.has(el)) {
            seen.add(el);
            found.push(el);
          }
        }
      } catch {
        // ignore invalid selector
      }
    }
  }
  return found;
}

/**
 * Order-independent DOM containment deduplication:
 * - If two atomic matches nest (e.g. Telegram `.message .text-content` vs `.translatable-message`
 *   in either order), keep the innermost atomic block so the text is never duplicated.
 * - Otherwise, keep the outermost container so `walkContainer` walks it cleanly once.
 */
function deduplicateMatchedElements(
  elements: HTMLElement[],
  atomicSelectors: string[]
): HTMLElement[] {
  if (elements.length <= 1) return elements;

  const isAtomicSet = new Set<HTMLElement>();
  for (const el of elements) {
    if (atomicSelectors.length > 0 && matchesAnySelector(el, atomicSelectors, false)) {
      isAtomicSet.add(el);
    }
  }

  return elements.filter((el) => {
    const elAtomic = isAtomicSet.has(el);
    for (const other of elements) {
      if (other === el) continue;
      if (elAtomic && isAtomicSet.has(other)) {
        // Both atomic: keep innermost -> drop `el` if it contains `other`
        if (el.contains(other)) return false;
      } else {
        // Container vs child: keep outermost -> drop `el` if `other` contains `el`
        if (other.contains(el)) return false;
      }
    }
    return true;
  });
}

function walkContainer(
  container: HTMLElement | ShadowRoot,
  targetLang: string,
  minLength: number,
  excludeSelectors: string[],
  preferredInsertMode: 'append' | 'after' | undefined,
  collected: TranslationCandidate[],
  collectedSet: Set<HTMLElement>,
  shadowRoots: ShadowRoot[]
): void {
  const walk = (el: HTMLElement) => {
    if (collectedSet.has(el)) return;
    if (isSkippedElement(el, excludeSelectors)) return;

    const isPreferred = PREFERRED_PARAGRAPH_TAGS.has(el.tagName);
    const hasBlocks = hasNestedBlockElement(el);

    if (
      !el.shadowRoot &&
      !hasBlocks &&
      (isPreferred || hasDirectTextContent(el) || el.tagName === 'DIV')
    ) {
      const text = extractCleanText(el, excludeSelectors);
      const sourceLang = getEffectiveSourceLang(el);
      if (shouldTranslateText(text, targetLang, minLength, sourceLang)) {
        const insertMode = resolveInsertMode(el, preferredInsertMode);
        collectedSet.add(el);
        collected.push({
          element: el,
          text,
          insertMode,
          inline: shouldRenderInline(el, text, insertMode),
        });
      }
      return;
    }

    for (const child of Array.from(el.children)) {
      if (child instanceof HTMLElement) {
        walk(child);
      }
    }

    if (el.shadowRoot) {
      if (!shadowRoots.includes(el.shadowRoot)) {
        shadowRoots.push(el.shadowRoot);
      }
      for (const child of Array.from(el.shadowRoot.children)) {
        if (child instanceof HTMLElement) {
          walk(child);
        }
      }
    }
  };

  if (container instanceof HTMLElement) {
    walk(container);
  } else {
    for (const child of Array.from(container.children)) {
      if (child instanceof HTMLElement) {
        walk(child);
      }
    }
  }
}

function findGenericContentRoots(doc: Document): HTMLElement[] {
  const semanticCandidates = Array.from(
    doc.querySelectorAll<HTMLElement>('article, main, [role="main"]')
  ).filter((el) => !isHiddenBySite(el));

  const topSemantic = semanticCandidates.filter(
    (el) => !semanticCandidates.some((other) => other !== el && other.contains(el))
  );

  const totalTextLen = topSemantic.reduce(
    (sum, el) => sum + (el.textContent?.trim().length ?? 0),
    0
  );

  if (topSemantic.length > 0 && totalTextLen >= 200) {
    return topSemantic;
  }

  return doc.body ? [doc.body] : [];
}

export function ruleSelectors(rule: SiteRule): string[] {
  return [...rule.selectors, ...(rule.backupSelectors ?? []), ...(rule.fallbackSelectors ?? [])];
}

/**
 * Find the nearest translatable anchor for an untracked text/element mutation
 * so incremental updates stay local without full-document rescans.
 */
export function resolveLocalScanAnchor(
  node: Node,
  rule: SiteRule | null
): HTMLElement | ShadowRoot | null {
  const startEl =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement;
  if (!startEl) {
    const rootNode = node.getRootNode?.();
    return rootNode instanceof ShadowRoot ? rootNode : null;
  }
  if (startEl.closest(TRANSLATION_TAG)) return null;

  if (rule) {
    for (const sel of ruleSelectors(rule)) {
      try {
        const matched = startEl.closest<HTMLElement>(sel);
        if (matched) return matched;
      } catch {
        // ignore invalid selector
      }
    }
    return startEl instanceof HTMLElement ? startEl : null;
  }

  let curr: HTMLElement | null = startEl instanceof HTMLElement ? startEl : startEl.parentElement;
  while (curr && curr !== document.body && !BLOCK_TAGS.has(curr.tagName)) {
    curr = curr.parentElement;
  }
  return curr;
}

export function collectCandidatesWithScopes(
  root: Document | HTMLElement | ShadowRoot,
  targetLang: string,
  rule: SiteRule | null,
  allowFallback = true
): CandidateScanResult {
  const candidates: TranslationCandidate[] = [];
  const collectedSet = new Set<HTMLElement>();
  const excludeSelectors = buildExcludeSelectorsForRule(rule);

  if (rule) {
    if (rule.restricted) return { candidates, shadowRoots: [], matchedElements: [] };
    const atomicSelectors = rule.atomicBlockSelectors ?? [];
    const minLength = rule.minLength ?? 2;

    const { scopes, shadowRoots } = collectSearchScopes(root);
    // Check each region independently. An issue body must not mask a missing title.
    // A filtered primary match still owns its subtree, including hidden/target-language
    // text. Never substitute an ancestor of that match or re-scan its descendants.
    const matchedElements = querySelectorsAcrossScopes(root, scopes, rule.selectors);
    const recovery = new Map<HTMLElement, TranslationCandidate['recovery']>();
    const supplement = (selectors: string[] | undefined, kind: 'backup' | 'fallback') => {
      if (!selectors?.length) return;
      const previous = new Set<Element>(matchedElements);
      const parents = new Set<Element>();
      for (const el of matchedElements) {
        for (let p = getComposedParent(el); p && !parents.has(p); p = getComposedParent(p)) {
          parents.add(p);
        }
      }
      for (const el of querySelectorsAcrossScopes(root, scopes, selectors)) {
        if (parents.has(el)) continue;
        let p: Element | null = el;
        while (p && !previous.has(p)) p = getComposedParent(p);
        if (p) continue;
        matchedElements.push(el);
        recovery.set(el, kind);
      }
    };
    supplement(rule.backupSelectors, 'backup');
    if (allowFallback) supplement(rule.fallbackSelectors, 'fallback');

    for (const el of deduplicateMatchedElements(matchedElements, atomicSelectors)) {
      if (collectedSet.has(el)) continue;
      if (isSkippedElement(el, excludeSelectors)) continue;

      const start = candidates.length;
      const isAtomic =
        atomicSelectors.length > 0 && matchesAnySelector(el, atomicSelectors, false);

      if (isAtomic || (!el.shadowRoot && !hasNestedBlockElement(el))) {
        const text = extractCleanText(el, excludeSelectors);
        const sourceLang = getEffectiveSourceLang(el);
        if (shouldTranslateText(text, targetLang, minLength, sourceLang)) {
          const insertMode = resolveInsertMode(el, rule.insertMode);
          collectedSet.add(el);
          candidates.push({
            element: el,
            text,
            insertMode,
            inline: shouldRenderInline(el, text, insertMode),
          });
        }
      } else {
        walkContainer(
          el,
          targetLang,
          minLength,
          excludeSelectors,
          rule.insertMode,
          candidates,
          collectedSet,
          shadowRoots
        );
      }
      const kind = recovery.get(el);
      if (kind) {
        for (let i = start; i < candidates.length; i++) candidates[i].recovery = kind;
      }
    }

    return { candidates, shadowRoots, matchedElements };
  }

  // Generic mode
  const shadowRoots: ShadowRoot[] = [];
  const roots: Array<HTMLElement | ShadowRoot> =
    root.nodeType === 9
      ? findGenericContentRoots(root as Document)
      : [root as HTMLElement | ShadowRoot];

  for (const container of roots) {
    walkContainer(
      container,
      targetLang,
      3,
      excludeSelectors,
      undefined,
      candidates,
      collectedSet,
      shadowRoots
    );
  }

  return { candidates, shadowRoots, matchedElements: [] };
}

export function collectTranslationCandidates(
  root: Document | HTMLElement | ShadowRoot,
  targetLang: string,
  rule: SiteRule | null
): TranslationCandidate[] {
  return collectCandidatesWithScopes(root, targetLang, rule).candidates;
}
