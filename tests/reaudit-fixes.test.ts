import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '@shared/defaults';
import { matchSiteRule } from '@shared/siteRules';
import { applySettingsPatchSerialized, toPublicSettings } from '@shared/storage';
import { translationCache } from '../src/background/cache';
import {
  buildSingleSystemPrompt,
  callLlmWithRetry,
  getServiceCooldownRemainingMs,
  parseRetryAfterMs,
  resetProviderCooldownsForTests,
} from '../src/background/providers';
import { resetTranslatorStateForTests, translateItems } from '../src/background/translator';
import { collectTranslationCandidates } from '../src/content/domWalker';
import { injectTranslationPlaceholder, setTranslationDone } from '../src/content/injector';
import { PageTranslator } from '../src/content/scheduler';

class ImmediateIO {
  cb: IntersectionObserverCallback;
  constructor(cb: IntersectionObserverCallback) {
    this.cb = cb;
  }
  observe(el: Element) {
    this.cb(
      [{ isIntersecting: true, target: el } as unknown as IntersectionObserverEntry],
      this as unknown as IntersectionObserver
    );
  }
  unobserve() {}
  disconnect() {}
}

describe('Re-audit Suite 1: R1 privacy revocation on contenteditable / translate=no', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('revokes translation and does NOT send unsent draft when a translated node becomes contenteditable', async () => {
    vi.stubGlobal('IntersectionObserver', ImmediateIO);
    const sendMessageMock = vi.fn().mockImplementation(async (msg: { items: { id: string; text: string }[] }) => ({
      ok: true,
      results: msg.items.map((item) => ({ id: item.id, translation: `译:${item.text}` })),
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage: sendMessageMock } });

    document.body.innerHTML = `<article><p id="p1">Original public comment text.</p></article>`;
    const translator = new PageTranslator(
      toPublicSettings({ ...DEFAULT_SETTINGS, apiKey: 'sk-test' })
    );
    translator.start();
    await new Promise((r) => setTimeout(r, 150));

    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    expect(document.querySelector('goooslate-translation')).not.toBeNull();

    // Switch same element into inline edit mode and type an unsent draft
    const p1 = document.getElementById('p1')!;
    p1.setAttribute('contenteditable', 'true');
    p1.textContent = 'UNSENT_DRAFT_SENTINEL edited privately';
    await new Promise((r) => setTimeout(r, 380));

    // Must NOT send the draft and MUST revoke the old translation
    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    expect(document.querySelector('goooslate-translation')).toBeNull();

    translator.stop(true);
  });
});

describe('Re-audit Suite 2: R2 full deadline, redirect blocking & R8 Retry-After / shared cooldown', () => {
  beforeEach(async () => {
    await translationCache.clear();
    resetTranslatorStateForTests();
    resetProviderCooldownsForTests();
    vi.restoreAllMocks();
  });

  it('enforces absolute deadline over slow error bodies and blocks redirects', async () => {
    let capturedRedirect: RequestRedirect | undefined;
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      capturedRedirect = init?.redirect;
      return {
        ok: false,
        status: 400,
        headers: new Headers(),
        text: () => new Promise<string>(() => {}), // never resolves
        body: { cancel: vi.fn() },
      } as unknown as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    const settings = { ...DEFAULT_SETTINGS, apiKey: 'sk-test' };
    await expect(
      callLlmWithRetry(settings, 'sys', 'hello', false, 0, 1000)
    ).rejects.toThrow(/超时/);
    expect(capturedRedirect).toBe('error');
  });

  it('does not shorten Retry-After: 60 to 10s and shares service cooldown across tasks', async () => {
    expect(parseRetryAfterMs('60')).toBe(60_000);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response('', { status: 429, headers: { 'Retry-After': '60' } })
    );
    vi.stubGlobal('fetch', fetchMock);

    const settings = {
      ...DEFAULT_SETTINGS,
      baseUrl: 'https://cooldown-test.example/v1',
      apiKey: 'sk-test',
    };

    // First call hits 429 with Retry-After: 60 -> exceeds 28s budget -> fails fast without retrying!
    const r1 = await translateItems([{ id: '1', text: 'First rate limited text.' }], settings);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r1[0].error).toContain('60 秒');
    expect(getServiceCooldownRemainingMs(settings.baseUrl)).toBeGreaterThan(50_000);

    // Second call to same service immediately fails fast due to shared cooldown (0 new network calls!)
    const r2 = await translateItems([{ id: '2', text: 'Second text during cooldown.' }], settings);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r2[0].error).toContain('冷却中');
  });
});

describe('Re-audit Suite 3: R3 append target-only, R12 clipping unclamp & R14 explicit lang', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('preserves translation when inline span inside append target-only source updates', async () => {
    vi.stubGlobal('IntersectionObserver', ImmediateIO);
    const sendMessageMock = vi.fn().mockImplementation(async (msg: { items: { id: string; text: string }[] }) => ({
      ok: true,
      results: msg.items.map((item) => ({ id: item.id, translation: `译:${item.text}` })),
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage: sendMessageMock } });

    document.body.innerHTML = `
      <article>
        <p id="p-append"><span id="inner-span">Initial inline English text.</span></p>
      </article>
    `;

    const translator = new PageTranslator(
      toPublicSettings({ ...DEFAULT_SETTINGS, apiKey: 'sk-test' })
    );
    translator.start('target-only');

    const p = document.getElementById('p-append')!;
    const span = document.getElementById('inner-span')!;
    await vi.waitFor(() => expect(p.getAttribute('data-goooslate-translated')).toBe('done'));
    expect(p.getAttribute('data-goooslate-source')).toBe('append');

    // Simulate stylesheet hiding direct children of append source under target-only
    const origGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
      const style = origGetComputedStyle(el);
      if (
        el === span &&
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

    span.textContent = 'Updated inline English text in target-only!';
    await vi.waitFor(() => {
      expect(p.querySelector('goooslate-translation')?.textContent).toBe(
        '译:Updated inline English text in target-only!'
      );
    }, { timeout: 3000 });
    expect(sendMessageMock).toHaveBeenCalledTimes(2);

    translator.stop(true);
  });

  it('unclamps a fixed-height overflow:hidden container when injected translation actually clips', () => {
    document.body.innerHTML = `
      <div id="clip-card" style="height: 20px; overflow: hidden;">
        <div id="src">English card title</div>
      </div>
    `;
    const card = document.getElementById('clip-card')!;
    const src = document.getElementById('src')!;
    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 20,
      height: 20,
      left: 0,
      right: 200,
      width: 200,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    const injected = injectTranslationPlaceholder('gs-clip', src, 'after', 'zh-CN', () => {});
    vi.spyOn(injected.targetEl, 'getBoundingClientRect').mockReturnValue({
      top: 24,
      bottom: 44,
      height: 20,
      left: 0,
      right: 200,
      width: 200,
      x: 0,
      y: 24,
      toJSON: () => {},
    });
    setTranslationDone(injected.targetEl, '中文卡片标题', src);

    expect(card.getAttribute('data-goooslate-unclamp')).toBe('true');
  });

  it('uses explicit HTML lang metadata for pure-Kanji Japanese while skipping Traditional Chinese for zh-CN', () => {
    document.documentElement.removeAttribute('lang');
    document.body.innerHTML = `
      <article lang="ja"><p>東京都大学入学試験</p></article>
      <article lang="zh-TW"><p>這是一個繁體中文測試範例</p></article>
    `;
    const candidates = collectTranslationCandidates(document, 'zh-CN', null);
    expect(candidates).toHaveLength(1);
    expect(candidates.map((c) => c.text)).toEqual(['東京都大学入学試験']);
  });
});

describe('Re-audit Suite 4: R4 untracked updates, R5 pause/resume text diff, R9 reverse Telegram, R10 ShadowDOM, R13 mid-flight placeholder deletion', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('translates untracked Chinese node reused as English and pure Text node added to empty container (R4)', async () => {
    vi.stubGlobal('IntersectionObserver', ImmediateIO);
    const sendMessageMock = vi.fn().mockImplementation(async (msg: { items: { id: string; text: string }[] }) => ({
      ok: true,
      results: msg.items.map((item) => ({ id: item.id, translation: `译:${item.text}` })),
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage: sendMessageMock } });

    document.body.innerHTML = `
      <article>
        <p id="reused">原本是中文段落，初始免译。</p>
        <p id="empty"></p>
      </article>
    `;

    const translator = new PageTranslator(
      toPublicSettings({ ...DEFAULT_SETTINGS, apiKey: 'sk-test' })
    );
    translator.start();
    await new Promise((r) => setTimeout(r, 120));
    expect(sendMessageMock).toHaveBeenCalledTimes(0);

    // Mutate existing Text node in-place (characterData) and append raw Text node to empty p
    const reused = document.getElementById('reused')!;
    reused.firstChild!.nodeValue = 'Reused virtual node now holds English prose.';
    const empty = document.getElementById('empty')!;
    empty.appendChild(document.createTextNode('Hydrated pure text node inside empty container.'));
    await vi.waitFor(() => {
      expect(reused.querySelector('goooslate-translation')?.textContent).toBe(
        '译:Reused virtual node now holds English prose.'
      );
      expect(empty.querySelector('goooslate-translation')?.textContent).toBe(
        '译:Hydrated pure text node inside empty container.'
      );
    }, { timeout: 3000 });
    translator.stop(true);
  });

  it('re-translates text changed during pause (R5) and recreates placeholder deleted mid-flight (R13)', async () => {
    vi.stubGlobal('IntersectionObserver', ImmediateIO);

    let resolveDeferred!: (val: unknown) => void;
    let callCount = 0;
    const sendMessageMock = vi.fn().mockImplementation((msg: { items: { id: string; text: string }[] }) => {
      callCount++;
      if (callCount === 2) {
        return new Promise((resolve) => {
          resolveDeferred = resolve;
        });
      }
      return Promise.resolve({
        ok: true,
        results: msg.items.map((item) => ({ id: item.id, translation: `译:${item.text}` })),
      });
    });
    vi.stubGlobal('chrome', { runtime: { sendMessage: sendMessageMock } });

    document.body.innerHTML = `<article><p id="p1">Paragraph version A.</p></article>`;
    const translator = new PageTranslator(
      toPublicSettings({ ...DEFAULT_SETTINGS, apiKey: 'sk-test' })
    );
    translator.start();
    await new Promise((r) => setTimeout(r, 140));
    expect(document.querySelector('goooslate-translation')?.textContent).toBe(
      '译:Paragraph version A.'
    );

    // Pause, change source text from A -> B while paused, then resume
    translator.stop(false);
    const p1 = document.getElementById('p1')!;
    p1.firstChild!.nodeValue = 'Paragraph version B updated while paused.';
    translator.start();
    await new Promise((r) => setTimeout(r, 140));

    // Call #2 is now in flight; simulate React deleting the loading placeholder mid-flight!
    expect(callCount).toBe(2);
    p1.querySelector('goooslate-translation')?.remove();
    expect(p1.querySelector('goooslate-translation')).toBeNull();

    // Now resolve the deferred response -> scheduler must recreate placeholder & render B!
    const sentId = sendMessageMock.mock.calls[1][0].items[0].id;
    resolveDeferred({
      ok: true,
      results: [{ id: sentId, translation: '译:Paragraph version B updated while paused.' }],
    });
    await new Promise((r) => setTimeout(r, 40));

    expect(p1.querySelector('goooslate-translation')?.textContent).toBe(
      '译:Paragraph version B updated while paused.'
    );
    expect(callCount).toBe(2); // No extra API call needed!

    translator.stop(true);
  });

  it('deduplicates reverse-nested Telegram atomic selectors (R9) and observes open ShadowRoot updates (R10)', async () => {
    // R9: reverse nesting .message > .text-content > .translatable-message
    document.body.innerHTML = `
      <div class="message">
        <div class="text-content">
          <div class="translatable-message">Reverse nested Telegram text content.</div>
        </div>
      </div>
    `;
    const tgRule = matchSiteRule('web.telegram.org');
    expect(collectTranslationCandidates(document, 'zh-CN', tgRule)).toHaveLength(1);

    // R10: Shadow DOM dynamic update observation
    vi.stubGlobal('IntersectionObserver', ImmediateIO);
    const sendMessageMock = vi.fn().mockImplementation(async (msg: { items: { id: string; text: string }[] }) => ({
      ok: true,
      results: msg.items.map((item) => ({ id: item.id, translation: `译:${item.text}` })),
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage: sendMessageMock } });

    document.body.innerHTML = `<div id="host"></div>`;
    const host = document.getElementById('host')!;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<p id="sp">Initial shadow DOM paragraph text.</p>`;

    const translator = new PageTranslator(
      toPublicSettings({ ...DEFAULT_SETTINGS, apiKey: 'sk-test' })
    );
    translator.start();
    await vi.waitFor(() => {
      expect(shadow.querySelector('goooslate-translation')?.textContent).toBe(
        '译:Initial shadow DOM paragraph text.'
      );
    });

    // Update text inside ShadowRoot without touching Light DOM
    const sp = shadow.getElementById('sp')!;
    sp.firstChild!.nodeValue = 'Updated shadow DOM paragraph text!';
    await vi.waitFor(() => {
      expect(shadow.querySelector('goooslate-translation')?.textContent).toBe(
        '译:Updated shadow DOM paragraph text!'
      );
    }, { timeout: 3000 });
    expect(sendMessageMock).toHaveBeenCalledTimes(2);

    translator.stop(true);
    expect(shadow.querySelector('goooslate-translation')).toBeNull();
  });
});

describe('Re-audit Suite 5: R6 serialized settings PATCH & R15 prompt/cache consistency', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('preserves both parallel field-level patches via serialized writer (R6)', async () => {
    let stored: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: async () => ({ ...stored }),
          set: async (obj: Record<string, unknown>) => {
            await new Promise((r) => setTimeout(r, 15));
            stored = { ...stored, ...obj };
          },
        },
      },
    });

    await Promise.all([
      applySettingsPatchSerialized({ targetLang: 'ja' }),
      applySettingsPatchSerialized({ autoTranslateDomains: ['x.com'] }),
    ]);

    const finalSettings = stored['goooslate_settings'] as {
      targetLang: string;
      autoTranslateDomains: string[];
    };
    expect(finalSettings.targetLang).toBe('ja');
    expect(finalSettings.autoTranslateDomains).toEqual(['x.com']);
  });

  it('omits pageTitle from system prompt so cache key matches prompt input 100% (R15)', () => {
    const prompt = buildSingleSystemPrompt('zh-CN');
    expect(prompt).not.toContain('Page context title');
  });
});
