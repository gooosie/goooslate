import { describe, expect, it, vi, beforeEach } from 'vitest';
import { isPageAlreadyTargetLanguage, shouldTranslateText } from '@shared/language';
import { isApiConfigured, matchSiteRule, shouldAutoTranslateDomain } from '@shared/siteRules';
import { DEFAULT_SETTINGS } from '@shared/defaults';
import { toPublicSettings } from '@shared/storage';
import {
  parseBatchJsonResponse,
  resolveAnthropicEndpoint,
  resolveOpenAiEndpoint,
} from '../src/background/providers';
import { translateItems } from '../src/background/translator';
import { translationCache } from '../src/background/cache';
import { collectTranslationCandidates } from '../src/content/domWalker';
import {
  injectTranslationPlaceholder,
  removeAllInjectedTranslations,
  setTranslationDone,
} from '../src/content/injector';
import { PageTranslator } from '../src/content/scheduler';

describe('language detection', () => {
  it('skips Chinese text when targetLang is zh-CN', () => {
    expect(shouldTranslateText('这是一段本来就是中文的推文内容。', 'zh-CN')).toBe(false);
    expect(shouldTranslateText('DeepSeek API 非常好用！', 'zh-CN')).toBe(false);
  });

  it('translates English and Japanese text when targetLang is zh-CN', () => {
    expect(shouldTranslateText('Building a lightweight bilingual Chrome extension.', 'zh-CN')).toBe(true);
    expect(shouldTranslateText('これは日本語のテストです。', 'zh-CN')).toBe(true);
  });

  it('skips URLs, pure @mentions, and numbers', () => {
    expect(shouldTranslateText('https://example.com/foo/bar', 'zh-CN')).toBe(false);
    expect(shouldTranslateText('@elonmusk @openai #AI', 'zh-CN')).toBe(false);
    expect(shouldTranslateText('123,456.78', 'zh-CN')).toBe(false);
  });

  it('detects page-level target language accurately while respecting multilingual feeds', () => {
    document.documentElement.setAttribute('lang', 'en');
    document.title = '深入理解 TypeScript 编译器原理';
    document.body.innerHTML = `
      <article>
        <h1>深入理解 TypeScript 编译器原理</h1>
        <p>本文介绍 TypeScript 编译器如何解析 AST、执行类型检查并生成目标 JavaScript 代码。</p>
      </article>
    `;
    // Even with stale <html lang="en">, Chinese prose is detected as already zh-CN
    expect(isPageAlreadyTargetLanguage(document, 'zh-CN', false)).toBe(true);
    // Multilingual feed sites (e.g. X with Chinese UI) are never auto-skipped at page level
    expect(isPageAlreadyTargetLanguage(document, 'zh-CN', true)).toBe(false);

    document.title = 'Understanding Browser Rendering';
    document.body.innerHTML = `
      <article>
        <h1>Understanding Browser Rendering</h1>
        <p>Modern browsers parse HTML into a DOM tree, compute styles, and paint layers onto the screen.</p>
      </article>
    `;
    expect(isPageAlreadyTargetLanguage(document, 'zh-CN', false)).toBe(false);
  });
});

describe('provider endpoints and batch parsing', () => {
  it('normalizes OpenAI and Anthropic endpoints cleanly', () => {
    expect(resolveOpenAiEndpoint('https://api.deepseek.com')).toBe(
      'https://api.deepseek.com/v1/chat/completions'
    );
    expect(resolveOpenAiEndpoint('https://api.openai.com/v1/')).toBe(
      'https://api.openai.com/v1/chat/completions'
    );
    expect(resolveOpenAiEndpoint('https://my-proxy.dev/custom/chat/completions')).toBe(
      'https://my-proxy.dev/custom/chat/completions'
    );

    expect(resolveAnthropicEndpoint('https://api.anthropic.com')).toBe(
      'https://api.anthropic.com/v1/messages'
    );
    expect(resolveAnthropicEndpoint('https://api.deepseek.com/anthropic')).toBe(
      'https://api.deepseek.com/anthropic/v1/messages'
    );
    expect(resolveAnthropicEndpoint('https://api.anthropic.com/v1/messages')).toBe(
      'https://api.anthropic.com/v1/messages'
    );
  });

  it('parses clean and markdown-fenced batch JSON responses', () => {
    const raw = '```json\n{"0": "第一段", "1": "第二段"}\n```';
    const parsed = parseBatchJsonResponse(raw, 2);
    expect(parsed.translations).toEqual(['第一段', '第二段']);
    expect(parsed.missingIndices).toEqual([]);
  });

  it('reports missing indices when model skips a key', () => {
    const raw = '{"0": "第一段"}';
    const parsed = parseBatchJsonResponse(raw, 2);
    expect(parsed.translations).toEqual(['第一段', undefined]);
    expect(parsed.missingIndices).toEqual([1]);
  });
});

describe('auto-translate default and exclusion rules', () => {
  it('defaults to manual mode with domain whitelist, and supports global auto-translate with exclusions', () => {
    expect(DEFAULT_SETTINGS.autoTranslateAll).toBe(false);
    expect(shouldAutoTranslateDomain('x.com', DEFAULT_SETTINGS)).toBe(false);
    expect(
      shouldAutoTranslateDomain('x.com', {
        ...DEFAULT_SETTINGS,
        autoTranslateDomains: ['x.com'],
      })
    ).toBe(true);
    expect(
      shouldAutoTranslateDomain('x.com', {
        ...DEFAULT_SETTINGS,
        autoTranslateAll: true,
        excludedDomains: ['x.com'],
      })
    ).toBe(false);
    expect(
      shouldAutoTranslateDomain('news.ycombinator.com', {
        autoTranslateAll: false,
        autoTranslateDomains: ['ycombinator.com'],
        excludedDomains: [],
      })
    ).toBe(true);
  });

  it('requires API key for remote endpoints, but not local loopback endpoints', () => {
    expect(isApiConfigured({ ...DEFAULT_SETTINGS, apiKey: '' })).toBe(false);
    expect(isApiConfigured({ ...DEFAULT_SETTINGS, apiKey: 'sk-123' })).toBe(true);
    expect(
      isApiConfigured({
        ...DEFAULT_SETTINGS,
        baseUrl: 'http://localhost:11434/v1',
        model: 'qwen2.5:7b',
        apiKey: '',
      })
    ).toBe(true);
    expect(
      isApiConfigured({
        ...DEFAULT_SETTINGS,
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen2.5:7b',
        apiKey: '',
      })
    ).toBe(true);
  });
});

describe('site rules and DOM walker (X / Twitter + Generic)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('extracts only tweetText on X/Twitter with insertMode=after and skips Chinese tweets', () => {
    document.body.innerHTML = `
      <nav><a href="/home">Home Timeline Navigation</a></nav>
      <main>
        <article data-testid="tweet">
          <div data-testid="User-Name"><span>Alice</span><span>@alice</span></div>
          <div data-testid="tweetText">
            <span>Shipping a lightweight translator today </span>
            <img alt="🚀" src="emoji.png" />
            <span> with DeepSeek API!</span>
          </div>
          <div role="button">Like 42</div>
        </article>
        <article data-testid="tweet">
          <div data-testid="tweetText">这条推文本来就是中文，不需要翻译。</div>
        </article>
      </main>
    `;

    const rule = matchSiteRule('x.com');
    expect(rule?.name).toBe('X / Twitter');

    const candidates = collectTranslationCandidates(document, 'zh-CN', rule);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].insertMode).toBe('after');
    expect(candidates[0].text).toContain('Shipping a lightweight translator today');
    expect(candidates[0].text).toContain('🚀');

    // Inject sibling translation without mutating tweetText inner children
    const tweetText = candidates[0].element;
    const originalChildCount = tweetText.childNodes.length;
    const injected = injectTranslationPlaceholder(
      'gs-1',
      tweetText,
      candidates[0].insertMode,
      'zh-CN',
      () => {}
    );
    setTranslationDone(injected.targetEl, '今天用 DeepSeek API 发布了一个轻量翻译插件 🚀！');

    expect(tweetText.childNodes.length).toBe(originalChildCount);
    expect(tweetText.nextElementSibling?.tagName).toBe('GOOOSLATE-TRANSLATION');
    expect(tweetText.nextElementSibling?.textContent).toBe(
      '今天用 DeepSeek API 发布了一个轻量翻译插件 🚀！'
    );

    removeAllInjectedTranslations();
    expect(document.querySelector('goooslate-translation')).toBeNull();
  });

  it('extracts article paragraphs and skips nav/code blocks in generic mode', () => {
    document.body.innerHTML = `
      <header><nav>Documentation Blog Pricing Contact</nav></header>
      <article>
        <h1>Understanding Bilingual DOM Injection</h1>
        <p>Appending a dedicated custom tag preserves React reconciliation stability across modern web apps.</p>
        <pre><code>const x = "do not translate code block";</code></pre>
        <p>Combining IntersectionObserver and local caching keeps token usage minimal even on infinite feeds.</p>
      </article>
    `;

    const rule = matchSiteRule('example-blog.dev');
    expect(rule).toBeNull();

    const candidates = collectTranslationCandidates(document, 'zh-CN', null);
    expect(candidates.map((c) => c.element.tagName)).toEqual(['H1', 'P', 'P']);
    expect(candidates[0].insertMode).toBe('append');
    expect(candidates[0].inline).toBe(false);
    expect(candidates.some((c) => c.text.includes('do not translate code block'))).toBe(false);
  });

  it('uses inline mode for short table cells and unclamps line-clamp containers', () => {
    document.body.innerHTML = `
      <article>
        <table>
          <tr><th>Feature</th><td>Fast Cache</td></tr>
        </table>
        <p id="clamped" style="-webkit-line-clamp: 2; overflow: hidden;">
          This summary paragraph is clamped to two lines by the original website stylesheet.
        </p>
      </article>
    `;

    const candidates = collectTranslationCandidates(document, 'zh-CN', null);
    const thCandidate = candidates.find((c) => c.element.tagName === 'TH');
    const tdCandidate = candidates.find((c) => c.element.tagName === 'TD');
    const clampedCandidate = candidates.find((c) => c.element.id === 'clamped');

    expect(thCandidate?.inline).toBe(true);
    expect(tdCandidate?.inline).toBe(true);
    expect(clampedCandidate?.inline).toBe(false);

    const injectedInline = injectTranslationPlaceholder(
      'gs-td',
      tdCandidate!.element,
      tdCandidate!.insertMode,
      'zh-CN',
      () => {},
      tdCandidate!.inline
    );
    expect(injectedInline.targetEl.getAttribute('data-inline')).toBe('true');

    injectTranslationPlaceholder(
      'gs-clamp',
      clampedCandidate!.element,
      clampedCandidate!.insertMode,
      'zh-CN',
      () => {},
      clampedCandidate!.inline
    );
    expect(clampedCandidate!.element.getAttribute('data-goooslate-unclamp')).toBe('true');

    removeAllInjectedTranslations();
    expect(clampedCandidate!.element.hasAttribute('data-goooslate-unclamp')).toBe(false);
  });

  it('collects arXiv HTML paper prose without navigation, metadata, equations or references', () => {
    document.body.innerHTML = `
      <nav class="ltx_TOC"><p class="ltx_p">Navigation outside the paper</p></nav>
      <article class="ltx_document">
        <h1 class="ltx_title ltx_title_document">Learning from measurements</h1>
        <div class="ltx_authors"><p class="ltx_p">Author affiliations</p></div>
        <div class="ltx_abstract"><p class="ltx_p">We study noisy data.</p></div>
        <section class="ltx_section">
          <h2 class="ltx_title"><span class="ltx_tag">1 </span>Introduction</h2>
          <div class="ltx_para">
            <p class="ltx_p">The <em>first</em> experiment uses a small sample.</p>
            <p class="ltx_p" translate="no">Do not send this paragraph.</p>
          </div>
          <figure><figcaption class="ltx_caption">A comparison of the results.</figcaption></figure>
          <div class="ltx_equation"><p class="ltx_p">Standalone equation</p></div>
          <div class="ltx_listing"><p class="ltx_p">Source code listing</p></div>
        </section>
        <section class="ltx_bibliography"><h2 class="ltx_title">References</h2>
          <p class="ltx_p">Paper cited in the text</p>
        </section>
        <section class="ltx_appendix"><blockquote class="ltx_quote">
          <p class="ltx_p">Additional experiments are included here.</p>
        </blockquote></section>
      </article>`;

    const candidates = collectTranslationCandidates(document, 'zh-CN', matchSiteRule('arxiv.org'));
    expect(candidates.map(c => c.text)).toEqual([
      'Learning from measurements',
      'We study noisy data.',
      '1 Introduction',
      'The first experiment uses a small sample.',
      'A comparison of the results.',
      'Additional experiments are included here.',
    ]);
  });

  it('keeps supporting arXiv abstract and listing pages', () => {
    document.body.innerHTML = `
      <h1 class="title"><span class="descriptor">Title:</span>Estimating distances</h1>
      <blockquote class="abstract"><span class="descriptor">Abstract:</span>We compare two methods.</blockquote>
      <div class="list-title">Another paper title</div>
      <div class="list-comments">Accepted at the annual meeting</div>`;
    const candidates = collectTranslationCandidates(document, 'zh-CN', matchSiteRule('arxiv.org'));
    expect(candidates.map(c => c.text)).toEqual([
      'Estimating distances', 'We compare two methods.', 'Another paper title', 'Accepted at the annual meeting',
    ]);
  });

  it('matches built-in rules for popular sites', () => {
    expect(matchSiteRule('www.youtube.com')?.name).toBe('YouTube');
    expect(matchSiteRule('stackoverflow.com')?.name).toBe('Stack Overflow');
    expect(matchSiteRule('en.wikipedia.org')?.name).toBe('Wikipedia');
    expect(matchSiteRule('arxiv.org')?.name).toBe('arXiv');
    expect(matchSiteRule('www.google.com')?.name).toBe('Google Search');
    expect(matchSiteRule('mail.google.com')?.name).toBe('Gmail');
    expect(matchSiteRule('discord.com')?.name).toBe('Discord');
    expect(matchSiteRule('web.telegram.org')?.name).toBe('Telegram Web');
    expect(matchSiteRule('bsky.app')?.name).toBe('Bluesky');
  });
});

describe('translator batching, cache, and Anthropic/OpenAI mocks', () => {
  beforeEach(async () => {
    await translationCache.clear();
    vi.restoreAllMocks();
  });

  it('batches uncached OpenAI requests and serves repeated items from cache', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({ '0': '你好世界', '1': '轻量双语插件' }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const settings = {
      ...DEFAULT_SETTINGS,
      apiFormat: 'openai' as const,
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-test',
      model: 'deepseek-chat',
    };

    const first = await translateItems(
      [
        { id: '1', text: 'Hello world' },
        { id: '2', text: 'Lightweight bilingual extension' },
      ],
      settings
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first).toEqual([
      { id: '1', translation: '你好世界' },
      { id: '2', translation: '轻量双语插件' },
    ]);

    // Second call should hit cache with 0 network calls
    const second = await translateItems(
      [{ id: '3', text: 'Hello world' }],
      settings
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second).toEqual([{ id: '3', translation: '你好世界', fromCache: true }]);
  });

  it('supports Anthropic Messages API format', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          content: [{ type: 'text', text: '这是来自 Anthropic 协议的译文。' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const settings = {
      ...DEFAULT_SETTINGS,
      apiFormat: 'anthropic' as const,
      baseUrl: 'https://api.deepseek.com/anthropic',
      apiKey: 'sk-ant-test',
      model: 'deepseek-chat',
    };

    const res = await translateItems(
      [{ id: 'a1', text: 'This translation comes from Anthropic protocol.' }],
      settings
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.deepseek.com/anthropic/v1/messages');
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('sk-ant-test');
    expect(res).toEqual([{ id: 'a1', translation: '这是来自 Anthropic 协议的译文。' }]);
  });
});

describe('in-place text expansion (X / Twitter "Show more")', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('re-translates an already translated tweetText when Show more expands its content in-place', async () => {
    // Mock immediate IntersectionObserver and chrome.runtime.sendMessage
    class MockIntersectionObserver {
      private cb: IntersectionObserverCallback;
      constructor(cb: IntersectionObserverCallback) {
        this.cb = cb;
      }
      observe(el: Element) {
        this.cb([{ isIntersecting: true, target: el } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);

    const sendMessageMock = vi.fn().mockImplementation(async (msg: { items: { id: string; text: string }[] }) => ({
      ok: true,
      results: msg.items.map((item) => ({
        id: item.id,
        translation: `译:${item.text}`,
      })),
    }));
    vi.stubGlobal('chrome', {
      runtime: { sendMessage: sendMessageMock },
    });

    document.body.innerHTML = `
      <article data-testid="tweet">
        <div data-testid="tweetText"><span>Initial truncated tweet preview...</span></div>
      </article>
    `;

    // Simulate x.com hostname via customSiteRulesJson matching current location.hostname
    const translator = new PageTranslator(
      toPublicSettings({
        ...DEFAULT_SETTINGS,
        apiKey: 'sk-test',
        customSiteRulesJson: JSON.stringify([
          {
            name: 'Test X',
            matches: ['*'],
            selectors: ['[data-testid="tweetText"]'],
            atomicBlockSelectors: ['[data-testid="tweetText"]'],
            insertMode: 'after',
            minLength: 2,
          },
        ]),
      })
    );

    translator.start();
    await new Promise((r) => setTimeout(r, 140));

    const translationEl = document.querySelector('goooslate-translation');
    expect(translationEl?.textContent).toBe('译:Initial truncated tweet preview...');

    // Simulate clicking "Show more": React mutates spans inside the SAME tweetText element
    const tweetText = document.querySelector('[data-testid="tweetText"]') as HTMLElement;
    tweetText.innerHTML =
      '<span>Initial truncated tweet preview...</span><span> And here is the full expanded long-form tweet body!</span>';

    await new Promise((r) => setTimeout(r, 420));

    expect(translationEl?.textContent).toBe(
      '译:Initial truncated tweet preview... And here is the full expanded long-form tweet body!'
    );
    expect(sendMessageMock).toHaveBeenCalledTimes(2);

    translator.stop(true);
  });
});
