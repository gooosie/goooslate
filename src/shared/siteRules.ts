import type { ExtensionSettings, SiteRule } from './types';

const X_TEXT_BLOCKS = [
  '[data-testid="tweetText"]',
  '[data-testid="UserDescription"]',
  // Feed, detail and quoted posts share a text container. X omits lang
  // when showing its own translation, but keeps the post typography.
  'article div[dir="auto"].whitespace-pre-wrap:is([lang], .letterforms-chirp)',
  'main [class*="--profile-avatar-size:"] > div[dir="auto"].whitespace-pre-wrap',
];

export const BUILTIN_SITE_RULES: SiteRule[] = [
  {
    name: 'X / Twitter',
    matches: ['x.com', 'twitter.com'],
    selectors: [
      ...X_TEXT_BLOCKS,
      '[data-testid="card.layoutSmall.detail"] > div:first-child',
      '[data-testid="card.layoutLarge.detail"] > div:first-child',
      '[data-testid="twitterArticleRichTextView"]',
      '[data-testid="longformRichTextComponent"]',
    ],
    atomicBlockSelectors: X_TEXT_BLOCKS,
    excludeSelectors: [
      '[data-testid="User-Name"]',
      'nav',
      'header',
      '[data-testid="sidebarColumn"] [data-testid="trend"]',
      '[role="button"]',
      '[role="textbox"]',
      'time',
    ],
    // Leave React's text and expansion controls intact.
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
      '[data-testid="issue-title"]',
      '[data-testid="issue-listitem-title-link"]',
    ],
    backupSelectors: ['[data-testid="issue-body"]', 'main h3 a[href*="/issues/"]'],
    excludeSelectors: [
      'pre',
      'code',
      '.highlight',
      '.blob-code',
      '.file-header',
      '.js-file-line-container',
      'form',
      '[role="menu"]',
      '[role="toolbar"]',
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
    atomicBlockSelectors: ['.titleline > a', '.commtext', '.toptext'],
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
    backupSelectors: [
      '#description-inline-expander yt-attributed-string',
      'yt-lockup-view-model h3',
    ],
    watchExpansion: '#description-inline-expander',
    atomicBlockSelectors: [
      'ytd-watch-metadata h1 yt-formatted-string',
      '#video-title',
      '#content-text',
      '#post-text',
      'yt-lockup-view-model h3',
    ],
    excludeSelectors: [
      '#movie_player',
      'ytd-transcript-renderer',
      'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]',
      'transcript-segment-view-model',
      'ytd-transcript-segment-renderer',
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
    backupSelectors: ['.s-post-summary--content-title a', '.s-post-summary--content-excerpt'],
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
    selectors: [
      'h1.title',
      'blockquote.abstract',
      '.list-title',
      '.list-comments',
      // LaTeXML full papers (/html/...) use a separate layout from /abs/ and /list/.
      '.ltx_document :is(.ltx_title, .ltx_p, .ltx_caption)',
      'li.arxiv-result p.title',
      'li.arxiv-result p.abstract',
    ],
    backupSelectors: ['li.arxiv-result .abstract-short', 'li.arxiv-result .abstract-full'],
    watchExpansion: 'li.arxiv-result .abstract',
    atomicBlockSelectors: ['h1.title', 'blockquote.abstract'],
    excludeSelectors: [
      '.descriptor',
      '.authors',
      '.dateline',
      '.metatable',
      '.submission-history',
      'li.arxiv-result .list-title',
      'li.arxiv-result .abstract a.is-size-7',
      'li.arxiv-result .authors',
      '.ltx_authors',
      '.ltx_bibliography',
      '.ltx_listing',
      '.ltx_equation',
      '.ltx_equationgroup',
      'math[display="block"]',
      // Inline MathML repeats the rendered variables in hidden TeX annotations.
      'math annotation',
      'math annotation-xml',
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
    selectors: ['.translatable-message', '.message .text-content', '.Message .text-content'],
    atomicBlockSelectors: ['.translatable-message', '.message .text-content', '.Message .text-content'],
    excludeSelectors: [
      'pre', 'code', '.time', '.message-time', '.MessageMeta', '.reactions', '.Reactions',
      '.reply', '.Reply', '.reply-markup', '.embedded-message', '.replied-message',
      '[role="textbox"]', 'form', 'nav', 'header',
    ],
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
  customRulesJson = '',
  pathname = '/'
): SiteRule | null {
  const host = hostname.trim().toLowerCase();
  const matches = (rule: SiteRule) => rule.matches.some(pattern => hostnameMatches(host, pattern));
  const custom = parseCustomSiteRules(customRulesJson).find(matches);
  if (custom) return custom;
  const rule = BUILTIN_SITE_RULES.find(matches);
  if (!rule) return null;

  // Public reading pages get a second, tightly scoped set of prose selectors.
  // Never inherit these from a parent domain or supply them to custom rules.
  const prose = ':is(h1, h2, h3, h4, p, blockquote, figcaption)';
  const reading = (base: SiteRule, root: string): SiteRule => ({
    ...base,
    fallbackSelectors: [`${root} ${prose}`],
    excludeSelectors: [
      ...(base.excludeSelectors ?? []),
      'aside', 'form', 'nav', 'footer', '[role="navigation"]', '[role="dialog"]',
      '[role="textbox"]', '[aria-busy="true"]', 'pre', 'code',
    ],
  });
  if (rule.name === 'Google Search') {
    const searchHost = rule.matches.some(base => host === base || host === `www.${base}`);
    if (searchHost && /^\/(?:search|webhp)?\/?$/.test(pathname)) return rule;
    if (host === 'support.google.com' && /^\/[^/]+\/answer\/\d+/.test(pathname)) {
      return reading({
        name: 'Google 帮助', matches: [host], minLength: 3,
        selectors: ['article h1', 'article .article-content-container'],
        excludeSelectors: ['.feedback', '.user-feedback', '[role="complementary"]'],
        watchExpansion: 'article .article-content-container',
      }, 'article');
    }
    if (host === 'developers.google.com' && /\/docs(?:\/|$)/.test(pathname)) {
      return reading({
        name: 'Google 开发文档', matches: [host], minLength: 3,
        selectors: ['article h1', 'article .devsite-article-body :is(h2, h3, h4, p, li, dt, dd, blockquote, figcaption, td)'],
        atomicBlockSelectors: ['article h1'],
        insertMode: 'append',
        excludeSelectors: ['devsite-feedback', 'devsite-code', 'devsite-toc'],
      }, 'main article');
    }
    // A null rule would turn accounts, private documents and chats into generic pages.
    return { name: 'Google · 受限', matches: [host], selectors: [], restricted: true };
  }
  if (host === 'docs.github.com') {
    return reading({
      ...rule,
      selectors: ['main h1', 'main #article-intro', 'main .article-intro', 'main .markdown-body'],
      backupSelectors: ['main #article-contents'],
    }, 'main article');
  }
  if ((host === 'arxiv.org' || host === 'www.arxiv.org') && pathname.startsWith('/html/')) {
    return reading(rule, 'article');
  }
  if (rule.name === 'Wikipedia' && /^\/wiki\/[^/:]+$/.test(pathname)) {
    return reading(rule, '#mw-content-text');
  }
  return rule;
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
