import type { ExtensionSettings, SiteRule } from './types';

export const BUILTIN_SITE_RULES: SiteRule[] = [
  {
    name: 'X / Twitter',
    matches: ['x.com', 'twitter.com'],
    selectors: [
      '[data-testid="tweetText"]',
      '[data-testid="UserDescription"]',
      '[data-testid="card.layoutSmall.detail"] > div:first-child',
      '[data-testid="card.layoutLarge.detail"] > div:first-child',
      '[data-testid="twitterArticleRichTextView"]',
      '[data-testid="longformRichTextComponent"]',
    ],
    atomicBlockSelectors: [
      '[data-testid="tweetText"]',
      '[data-testid="UserDescription"]',
    ],
    excludeSelectors: [
      '[data-testid="User-Name"]',
      'nav',
      'header',
      '[data-testid="sidebarColumn"] [data-testid="trend"]',
      '[role="button"]',
      'time',
    ],
    // Insert as sibling right after tweetText so React's internal children reconciler never breaks
    insertMode: 'after',
    minLength: 2,
    multilingual: true,
  },
  {
    name: 'GitHub',
    matches: ['github.com'],
    selectors: [
      '.markdown-body',
      '.comment-body',
      '.js-issue-title',
      '.gh-header-title .markdown-title',
      '[data-testid="issue-body"]',
    ],
    excludeSelectors: [
      'pre',
      'code',
      '.highlight',
      '.blob-code',
      '.file-header',
      '.js-file-line-container',
      'nav',
      'header',
      'footer',
    ],
    insertMode: 'append',
    minLength: 3,
    multilingual: true,
  },
  {
    name: 'Reddit',
    matches: ['reddit.com'],
    selectors: [
      'shreddit-post [slot="title"]',
      'shreddit-post [slot="text-body"]',
      'shreddit-comment [slot="comment"]',
      '.md',
      'a.title',
    ],
    atomicBlockSelectors: ['shreddit-post [slot="title"]', 'a.title'],
    excludeSelectors: ['pre', 'code', 'nav', 'header', 'footer'],
    insertMode: 'append',
    minLength: 3,
    multilingual: true,
  },
  {
    name: 'Hacker News',
    matches: ['news.ycombinator.com'],
    selectors: ['.titleline > a', '.commtext', '.toptext'],
    atomicBlockSelectors: ['.titleline > a'],
    excludeSelectors: ['pre', 'code', '.reply', '.sitebit'],
    insertMode: 'after',
    minLength: 3,
  },
  {
    name: 'YouTube',
    matches: ['youtube.com'],
    selectors: [
      'ytd-watch-metadata h1 yt-formatted-string',
      '#video-title',
      '#description-inline-expander yt-formatted-string',
      '#content-text',
      '#post-text',
    ],
    atomicBlockSelectors: [
      'ytd-watch-metadata h1 yt-formatted-string',
      '#video-title',
      '#content-text',
      '#post-text',
    ],
    excludeSelectors: [
      '#channel-name',
      'ytd-channel-name',
      '#metadata-line',
      '#header-author',
      'nav',
      'ytd-mini-guide-renderer',
    ],
    insertMode: 'after',
    minLength: 2,
    multilingual: true,
  },
  {
    name: 'Stack Overflow',
    matches: [
      'stackoverflow.com',
      'stackexchange.com',
      'superuser.com',
      'serverfault.com',
      'askubuntu.com',
    ],
    selectors: ['#question-header h1 a', '.s-prose', '.comment-copy'],
    atomicBlockSelectors: ['#question-header h1 a', '.comment-copy'],
    excludeSelectors: [
      'pre',
      'code',
      '.post-tag',
      '.user-info',
      '.s-code-block',
      'nav',
      'header',
      'footer',
    ],
    insertMode: 'append',
    minLength: 3,
  },
  {
    name: 'Wikipedia',
    matches: ['wikipedia.org'],
    selectors: ['#firstHeading', '#mw-content-text .mw-parser-output'],
    atomicBlockSelectors: ['#firstHeading'],
    excludeSelectors: [
      '.reflist',
      '.references',
      '.navbox',
      '.vertical-navbox',
      '.mw-editsection',
      'sup.reference',
      '.hatnote',
      '.toc',
      '#toc',
      '.infobox',
      '.sidebar',
      'pre',
      'code',
      '.mwe-math-element',
    ],
    insertMode: 'append',
    minLength: 3,
  },
  {
    name: 'arXiv',
    matches: ['arxiv.org'],
    selectors: ['h1.title', 'blockquote.abstract', '.list-title', '.list-comments'],
    atomicBlockSelectors: ['h1.title', 'blockquote.abstract'],
    excludeSelectors: [
      '.descriptor',
      '.authors',
      '.dateline',
      '.metatable',
      '.submission-history',
      'nav',
      'header',
      'footer',
    ],
    insertMode: 'append',
    minLength: 3,
  },
  {
    name: 'Gmail',
    matches: ['mail.google.com'],
    selectors: ['h2.hP', '.a3s.aiL', '.a3s'],
    atomicBlockSelectors: ['h2.hP'],
    excludeSelectors: ['pre', 'code', '.gmail_signature', '.adm', '[role="navigation"]', 'nav'],
    insertMode: 'append',
    minLength: 3,
    multilingual: true,
  },
  {
    name: 'Google Search',
    matches: ['google.com', 'google.com.hk', 'google.co.jp', 'google.co.uk'],
    selectors: ['#search h3', '#search .VwiC3b', '#search .hgKElc', '#search .IZ6rdc'],
    atomicBlockSelectors: ['#search h3', '#search .VwiC3b'],
    excludeSelectors: ['cite', 'nav', 'header', 'footer', '[role="navigation"]'],
    // Must append inside <h3> because Google Search wraps <h3> in a transform/column-reverse <a>
    insertMode: 'append',
    minLength: 3,
    multilingual: true,
  },
  {
    name: 'Discord',
    matches: ['discord.com'],
    selectors: ['[id^="message-content-"]'],
    atomicBlockSelectors: ['[id^="message-content-"]'],
    excludeSelectors: ['pre', 'code', 'nav', 'header'],
    insertMode: 'after',
    minLength: 2,
    multilingual: true,
  },
  {
    name: 'Telegram Web',
    matches: ['web.telegram.org'],
    selectors: ['.translatable-message', '.message .text-content'],
    atomicBlockSelectors: ['.translatable-message', '.message .text-content'],
    excludeSelectors: ['pre', 'code', '.time', '.reactions'],
    insertMode: 'after',
    minLength: 2,
    multilingual: true,
  },
  {
    name: 'Bluesky',
    matches: ['bsky.app'],
    selectors: ['[data-testid="postText"]', '[data-testid="profileHeaderDescription"]'],
    atomicBlockSelectors: ['[data-testid="postText"]', '[data-testid="profileHeaderDescription"]'],
    excludeSelectors: ['nav', 'header', '[role="button"]'],
    insertMode: 'after',
    minLength: 2,
    multilingual: true,
  },
];

export function hostnameMatches(hostname: string, pattern: string): boolean {
  if (typeof hostname !== 'string' || typeof pattern !== 'string') return false;
  const cleanHost = hostname.toLowerCase().trim();
  const cleanPattern = pattern.toLowerCase().trim().replace(/^\*\./, '');
  if (!cleanPattern) return false;
  if (cleanPattern === '*') return true;
  return cleanHost === cleanPattern || cleanHost.endsWith(`.${cleanPattern}`);
}

export function isValidCssSelector(selector: string): boolean {
  if (typeof selector !== 'string' || !selector.trim()) return false;
  if (typeof document !== 'undefined' && typeof document.createDocumentFragment === 'function') {
    try {
      document.createDocumentFragment().querySelector(selector);
      return true;
    } catch {
      return false;
    }
  }
  return true;
}

export interface SiteRuleValidationResult {
  rules: SiteRule[];
  errors: string[];
}

function validateStringArray(
  val: unknown,
  field: string,
  ruleIndex: number,
  errors: string[],
  checkCss = false
): string[] | null {
  if (!Array.isArray(val)) {
    errors.push(`第 ${ruleIndex + 1} 条规则的 ${field} 必须是字符串数组`);
    return null;
  }
  const out: string[] = [];
  for (let j = 0; j < val.length; j++) {
    const item = val[j];
    if (typeof item !== 'string' || !item.trim()) {
      errors.push(`第 ${ruleIndex + 1} 条规则的 ${field}[${j}] 必须是非空字符串`);
      return null;
    }
    const trimmed = item.trim();
    if (checkCss && !isValidCssSelector(trimmed)) {
      errors.push(`第 ${ruleIndex + 1} 条规则的 ${field}[${j}] 不是合法 CSS 选择器: ${trimmed}`);
      return null;
    }
    out.push(trimmed);
  }
  return out;
}

export function validateCustomSiteRules(rawJson: string): SiteRuleValidationResult {
  if (!rawJson.trim()) return { rules: [], errors: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      rules: [],
      errors: [`JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`],
    };
  }
  if (!Array.isArray(parsed)) {
    return { rules: [], errors: ['根节点必须是 JSON 数组'] };
  }

  const rules: SiteRule[] = [];
  const errors: string[] = [];

  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`第 ${i + 1} 条规则必须是对象`);
      continue;
    }
    const record = item as Record<string, unknown>;
    const matches = validateStringArray(record.matches, 'matches', i, errors, false);
    const selectors = validateStringArray(record.selectors, 'selectors', i, errors, true);
    if (!matches || matches.length === 0) {
      if (matches) errors.push(`第 ${i + 1} 条规则的 matches 不能为空`);
      continue;
    }
    if (!selectors || selectors.length === 0) {
      if (selectors) errors.push(`第 ${i + 1} 条规则的 selectors 不能为空`);
      continue;
    }

    let excludeSelectors: string[] | undefined;
    if (record.excludeSelectors !== undefined) {
      const validated = validateStringArray(record.excludeSelectors, 'excludeSelectors', i, errors, true);
      if (!validated) continue;
      excludeSelectors = validated;
    }

    let atomicBlockSelectors: string[] | undefined;
    if (record.atomicBlockSelectors !== undefined) {
      const validated = validateStringArray(record.atomicBlockSelectors, 'atomicBlockSelectors', i, errors, true);
      if (!validated) continue;
      atomicBlockSelectors = validated;
    }

    let insertMode: 'append' | 'after' | undefined;
    if (record.insertMode !== undefined) {
      if (record.insertMode !== 'append' && record.insertMode !== 'after') {
        errors.push(`第 ${i + 1} 条规则的 insertMode 只能是 "append" 或 "after"`);
        continue;
      }
      insertMode = record.insertMode;
    }

    let minLength: number | undefined;
    if (record.minLength !== undefined) {
      if (typeof record.minLength !== 'number' || !Number.isFinite(record.minLength) || record.minLength < 1) {
        errors.push(`第 ${i + 1} 条规则的 minLength 必须是 >= 1 的数字`);
        continue;
      }
      minLength = Math.floor(record.minLength);
    }

    const name =
      typeof record.name === 'string' && record.name.trim()
        ? record.name.trim()
        : `自定义规则 #${i + 1}`;
    const multilingual = typeof record.multilingual === 'boolean' ? record.multilingual : undefined;

    rules.push({
      name,
      matches,
      selectors,
      excludeSelectors,
      atomicBlockSelectors,
      insertMode,
      minLength,
      multilingual,
    });
  }

  return { rules, errors };
}

export function parseCustomSiteRules(rawJson: string): SiteRule[] {
  return validateCustomSiteRules(rawJson).rules;
}

export function matchSiteRule(
  hostname: string,
  customRulesJson = ''
): SiteRule | null {
  const customRules = parseCustomSiteRules(customRulesJson);
  for (const rule of [...customRules, ...BUILTIN_SITE_RULES]) {
    if (rule.matches.some((pattern) => hostnameMatches(hostname, pattern))) {
      return rule;
    }
  }
  return null;
}

export function isLoopbackBaseUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost');
  } catch {
    return false;
  }
}

export function isApiConfigured(
  settings: Pick<ExtensionSettings, 'baseUrl' | 'model' | 'apiKey'>
): boolean {
  if (!settings.baseUrl.trim() || !settings.model.trim()) return false;
  if (isLoopbackBaseUrl(settings.baseUrl)) return true;
  return settings.apiKey.trim().length > 0;
}

export interface DomainAutoMatch {
  auto: boolean;
  matchedBy?: string;
  inheritedParent?: boolean;
  source: 'excluded' | 'all' | 'whitelist' | 'none';
}

export function inspectDomainAutoTranslate(
  hostname: string,
  settings: Pick<
    ExtensionSettings,
    'autoTranslateAll' | 'autoTranslateDomains' | 'excludedDomains'
  >
): DomainAutoMatch {
  const cleanHost = hostname.toLowerCase().trim();
  const excludedMatch = settings.excludedDomains.find((p) => hostnameMatches(cleanHost, p));
  if (excludedMatch) {
    return {
      auto: false,
      matchedBy: excludedMatch,
      inheritedParent: excludedMatch.toLowerCase().trim().replace(/^\*\./, '') !== cleanHost,
      source: 'excluded',
    };
  }
  if (settings.autoTranslateAll) {
    return { auto: true, source: 'all' };
  }
  const allowMatch = settings.autoTranslateDomains.find((p) => hostnameMatches(cleanHost, p));
  if (allowMatch) {
    return {
      auto: true,
      matchedBy: allowMatch,
      inheritedParent: allowMatch.toLowerCase().trim().replace(/^\*\./, '') !== cleanHost,
      source: 'whitelist',
    };
  }
  return { auto: false, source: 'none' };
}

export function shouldAutoTranslateDomain(
  hostname: string,
  settings: Pick<
    ExtensionSettings,
    'autoTranslateAll' | 'autoTranslateDomains' | 'excludedDomains'
  >
): boolean {
  return inspectDomainAutoTranslate(hostname, settings).auto;
}
