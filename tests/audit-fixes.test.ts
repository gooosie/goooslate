import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@shared/defaults';
import { detectPageLanguageState } from '@shared/language';
import {
  inspectDomainAutoTranslate,
  matchSiteRule,
  validateCustomSiteRules,
} from '@shared/siteRules';
import { toPublicSettings } from '@shared/storage';
import { TranslationCache, translationCache } from '../src/background/cache';
import {
  assertSafeEndpointUrl,
  parseRetryAfterMs,
  sanitizeErrorMessage,
} from '../src/background/providers';
import {
  resetTranslatorStateForTests,
  splitOversizedText,
  translateItems,
} from '../src/background/translator';
import { collectTranslationCandidates } from '../src/content/domWalker';
import { setTranslationError } from '../src/content/injector';
import { PageTranslator } from '../src/content/scheduler';

describe('1. Security, privacy & schema validation', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('redacts API keys, Bearer tokens, and URL credentials from errors and omits title attribute', () => {
    const leaked =
      'Auth failed for key KEY_AUDIT_SENTINEL with Bearer abc.def.ghi at https://user:secret@proxy.example/v1?api_key=123';
    const sanitized = sanitizeErrorMessage(leaked, 'KEY_AUDIT_SENTINEL');
    expect(sanitized).not.toContain('KEY_AUDIT_SENTINEL');
    expect(sanitized).not.toContain('abc.def.ghi');
    expect(sanitized).not.toContain('user:secret');
    expect(sanitized).not.toContain('api_key=123');

    const el = document.createElement('goooslate-translation');
    setTranslationError(el, sanitized);
    const errSpan = el.querySelector('.goooslate-error-text') as HTMLElement;
    expect(errSpan.title).toBe('');
    expect(errSpan.textContent).not.toContain('KEY_AUDIT_SENTINEL');
  });

  it('blocks remote HTTP endpoints while allowing HTTPS and loopback HTTP', () => {
    expect(() => assertSafeEndpointUrl('http://remote.example/v1')).toThrow(/HTTPS/);
    expect(() => assertSafeEndpointUrl('https://api.deepseek.com')).not.toThrow();
    expect(() => assertSafeEndpointUrl('http://localhost:11434/v1')).not.toThrow();
    expect(() => assertSafeEndpointUrl('http://127.0.0.1:8080/v1')).not.toThrow();
  });

  it('rejects malformed custom site rules without crashing matchSiteRule', () => {
    const bad = JSON.stringify([{ matches: [42], selectors: ['p'] }]);
    const res = validateCustomSiteRules(bad);
    expect(res.errors.length).toBeGreaterThan(0);
    expect(res.rules).toEqual([]);
    expect(() => matchSiteRule('example.com', bad)).not.toThrow();
  });

  it('excludes translate=no, gmail signatures, hidden ancestors, editable ancestors, and deduplicates nested Telegram atomics', () => {
    document.body.innerHTML = `
      <div hidden><div data-testid="tweetText">Secret hidden tweet should not be sent.</div></div>
      <div contenteditable="true"><div data-testid="tweetText">Unsent draft tweet text.</div></div>
      <div class="a3s">
        <p>Hello team, please review this report.<span translate="no"> INTERNAL_CODE_42</span><span class="gmail_signature"> -- Sent from my phone</span></p>
      </div>
    `;

    const xRule = matchSiteRule('x.com');
    expect(collectTranslationCandidates(document, 'zh-CN', xRule)).toHaveLength(0);

    const gmailRule = matchSiteRule('mail.google.com');
    const gmailCandidates = collectTranslationCandidates(document, 'zh-CN', gmailRule);
    expect(gmailCandidates).toHaveLength(1);
    expect(gmailCandidates[0].text).toContain('Hello team, please review this report.');
    expect(gmailCandidates[0].text).not.toContain('INTERNAL_CODE_42');
    expect(gmailCandidates[0].text).not.toContain('Sent from my phone');

    // Telegram nested atomic selector deduplication
    document.body.innerHTML = `
      <div class="message">
        <div class="translatable-message">
          <div class="text-content">Nested Telegram message should only be translated once.</div>
        </div>
      </div>
    `;
    const tgRule = matchSiteRule('web.telegram.org');
    expect(collectTranslationCandidates(document, 'zh-CN', tgRule)).toHaveLength(1);
  });

  it('reports parent-domain inheritance cleanly for Popup domain controls', () => {
    const match = inspectDomainAutoTranslate('sub.example.com', {
      autoTranslateAll: false,
      autoTranslateDomains: ['example.com'],
      excludedDomains: [],
    });
    expect(match.auto).toBe(true);
    expect(match.inheritedParent).toBe(true);
    expect(match.matchedBy).toBe('example.com');
  });
});

describe('2. Global concurrency, in-flight dedup, 429 budget, truncation & cache isolation', () => {
  beforeEach(async () => {
    await translationCache.clear();
    resetTranslatorStateForTests();
    vi.restoreAllMocks();
  });

  it('enforces global concurrency and deduplicates identical in-flight requests across concurrent messages', async () => {
    let currentInFlight = 0;
    let maxInFlight = 0;
    let totalCalls = 0;

    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBeDefined();
      totalCalls++;
      currentInFlight++;
      maxInFlight = Math.max(maxInFlight, currentInFlight);
      await new Promise((r) => setTimeout(r, 40));
      currentInFlight--;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '共享译文' }, finish_reason: 'stop' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const settings = {
      ...DEFAULT_SETTINGS,
      concurrency: 1,
      apiKey: 'sk-test',
    };

    const calls = Array.from({ length: 5 }, (_, i) =>
      translateItems([{ id: `req-${i}`, text: 'Identical concurrent paragraph.' }], settings)
    );
    const allResults = await Promise.all(calls);

    expect(maxInFlight).toBe(1);
    expect(totalCalls).toBe(1);
    for (const res of allResults) {
      expect(res[0].translation).toBe('共享译文');
    }
  });

  it('does NOT amplify persistent 429 batch failures into per-item retries and honors Retry-After', async () => {
    expect(parseRetryAfterMs('1')).toBe(1000);

    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
        status: 429,
        headers: { 'Retry-After': '0' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const settings = {
      ...DEFAULT_SETTINGS,
      apiKey: 'sk-test',
      batchMaxItems: 10,
      batchMaxChars: 2000,
    };

    const items = Array.from({ length: 10 }, (_, i) => ({
      id: `item-${i}`,
      text: `Paragraph number ${i} for rate limit test.`,
    }));

    const results = await translateItems(items, settings);
    // 1 initial attempt + 2 retries = 3 calls total (NOT 33!)
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(results.every((r) => r.error?.includes('429'))).toBe(true);
  });

  it('does not cache truncated responses and splits oversized single paragraphs', async () => {
    const longText = Array.from({ length: 30 }, (_, i) => `Sentence ${i} with enough words to exceed budget.`).join(' ');
    const parts = splitOversizedText(longText, 400);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.every((p) => p.length <= 400)).toBe(true);

    let callNum = 0;
    const fetchMock = vi.fn().mockImplementation(async () => {
      callNum++;
      return new Response(
        JSON.stringify({
          content: [{ type: 'text', text: callNum === 1 ? '截断了一半的译' : '完整译文' }],
          stop_reason: callNum === 1 ? 'max_tokens' : 'end_turn',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const settings = {
      ...DEFAULT_SETTINGS,
      apiFormat: 'anthropic' as const,
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'sk-ant',
      model: 'claude-3-5-haiku-latest',
    };

    const first = await translateItems([{ id: 't1', text: 'Short test sentence.' }], settings);
    // Truncated output MUST return an explicit error (never marked complete or cached)
    expect(first[0].translation).toBeUndefined();
    expect(first[0].error).toContain('截断');

    // Because first response was truncated and not cached, second call hits API again and succeeds
    const second = await translateItems([{ id: 't2', text: 'Short test sentence.' }], settings);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(second[0].translation).toBe('完整译文');
    expect(second[0].fromCache).toBeUndefined();
  });

  it('separates cache entries across different Base URLs with the same model name', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: url.includes('provider-a') ? '来自A' : '来自B' },
              finish_reason: 'stop',
            },
          ],
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const base = { ...DEFAULT_SETTINGS, apiKey: 'sk-1', model: 'shared-model' };
    const rA = await translateItems(
      [{ id: '1', text: 'Hello provider test.' }],
      { ...base, baseUrl: 'https://provider-a.example/v1' }
    );
    const rB = await translateItems(
      [{ id: '2', text: 'Hello provider test.' }],
      { ...base, baseUrl: 'https://provider-b.example/v1' }
    );
    expect(rA[0].translation).toBe('来自A');
    expect(rB[0].translation).toBe('来自B');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('3. Pause/resume, config version invalidation, target-only & virtual DOM repair', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('restores unobserved paragraphs after pause/resume and invalidates stale paused translations on config change', async () => {
    const observedByInstance: Set<Element>[] = [];
    const callbacks: IntersectionObserverCallback[] = [];

    class ControllableIO {
      observed = new Set<Element>();
      cb: IntersectionObserverCallback;
      constructor(cb: IntersectionObserverCallback) {
        this.cb = cb;
        callbacks.push(cb);
        observedByInstance.push(this.observed);
      }
      observe(el: Element) {
        this.observed.add(el);
      }
      unobserve(el: Element) {
        this.observed.delete(el);
      }
      disconnect() {
        this.observed.clear();
      }
    }
    vi.stubGlobal('IntersectionObserver', ControllableIO);

    const sendMessageMock = vi.fn().mockImplementation(async (msg: { items: { id: string; text: string }[] }) => ({
      ok: true,
      results: msg.items.map((item) => ({ id: item.id, translation: `译:${item.text}` })),
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage: sendMessageMock } });

    document.body.innerHTML = `
      <article>
        <p id="p1">First paragraph visible immediately on screen.</p>
        <p id="p2">Second paragraph initially below the fold.</p>
      </article>
    `;

    const initialSettings = { ...DEFAULT_SETTINGS, apiKey: 'sk-test' };
    const translator = new PageTranslator(toPublicSettings(initialSettings));
    translator.start('target-only');

    // Pause before p2 ever intersects
    translator.stop(false);
    // Resume
    translator.start('target-only');

    const p2 = document.getElementById('p2')!;
    const latestObserved = observedByInstance[observedByInstance.length - 1];
    expect(latestObserved.has(p2)).toBe(true);

    // Trigger intersection for p2
    const latestCb = callbacks[callbacks.length - 1];
    latestCb(
      [{ isIntersecting: true, target: p2 } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver
    );
    await new Promise((r) => setTimeout(r, 140));

    expect(p2.querySelector('goooslate-translation')?.textContent).toBe(
      '译:Second paragraph initially below the fold.'
    );

    // Pause, change targetLang to Japanese, resume -> old zh-CN translation must be invalidated
    translator.stop(false);
    translator.updateSettings(
      toPublicSettings({ ...initialSettings, targetLang: 'ja' })
    );
    translator.start('target-only');
    expect(p2.querySelector('goooslate-translation')).toBeNull();
    expect(translator.getState().displayMode).toBe('target-only');

    translator.stop(true);
  });

  it('keeps translation alive on in-place update in target-only mode and repairs removed translation nodes', async () => {
    class ImmediateIO {
      cb: IntersectionObserverCallback;
      constructor(cb: IntersectionObserverCallback) {
        this.cb = cb;
      }
      observe(el: Element) {
        this.cb(
          [{ isIntersecting: true, target: el } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver
        );
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', ImmediateIO);

    const sendMessageMock = vi.fn().mockImplementation(async (msg: { items: { id: string; text: string }[] }) => ({
      ok: true,
      results: msg.items.map((item) => ({ id: item.id, translation: `译:${item.text}` })),
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage: sendMessageMock } });

    document.body.innerHTML = `
      <article data-testid="tweet">
        <div data-testid="tweetText"><span>Short English tweet.</span></div>
      </article>
    `;

    const translator = new PageTranslator(
      toPublicSettings({
        ...DEFAULT_SETTINGS,
        apiKey: 'sk-test',
        customSiteRulesJson: JSON.stringify([
          {
            name: 'X Mock',
            matches: ['*'],
            selectors: ['[data-testid="tweetText"]'],
            atomicBlockSelectors: ['[data-testid="tweetText"]'],
            insertMode: 'after',
          },
        ]),
      })
    );

    translator.start('target-only');
    await new Promise((r) => setTimeout(r, 140));

    const tweetText = document.querySelector('[data-testid="tweetText"]') as HTMLElement;
    expect(tweetText.getAttribute('data-goooslate-translated')).toBe('done');

    // Simulate content.css hiding source via computed display:none ONLY while html[data-goooslate-mode="target-only"]
    const origGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
      const style = origGetComputedStyle(el);
      if (
        el === tweetText &&
        document.documentElement.getAttribute('data-goooslate-mode') === 'target-only'
      ) {
        return new Proxy(style, {
          get(target, prop) {
            if (prop === 'display') return 'none';
            return Reflect.get(target, prop);
          },
        });
      }
      return style;
    });
    tweetText.innerHTML = '<span>Short English tweet. Now expanded in target-only mode!</span>';
    await new Promise((r) => setTimeout(r, 380));

    const translationEl = document.querySelector('goooslate-translation');
    expect(translationEl?.textContent).toBe(
      '译:Short English tweet. Now expanded in target-only mode!'
    );

    // Simulate React deleting the sibling translation node -> scheduler must repair it from cached text
    translationEl?.remove();
    await new Promise((r) => setTimeout(r, 340));

    const repaired = document.querySelector('goooslate-translation');
    expect(repaired?.textContent).toBe(
      '译:Short English tweet. Now expanded in target-only mode!'
    );

    translator.stop(true);
  });
});

describe('4. IndexedDB abort convergence, Worker rebuild pruning & SPA shell language check', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('settles set() cleanly when an IndexedDB transaction aborts and prunes on fresh worker open', async () => {
    const storeMap = new Map<string, { key: string; value: string; ts: number }>();
    let abortNextWrite = true;

    const fakeIndexedDB = {
      open: () => {
        const req: Record<string, unknown> = {};
        const db = {
          objectStoreNames: { contains: () => true },
          transaction: () => {
            const tx: Record<string, unknown> = {};
            const store = {
              put: (rec: { key: string; value: string; ts: number }) => {
                queueMicrotask(() => {
                  if (abortNextWrite) {
                    abortNextWrite = false;
                    (tx.onabort as (() => void) | undefined)?.();
                  } else {
                    storeMap.set(rec.key, rec);
                    (tx.oncomplete as (() => void) | undefined)?.();
                  }
                });
              },
              count: () => {
                const cReq: Record<string, unknown> = { result: storeMap.size };
                queueMicrotask(() => {
                  (cReq.onsuccess as (() => void) | undefined)?.();
                  if (storeMap.size <= 3) {
                    (tx.oncomplete as (() => void) | undefined)?.();
                  }
                });
                return cReq;
              },
              index: () => ({
                openCursor: () => {
                  const entries = Array.from(storeMap.entries()).sort((a, b) => a[1].ts - b[1].ts);
                  let i = 0;
                  const curReq: Record<string, unknown> = {};
                  const emit = () => {
                    if (i >= entries.length) {
                      curReq.result = null;
                      (curReq.onsuccess as (() => void) | undefined)?.();
                      (tx.oncomplete as (() => void) | undefined)?.();
                      return;
                    }
                    const [key] = entries[i++];
                    curReq.result = {
                      delete: () => storeMap.delete(key),
                      continue: () => queueMicrotask(emit),
                    };
                    (curReq.onsuccess as (() => void) | undefined)?.();
                  };
                  queueMicrotask(emit);
                  return curReq;
                },
              }),
            };
            return Object.assign(tx, { objectStore: () => store });
          },
        };
        queueMicrotask(() => {
          req.result = db;
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
    };

    vi.stubGlobal('indexedDB', fakeIndexedDB);

    // Pre-populate 5 records (> maxDbEntries=3) before a simulated Worker restart
    for (let i = 0; i < 5; i++) {
      storeMap.set(`k${i}`, { key: `k${i}`, value: `v${i}`, ts: i + 1 });
    }

    const freshCache = new TranslationCache(3);
    // First write aborts -> must resolve instead of hanging!
    await freshCache.set('k-abort', 'val');
    await new Promise((r) => setTimeout(r, 30));
    // Initial open check should have pruned excess entries down to 3
    expect(storeMap.size).toBe(3);
  });

  it('returns insufficient instead of target for a sparse SPA shell with lang=zh-CN', () => {
    document.documentElement.setAttribute('lang', 'zh-CN');
    document.title = 'App';
    document.body.innerHTML = '<div id="root"></div>';

    expect(detectPageLanguageState(document, 'zh-CN', false)).toBe('insufficient');

    // Once real English article hydrates, it switches cleanly to 'foreign'
    document.body.innerHTML = `
      <main>
        <h1>Designing Resilient Chrome Extensions</h1>
        <p>Service workers can terminate at any time, so caches and queues must be bounded and persistent.</p>
      </main>
    `;
    expect(detectPageLanguageState(document, 'zh-CN', false)).toBe('foreign');
  });
});
