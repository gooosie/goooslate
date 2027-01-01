import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  callLlmWithRetry,
  getServiceCooldownRemainingMs,
  resetProviderCooldownsForTests,
} from '../src/background/providers';
import { AutoStartController } from '../src/content/autoStart';
import { collectTranslationCandidates, isSourceElementEligible } from '../src/content/domWalker';
import { PageTranslator } from '../src/content/scheduler';
import { DEFAULT_SETTINGS } from '../src/shared/defaults';
import { detectPageLanguageState } from '../src/shared/language';
import {
  applySettingsPatchSerialized,
  getSettings,
  toPublicSettings,
} from '../src/shared/storage';
import type { ExtensionSettings } from '../src/shared/types';

const STORAGE_KEY = 'goooslate_settings';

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

describe('Round 3/4 Suite 1: Origin key isolation on baseUrl switch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('does not leak Origin A apiKey when switching baseUrl to Origin B without an explicit key', async () => {
    let stored: Record<string, unknown> = {
      [STORAGE_KEY]: {
        ...DEFAULT_SETTINGS,
        baseUrl: 'https://service-a.example/v1',
        apiKey: 'sk-key-a',
        apiKeysByOrigin: { 'https://service-a.example': 'sk-key-a' },
      },
    };
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: async () => ({ ...stored }),
          set: async (obj: Record<string, unknown>) => {
            stored = { ...stored, ...obj };
          },
        },
      },
    });

    const switched = await applySettingsPatchSerialized({
      baseUrl: 'https://service-b.example/v1',
    });
    expect(switched.baseUrl).toBe('https://service-b.example/v1');
    expect(switched.apiKey).toBe('');
    expect(switched.apiKeysByOrigin?.['https://service-a.example']).toBe('sk-key-a');
    expect(switched.apiKeysByOrigin?.['https://service-b.example']).toBeUndefined();

    // Switching back to Origin A restores Origin A's saved key cleanly
    const restored = await applySettingsPatchSerialized({
      baseUrl: 'https://service-a.example/v1',
    });
    expect(restored.apiKey).toBe('sk-key-a');
    expect((await getSettings()).apiKey).toBe('sk-key-a');
  });
});

describe('Round 3/4 Suite 2 (T2, T3 & A1): Visibility hiding, ShadowHost & assignedSlot privacy', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-goooslate-mode');
    vi.stubGlobal('IntersectionObserver', ImmediateIO);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('T2: honors site visibility:hidden and inline display:none in target-only mode without root attribute churn', async () => {
    const sendMessageMock = vi.fn().mockImplementation(async (msg: { items: { id: string; text: string }[] }) => ({
      ok: true,
      results: msg.items.map((item) => ({ id: item.id, translation: `译:${item.text}` })),
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage: sendMessageMock } });

    document.body.innerHTML = `
      <div id="a1" class="post">First public English paragraph.</div>
      <div id="a2" class="post">Second public English paragraph.</div>
    `;

    const translator = new PageTranslator(
      toPublicSettings({
        ...DEFAULT_SETTINGS,
        apiKey: 'sk-test',
        customSiteRulesJson: JSON.stringify([
          {
            name: 'After Rule',
            matches: ['*'],
            selectors: ['.post'],
            atomicBlockSelectors: ['.post'],
            insertMode: 'after',
          },
        ]),
      })
    );

    translator.start('target-only');
    await new Promise((r) => setTimeout(r, 140));
    expect(sendMessageMock).toHaveBeenCalledTimes(1);

    const a1 = document.getElementById('a1')!;
    const a2 = document.getElementById('a2')!;

    const origGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
      const style = origGetComputedStyle(el);
      if (el === a1) {
        return new Proxy(style, {
          get(target, prop) {
            if (prop === 'visibility') return 'hidden';
            if (prop === 'display') return 'none';
            return Reflect.get(target, prop);
          },
        });
      }
      return style;
    });

    // Site hides a1 via visibility:hidden and a2 via inline display:none
    a2.style.display = 'none';
    a1.textContent = 'PRIVATE_VISIBILITY_HIDDEN_SENTINEL';
    a2.textContent = 'PRIVATE_INLINE_DISPLAY_NONE_SENTINEL';
    await new Promise((r) => setTimeout(r, 380));

    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('goooslate-translation')).toHaveLength(0);

    translator.stop(true);
  });

  it('T3 & A1: enforces translate=no, contenteditable, and hidden across ShadowHost and assignedSlot boundaries', async () => {
    const sendMessageMock = vi.fn().mockImplementation(async (msg: { items: { id: string; text: string }[] }) => ({
      ok: true,
      results: msg.items.map((item) => ({ id: item.id, translation: `译:${item.text}` })),
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage: sendMessageMock } });

    document.body.innerHTML = `<div id="host"></div>`;
    const host = document.getElementById('host')!;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<p id="sp">Public shadow paragraph content.</p>`;

    const translator = new PageTranslator(
      toPublicSettings({ ...DEFAULT_SETTINGS, apiKey: 'sk-test' })
    );
    translator.start();
    await new Promise((r) => setTimeout(r, 140));
    expect(sendMessageMock).toHaveBeenCalledTimes(1);

    // Host becomes translate="no" -> ShadowRoot paragraph update must revoke and NOT send sentinel
    host.setAttribute('translate', 'no');
    const sp = shadow.getElementById('sp')!;
    sp.firstChild!.nodeValue = 'SECRET_SHADOW_NO_TRANSLATE_SENTINEL';
    await new Promise((r) => setTimeout(r, 380));

    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    expect(shadow.querySelector('goooslate-translation')).toBeNull();

    // Direct checks across ShadowHost
    host.removeAttribute('translate');
    host.setAttribute('contenteditable', 'true');
    expect(isSourceElementEligible(sp, ['[translate="no"]'])).toBe(false);

    host.removeAttribute('contenteditable');
    host.hidden = true;
    expect(isSourceElementEligible(sp, ['[translate="no"]'])).toBe(false);

    // A1: Slotted Light DOM content assigned into a Shadow DOM container with translate="no" or hidden
    const slotHost = document.createElement('div');
    const slotShadow = slotHost.attachShadow({ mode: 'open' });
    slotShadow.innerHTML = `<section id="slot-wrap" translate="no"><slot></slot></section>`;
    const slottedP = document.createElement('p');
    slottedP.textContent = 'SECRET_SLOTTED_CONTENT_SENTINEL';
    slotHost.appendChild(slottedP);
    document.body.appendChild(slotHost);

    // Ensure assignedSlot links slottedP -> <slot> inside slotShadow (native in browsers; verify in happy-dom)
    const slotEl = slotShadow.querySelector('slot')!;
    if (!slottedP.assignedSlot) {
      Object.defineProperty(slottedP, 'assignedSlot', { configurable: true, value: slotEl });
    }
    expect(isSourceElementEligible(slottedP, ['[translate="no"]'])).toBe(false);

    const slotWrap = slotShadow.getElementById('slot-wrap')!;
    slotWrap.removeAttribute('translate');
    expect(isSourceElementEligible(slottedP, ['[translate="no"]'])).toBe(true);

    slotWrap.hidden = true;
    expect(isSourceElementEligible(slottedP, ['[translate="no"]'])).toBe(false);

    translator.stop(true);
  });
});

describe('Round 3/4 Suite 3 (T4): ShadowRoot lifecycle cleanup on unmount', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.stubGlobal('IntersectionObserver', ImmediateIO);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('prunes detached ShadowRoots from observedShadowRoots and keeps connected ones alive', async () => {
    const sendMessageMock = vi.fn().mockImplementation(async (msg: { items: { id: string; text: string }[] }) => ({
      ok: true,
      results: msg.items.map((item) => ({ id: item.id, translation: `译:${item.text}` })),
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage: sendMessageMock } });

    const createHost = (id: string, text: string) => {
      const host = document.createElement('div');
      host.id = id;
      const sr = host.attachShadow({ mode: 'open' });
      sr.innerHTML = `<p>${text}</p>`;
      document.body.appendChild(host);
      return { host, sr };
    };

    const h1 = createHost('h1', 'First shadow item text.');
    const h2 = createHost('h2', 'Second shadow item text.');
    const h3 = createHost('h3', 'Third shadow item text.');

    const translator = new PageTranslator(
      toPublicSettings({ ...DEFAULT_SETTINGS, apiKey: 'sk-test' })
    );
    translator.start();
    await vi.waitFor(() => {
      expect(translator.getObservedShadowRootCount()).toBe(3);
      expect(translator.getState().translatedCount).toBe(3);
    });

    // Unmount h1 and h2
    h1.host.remove();
    h2.host.remove();
    await vi.waitFor(() => {
      expect(translator.getObservedShadowRootCount()).toBe(1);
      expect(translator.getState().translatedCount).toBe(1);
    }, { timeout: 3000 });

    // Remaining connected ShadowRoot h3 still observes dynamic updates
    const p3 = h3.sr.querySelector('p')!;
    p3.firstChild!.nodeValue = 'Updated third shadow item text!';
    await vi.waitFor(() => {
      expect(h3.sr.querySelector('goooslate-translation')?.textContent).toBe(
        '译:Updated third shadow item text!'
      );
    }, { timeout: 3000 });

    h3.host.remove();
    await vi.waitFor(() => expect(translator.getObservedShadowRootCount()).toBe(0), { timeout: 3000 });

    translator.stop(true);
  });
});

describe('Round 3/4 Suite 4 (T5): Truly concurrent in-flight retry respects extended shared cooldown', () => {
  beforeEach(() => {
    resetProviderCooldownsForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetProviderCooldownsForTests();
  });

  it('prevents Task A from retrying after concurrent in-flight Task B extends shared cooldown to 60s', async () => {
    let fetchCalls = 0;
    const resolvers: Array<(res: Response) => void> = [];
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          fetchCalls++;
          resolvers.push(resolve);
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    const settings: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      baseUrl: 'https://cooldown-race.example/v1',
      apiKey: 'sk-test',
      model: 'gpt-4o-mini',
    };

    // Launch BOTH requests concurrently so both enter fetch() before either receives 429
    const taskA = callLlmWithRetry(settings, 'sys', 'text-a', false, 2, 5000);
    const taskB = callLlmWithRetry(settings, 'sys', 'text-b', false, 2, 5000);

    await new Promise((r) => setTimeout(r, 20));
    expect(fetchCalls).toBe(2);

    // Task A receives Retry-After: 1 and enters sleep
    resolvers[0](
      new Response('rate limited short', { status: 429, headers: { 'Retry-After': '1' } })
    );
    await new Promise((r) => setTimeout(r, 60));

    // While Task A is sleeping, Task B receives Retry-After: 60 and extends shared cooldown
    resolvers[1](
      new Response('rate limited long', { status: 429, headers: { 'Retry-After': '60' } })
    );

    const [resA, resB] = await Promise.allSettled([taskA, taskB]);
    expect(resB.status).toBe('rejected');
    expect(resA.status).toBe('rejected');
    // Crucial: neither task fires a 3rd network request!
    expect(fetchCalls).toBe(2);
    expect(getServiceCooldownRemainingMs(settings.baseUrl)).toBeGreaterThan(50_000);
  });
});

describe('Round 3/4 Suite 5 (T6, T7 & A3): Page language consistency & SPA route transitions', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('lang');
    vi.stubGlobal('IntersectionObserver', ImmediateIO);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('T6: detects pure-Kanji lang=ja as foreign while skipping both zh-TW and mistaken lang=en Chinese pages for zh-CN', () => {
    // 1. Traditional Chinese treated as same Chinese language family -> skip (no token burn)
    document.documentElement.setAttribute('lang', 'zh-TW');
    document.body.innerHTML = `
      <article>
        <p>這是一篇完整的繁體中文技術文章，中文母語使用者通常不需要消耗模型額度重複翻譯。</p>
      </article>
    `;
    expect(detectPageLanguageState(document, 'zh-CN', false)).toBe('target');
    expect(collectTranslationCandidates(document, 'zh-CN', null)).toHaveLength(0);

    // 2. Explicit pure-Kanji Japanese page targeting Chinese -> foreign
    document.documentElement.setAttribute('lang', 'ja');
    document.body.innerHTML = `
      <article>
        <p>東京都大学入学試験委員会公式発表報告書提出期限延長通知案内概要。</p>
      </article>
    `;
    expect(detectPageLanguageState(document, 'zh-CN', false)).toBe('foreign');

    // 3. Chinese site mistakenly keeping default <html lang="en"> -> target
    document.documentElement.setAttribute('lang', 'en');
    document.body.innerHTML = `
      <article>
        <p>这是一篇简体中文文章，但网站模板忘记修改根节点的语言属性，仍然保留了默认英文标记。</p>
      </article>
    `;
    expect(detectPageLanguageState(document, 'zh-CN', false)).toBe('target');
  });

  it('stops an automatic page session on exclusion and permits an explicit manual start', () => {
    document.body.innerHTML = '<article><p>This English article has enough text for an automatic translation when opening the page.</p></article>';
    const auto = toPublicSettings({ ...DEFAULT_SETTINGS, apiKey: 'test', autoTranslateAll: true });
    const excluded = { ...auto, excludedDomains: ['*'] };
    const translator = new PageTranslator(auto);
    const controller = new AutoStartController(translator, auto);
    try {
      controller.tryAutoStart(auto);
      expect(translator.getState().active).toBe(true);
      controller.setSettings(excluded);
      controller.tryAutoStart(excluded);
      expect(translator.getState().active).toBe(false);
      translator.start();
      controller.setSettings(excluded);
      expect(translator.getState().active).toBe(true);
    } finally {
      controller.dispose();
      translator.stop(true);
    }
  });

  it('T7: auto-starts when SPA pushState renders a loading indicator first and async English prose arrives later', async () => {
    const sendMessageMock = vi.fn().mockImplementation(async (msg: { items: { id: string; text: string }[] }) => ({
      ok: true,
      results: msg.items.map((item) => ({ id: item.id, translation: `译:${item.text}` })),
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage: sendMessageMock } });

    history.replaceState({}, '', '/zh/home');
    document.body.innerHTML = `
      <main>
        <p>欢迎来到中文首页，这里全部都是简体中文内容，页面启动时应当被自动跳过。</p>
      </main>
    `;

    const settings = toPublicSettings({
      ...DEFAULT_SETTINGS,
      apiKey: 'sk-test',
      autoTranslateAll: true,
    });
    const translator = new PageTranslator(settings);
    const controller = new AutoStartController(translator, settings, {
      debounceMs: 50,
      routeSettleTimeoutMs: 2000,
    });

    controller.tryAutoStart(settings);
    expect(translator.getState().skippedReason).toBe('target-language');

    // pushState + loading spinner while old Chinese stays mounted
    history.pushState({}, '', '/en/article-1');
    const spinner = document.createElement('div');
    spinner.className = 'spinner';
    spinner.textContent = 'Loading...';
    document.body.appendChild(spinner);

    await new Promise((r) => setTimeout(r, 140));
    expect(translator.getState().active).toBe(false);

    // Async English prose replaces main content
    document.body.innerHTML = `
      <main>
        <p>This English article arrived asynchronously after the route transition loading indicator finished.</p>
      </main>
    `;

    await vi.waitFor(() => {
      expect(translator.getState().active).toBe(true);
      expect(translator.getState().skippedReason).toBeUndefined();
      expect(sendMessageMock).toHaveBeenCalledTimes(1);
    }, { timeout: 3000 });

    controller.dispose();
    translator.stop(true);
  });

  it('A3: auto-starts when SPA pushState reuses DOM and only mutates existing Text.nodeValue', async () => {
    const sendMessageMock = vi.fn().mockImplementation(async (msg: { items: { id: string; text: string }[] }) => ({
      ok: true,
      results: msg.items.map((item) => ({ id: item.id, translation: `译:${item.text}` })),
    }));
    vi.stubGlobal('chrome', { runtime: { sendMessage: sendMessageMock } });

    history.replaceState({}, '', '/zh/reused');
    document.body.innerHTML = `
      <main>
        <p id="reused-p">这是一段复用 DOM 节点的简体中文段落，导航后只改写文本节点内容。</p>
      </main>
    `;

    const settings = toPublicSettings({
      ...DEFAULT_SETTINGS,
      apiKey: 'sk-test',
      autoTranslateAll: true,
    });
    const translator = new PageTranslator(settings);
    const controller = new AutoStartController(translator, settings, {
      debounceMs: 50,
      routeSettleTimeoutMs: 2000,
    });

    controller.tryAutoStart(settings);
    expect(translator.getState().skippedReason).toBe('target-language');

    // pushState + mutate ONLY existing Text node (no childList change)
    history.pushState({}, '', '/en/reused');
    const p = document.getElementById('reused-p')!;
    p.firstChild!.nodeValue =
      'This English article was rendered by mutating only the existing text node after pushState.';

    await vi.waitFor(() => {
      expect(translator.getState().active).toBe(true);
      expect(translator.getState().skippedReason).toBeUndefined();
      expect(sendMessageMock).toHaveBeenCalledTimes(1);
      expect(document.querySelector('goooslate-translation')?.textContent).toBe(
        '译:This English article was rendered by mutating only the existing text node after pushState.'
      );
    }, { timeout: 3000 });

    controller.dispose();
    translator.stop(true);
  });
});
