const URL_RE = /https?:\/\/\S+|www\.\S+/gi;
const HANDLE_OR_TAG_RE = /(?:^|\s)[@#][\w.-]+/g;
const HAN_RE = /\p{Script=Han}/gu;
const KANA_RE = /[\u3040-\u309F\u30A0-\u30FF]/g;
const HANGUL_RE = /[\uAC00-\uD7AF\u1100-\u11FF]/g;
const LATIN_RE = /[A-Za-zÀ-ÖØ-öø-ÿ]/g;
const LETTER_RE = /\p{Letter}/gu;

/**
 * Normalize whitespace while preserving meaningful line breaks.
 */
export function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Decide whether a piece of text should be sent to the translation API.
 * Skips pure numbers/punctuation/URLs/@handles and text already in targetLang.
 * Treats Simplified and Traditional Chinese as the same language family so
 * Chinese readers are not charged LLM tokens on Traditional Chinese pages.
 */
export function shouldTranslateText(
  rawText: string,
  targetLang: string,
  minLength = 2,
  sourceLang?: string
): boolean {
  const text = normalizeText(rawText);
  if (text.length < minLength) return false;

  // Strip URLs and @mentions / #hashtags to inspect actual prose content
  const cleaned = text.replace(URL_RE, ' ').replace(HANDLE_OR_TAG_RE, ' ').trim();
  const letters = cleaned.match(LETTER_RE) ?? [];

  if (letters.length < minLength) {
    return false;
  }

  // Skip code-like / pure symbol heavy strings
  if (letters.length / Math.max(cleaned.replace(/\s+/g, '').length, 1) < 0.25) {
    return false;
  }

  const totalLetters = letters.length;
  const hanCount = (cleaned.match(HAN_RE) ?? []).length;
  const kanaCount = (cleaned.match(KANA_RE) ?? []).length;
  const hangulCount = (cleaned.match(HANGUL_RE) ?? []).length;
  const latinCount = (cleaned.match(LATIN_RE) ?? []).length;

  const lang = targetLang.toLowerCase();
  const src = sourceLang?.trim().toLowerCase().replace(/_/g, '-') ?? '';
  const srcPrimary = src.split('-')[0];
  const targetPrimary = lang.split('-')[0];

  // Explicit source language metadata overrides ambiguous script-only skips
  if (src) {
    // Explicit Japanese (even pure-Kanji headings like "東京都大学入学試験") -> translate to Chinese
    if (srcPrimary === 'ja' && targetPrimary === 'zh') {
      return true;
    }
  }

  if (lang.startsWith('zh')) {
    // Compare Han characters against Latin word count (since 1 Han char ≈ 1 morpheme,
    // while 1 English word averages ~5 Latin letters). This accurately skips mixed
    // Chinese tech posts like "DeepSeek API 非常好用！" while still translating English
    // posts that quote a few Chinese terms.
    const latinWords = (cleaned.match(/[A-Za-zÀ-ÖØ-öø-ÿ]+/g) ?? []).length;
    const hanWordRatio = hanCount / Math.max(hanCount + latinWords, 1);
    if (
      kanaCount === 0 &&
      hangulCount === 0 &&
      ((hanCount / totalLetters >= 0.55) || (hanCount >= 3 && hanWordRatio >= 0.55))
    ) {
      return false;
    }
  } else if (lang.startsWith('en')) {
    if (src && srcPrimary !== 'en' && srcPrimary !== 'und') {
      return true;
    }
    // Mostly ASCII/Latin letters and no CJK/Kana/Hangul -> likely already English
    const asciiLatin = (cleaned.match(/[A-Za-z]/g) ?? []).length;
    if (asciiLatin / totalLetters >= 0.92 && hanCount === 0 && kanaCount === 0 && hangulCount === 0) {
      return false;
    }
  } else if (lang.startsWith('ja')) {
    if (kanaCount > 0 && (hanCount + kanaCount) / totalLetters >= 0.6) {
      return false;
    }
  } else if (lang.startsWith('ko')) {
    if (hangulCount / totalLetters >= 0.5) {
      return false;
    }
  }

  // For pure Latin target languages (fr/de/es), only skip if there's no meaningful letters
  if (latinCount === 0 && hanCount === 0 && kanaCount === 0 && hangulCount === 0) {
    return totalLetters >= minLength;
  }

  return true;
}

export function htmlLangMatchesTarget(htmlLang: string, targetLang: string): boolean {
  const docLang = htmlLang.trim().toLowerCase().replace(/_/g, '-');
  const target = targetLang.trim().toLowerCase().replace(/_/g, '-');
  if (!docLang || !target) return false;
  const docPrimary = docLang.split('-')[0];
  const targetPrimary = target.split('-')[0];
  return docPrimary === targetPrimary;
}

function resolveDocumentSourceLang(doc: Document, proseRoot: Element | null): string | undefined {
  let curr: Element | null = proseRoot;
  while (curr) {
    const lang = curr.getAttribute('lang')?.trim();
    if (lang) return lang;
    curr = curr.parentElement;
  }
  return doc.documentElement?.getAttribute('lang')?.trim() || undefined;
}

export type PageLanguageState = 'target' | 'foreign' | 'insufficient';

/**
 * Page-level language check distinguishing confirmed target-language pages,
 * confirmed foreign pages, and sparse/hydrating SPA shells ('insufficient').
 * Never skips multilingual social/dev platforms (X, GitHub, Reddit) where UI chrome may
 * be in Chinese while user posts are in English.
 */
export function detectPageLanguageState(
  doc: Document,
  targetLang: string,
  isMultilingualSite = false
): PageLanguageState {
  if (isMultilingualSite) return 'foreign';

  const samples: string[] = [];
  if (doc.title?.trim()) {
    samples.push(doc.title.trim());
  }

  // Prefer main content prose blocks; fall back to body text
  const proseRoot =
    doc.querySelector('article, main, [role="main"]') ?? doc.body;

  if (proseRoot) {
    const blocks = proseRoot.querySelectorAll('h1, h2, h3, p, li, blockquote');
    let collectedLen = 0;
    for (const el of Array.from(blocks)) {
      if (el.closest('pre, code, script, style, nav, footer')) continue;
      const t = normalizeText(el.textContent ?? '');
      if (t.length < 4) continue;
      samples.push(t);
      collectedLen += t.length;
      if (collectedLen >= 1800) break;
    }

    if (collectedLen < 60) {
      const bodySample = normalizeText((proseRoot.textContent ?? '').slice(0, 2000));
      if (bodySample) samples.push(bodySample);
    }
  }

  const combined = samples.join(' ');
  const letterCount = (combined.match(LETTER_RE) ?? []).length;
  const pageSourceLang = resolveDocumentSourceLang(doc, proseRoot);

  // If we have enough real prose text, combine prose heuristics with explicit
  // document/container lang metadata (e.g. zh-TW -> zh-CN or lang="ja" pure-Kanji),
  // while still letting Han-heavy Chinese prose override mistaken <html lang="en">.
  if (letterCount >= 24) {
    return shouldTranslateText(combined, targetLang, 2, pageSourceLang) ? 'foreign' : 'target';
  }

  // Sparse / still-hydrating SPA shell: do NOT permanently lock out auto-start
  return 'insufficient';
}

export function isPageAlreadyTargetLanguage(
  doc: Document,
  targetLang: string,
  isMultilingualSite = false
): boolean {
  const state = detectPageLanguageState(doc, targetLang, isMultilingualSite);
  if (state === 'target') return true;
  if (state === 'foreign') return false;

  const htmlLang = doc.documentElement?.getAttribute('lang') ?? '';
  return htmlLangMatchesTarget(htmlLang, targetLang);
}
