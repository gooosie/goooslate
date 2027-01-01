import { test, expect, chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const extensionPath = process.env.EXTENSION_UNPACKED_PATH || path.join(root, 'dist');
let server;
let origin;
let requests;
let canceledSubtitleRequests = 0;
const demoSource = 'The first light of dawn reaches the highest peaks.';
const demoTranslation = '清晨的第一缕阳光洒在最高的山峰上。';

test.beforeAll(async () => {
  requests = [];
  server = createServer(async (req, res) => {
    if (req.method === 'POST') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      requests.push(body);
      const input = body.messages.at(-1).content;
      if (input.includes('HOLD_SLOW_CAPTION')) {
        // Fill both provider slots until the extension aborts the old window.
        const timer = setTimeout(() => res.end('{}'), 20000);
        res.once('close', () => {
          clearTimeout(timer);
          if (!res.writableEnded) canceledSubtitleRequests++;
        });
        return;
      }
      let content;
      try {
        const paragraphs = JSON.parse(input);
        content = JSON.stringify(Object.fromEntries(Object.keys(paragraphs).map(key => [key, '模拟译文，用于验证浏览器显示与隐私保护。'])));
      } catch {
        content = input === demoSource ? demoTranslation : '模拟译文，用于验证浏览器显示与隐私保护。';
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // Extension styles must work even when the site disallows inline styles.
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'none'; style-src 'none'");
    res.end(`<!doctype html><html lang="en"><head><title>Translation test</title></head><body><article>
      <h1>A calm bilingual reading experience</h1>
      <p id="regular">This public paragraph verifies bilingual translation, pause and resume, and original text visibility.</p>
      <p contenteditable="true">PRIVATE_DRAFT_DO_NOT_SEND</p>
      <p hidden>HIDDEN_TEXT_DO_NOT_SEND</p>
      <p translate="no">EXCLUDED_TEXT_DO_NOT_SEND</p>
      <div id="host"></div>
    </article></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

async function withExtension(run) {
  const profile = await mkdtemp(path.join(tmpdir(), 'goooslate-browser-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    });
    const errors = [];
    context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
    const manager = await context.newPage();
    await manager.goto('chrome://extensions');
    await manager.locator('extensions-manager').waitFor({ state: 'attached' });
    // Query the browser's extension manager; this does not require exposing a
    // development-only API or adding permissions to the production extension.
    const extensions = await manager.evaluate(`new Promise(resolve => chrome.developerPrivate.getExtensionsInfo({includeDisabled: true, includeTerminated: true}, resolve))`);
    const extension = extensions.find(item => item.name.startsWith('GoooSlate'));
    expect(extension?.state).toBe('ENABLED');
    expect(extension.manifestErrors).toEqual([]);
    expect(extension.runtimeErrors).toEqual([]);
    await manager.close();
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extension.id}/options.html`);
    await options.locator('#theme-group .theme-card.active').first().waitFor();
    await run({ context, options, extensionId: extension.id });
    expect(errors).toEqual([]);
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
}

async function configure(options) {
  await options.locator('#base-url').fill(origin);
  await options.locator('#model').fill('local-test-model');
  await options.locator('#save-btn').click();
  await expect(options.locator('#save-toast')).toContainText('设置已保存');
  const saved = await options.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_PUBLIC_SETTINGS' }));
  expect(saved?.settings?.apiConfigured).toBe(true);
}

test('the popup and toolbar follow actual shortcut changes and link back to the shortcut editor', async () => {
  await withExtension(async ({ context, options, extensionId }) => {
    await configure(options);
    const page = await context.newPage();
    await page.goto(origin);
    const popupUrl = `chrome-extension://${extensionId}/popup.html`;
    const editorUrl = 'chrome://extensions/shortcuts';
    const binding = () => options.evaluate(async () =>
      (await chrome.commands.getAll()).find(command => command.name === 'toggle-translate')?.shortcut);
    const title = () => options.evaluate(() => chrome.action.getTitle({}));
    const editorInput = editor => editor.locator('cr-shortcut-input').filter({
      has: editor.getByRole('textbox', { name: /开启或关闭当前网页双语翻译/ }),
    });
    const openPopup = async key => {
      const popup = await context.newPage();
      await page.bringToFront();
      await expect.poll(title).toBe('GoooSlate 双语翻译' + (key ? ` (${key})` : ''));
      await popup.goto(popupUrl);
      await expect(popup.locator('#toggle-btn-sub')).toHaveText(key ? `点击或按 ${key} 开启` : '点击开启');
      await expect(popup.locator('#toggle-shortcut')).toHaveText(key);
      await expect(popup.locator('#toggle-shortcut')).toBeVisible({ visible: Boolean(key) });
      await expect(popup.getByRole('button', { name: '设置快捷键' })).toBeVisible({ visible: !key });
      return popup;
    };

    await expect.poll(binding).toBe('Alt+T');
    await (await openPopup('Alt+T')).close();
    const editor = await context.newPage();
    await editor.goto(editorUrl);
    await editorInput(editor).locator('#clear').click();
    await expect.poll(binding).toBe('');
    await editor.close();

    // A disabled translation switch on an internal page must not disable setup.
    const internal = await context.newPage();
    await internal.goto(popupUrl);
    await expect(internal.locator('#toggle-btn')).toBeDisabled();
    await expect(internal.locator('#set-shortcut')).toBeVisible();
    await expect(internal.locator('#set-shortcut')).toBeEnabled();
    await internal.close();

    const unbound = await openPopup('');
    const start = requests.length;
    const destination = context.waitForEvent('page');
    await unbound.getByRole('button', { name: '设置快捷键' }).click();
    const shortcuts = await destination;
    await expect(shortcuts).toHaveURL(editorUrl);
    await expect(page.locator('#regular goooslate-translation')).toHaveCount(0);
    expect(requests).toHaveLength(start);
    await editorInput(shortcuts).locator('#edit').click();
    await shortcuts.keyboard.press('Alt+Shift+u');
    await expect.poll(binding).toBe('Alt+Shift+U');

    const rebound = await openPopup('Alt+Shift+U');
    await expect(rebound.locator('body')).not.toContainText('Alt+T');
    await rebound.locator('#toggle-btn').click();
    await expect(page.locator('#regular goooslate-translation')).toHaveAttribute('data-state', 'done');
    await expect(rebound.locator('#toggle-shortcut')).toHaveText('Alt+Shift+U');
    await rebound.locator('#toggle-btn').click();
    await expect(page.locator('#regular goooslate-translation')).toBeHidden();
    await expect(rebound.locator('#toggle-btn-sub')).toContainText('Alt+Shift+U');
  });
});

test('display modes and themes work in nested Shadow DOM under a strict site CSP', async () => {
  await withExtension(async ({ context, options }) => {
    await configure(options);
    const page = await context.newPage();
    await page.goto(origin);
    await page.evaluate(() => {
      const shadow = document.querySelector('#host').attachShadow({ mode: 'open' });
      const siteSheet = new CSSStyleSheet();
      siteSheet.replaceSync('p { color: rgb(20, 30, 40); }');
      shadow.adoptedStyleSheets = [siteSheet];
      shadow.innerHTML = '<p id="shadow">Shadow content must obey display modes and translation themes.</p><div id="nested-host"></div>';
      shadow.querySelector('#nested-host').attachShadow({ mode: 'open' }).innerHTML = '<p id="nested">Nested shadow content must also pause and resume cleanly.</p>';
    });
    const tabId = await options.evaluate(async url => (await chrome.tabs.query({ url: `${url}/*` }))[0].id, origin);
    const mode = value => options.evaluate(({ id, value }) => chrome.tabs.sendMessage(id, { type: 'SET_DISPLAY_MODE', mode: value }), { id: tabId, value });
    await mode('bilingual');
    const translations = ['#regular', '#shadow', '#nested'].map(id => page.locator(`${id} goooslate-translation`));
    for (const translation of translations) {
      await expect(translation).toHaveAttribute('data-state', 'done');
      await expect(translation).toHaveCSS('display', 'block');
    }
    await mode('off');
    for (const translation of translations) await expect(translation).toBeHidden();
    await mode('target-only');
    for (const id of ['#regular', '#shadow', '#nested']) await expect(page.locator(id)).toHaveCSS('font-size', '0px');
    for (const translation of translations) await expect(translation).toBeVisible();
    await options.locator('#theme-group [data-theme="quote"]').click();
    await expect(options.locator('#theme-preview-translation')).toHaveAttribute('data-theme', 'quote');
    await options.locator('#save-btn').click();
    for (const translation of translations) await expect(translation).toHaveCSS('border-left-width', '3px');
    await mode('bilingual');
    await expect(page.locator('#shadow')).toHaveCSS('color', 'rgb(20, 30, 40)');
    await expect(page.locator('#shadow')).not.toHaveCSS('font-size', '0px');
    const count = requests.length;
    await mode('off');
    await mode('bilingual');
    for (const translation of translations) await expect(translation).toHaveAttribute('data-state', 'done');
    expect(requests.length).toBe(count);
    const roots = await page.evaluateHandle(() => {
      const outer = document.querySelector('#host').shadowRoot;
      return { outer, nested: outer.querySelector('#nested-host').shadowRoot };
    });
    await page.locator('#host').evaluate(host => host.remove());
    await expect.poll(() => roots.evaluate(({ outer, nested }) => [outer.adoptedStyleSheets.length, nested.adoptedStyleSheets.length])).toEqual([1, 0]);
    await roots.dispose();
  });
});

test('connection and translation exclude drafts, hidden text and translate=no content', async () => {
  await withExtension(async ({ context, options }) => {
    const start = requests.length;
    await configure(options);
    await options.locator('#custom-prompt').fill('DRAFT_PROMPT_ONLY_FOR_TRANSLATION');
    await options.locator('#test-btn').click();
    await expect(options.locator('#test-result')).toContainText('连接成功');
    expect(requests.length).toBe(start + 1);
    expect(requests[start].messages.at(-1).content).toBe('Hello! The translation API connection is working smoothly.');
    expect(JSON.stringify(requests[start])).not.toContain('DRAFT_PROMPT_ONLY_FOR_TRANSLATION');
    await options.locator('#save-btn').click();
    await expect(options.locator('#save-toast')).toContainText('设置已保存');
    const page = await context.newPage();
    await page.goto(origin);
    const tabId = await options.evaluate(async url => (await chrome.tabs.query({ url: `${url}/*` }))[0].id, origin);
    await options.evaluate(id => chrome.tabs.sendMessage(id, { type: 'SET_DISPLAY_MODE', mode: 'bilingual' }), tabId);
    await expect(page.locator('#regular goooslate-translation')).toHaveAttribute('data-state', 'done');
    const sent = JSON.stringify(requests.slice(start));
    expect(sent).toContain('This public paragraph');
    expect(sent).toContain('DRAFT_PROMPT_ONLY_FOR_TRANSLATION');
    for (const sentinel of ['PRIVATE_DRAFT_DO_NOT_SEND', 'HIDDEN_TEXT_DO_NOT_SEND', 'EXCLUDED_TEXT_DO_NOT_SEND']) expect(sent).not.toContain(sentinel);
  });
});

test('enabling all sites starts normal pages and retains unchanged translations across URL updates', async () => {
  await withExtension(async ({ context, options }) => {
    await options.evaluate(baseUrl => chrome.runtime.sendMessage({
      type: 'PATCH_SETTINGS',
      patch: { baseUrl, model: 'local-test-model', autoTranslateDomains: ['x.com'] },
    }), origin);
    const page = await context.newPage();
    await page.route('https://example.org/**', route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<main><p id="lead">This paragraph is visible on the first and second pages of an article.</p></main>',
    }));
    await page.goto('https://example.org/article');
    const id = await options.evaluate(async () => (await chrome.tabs.query({ url: 'https://example.org/*' }))[0].id);
    const state = () => options.evaluate(id => chrome.tabs.sendMessage(id, { type: 'GET_PAGE_STATE' }), id);
    await expect.poll(async () => (await state().catch(() => null))?.active).toBe(false);
    await options.locator('label[for="auto-translate-all"]').click();
    await expect(options.locator('#auto-translate-all')).toBeChecked();
    await options.locator('#save-btn').click();
    const done = 'goooslate-translation[data-state="done"]';
    await expect(page.locator(`#lead ${done}`)).toBeVisible();
    const original = await page.locator(done).elementHandle();
    for (const url of ['/article?section=2', '/article/next']) {
      await page.evaluate(url => history.replaceState({}, '', url), url);
      expect((await state()).translatedCount).toBe(1);
      expect(await original.evaluate(el => el.isConnected)).toBe(true);
    }
    await page.locator('main').evaluate(main => {
      main.insertAdjacentHTML('beforeend', '<p>New content on the next page.</p>');
    });
    await expect(page.locator(done)).toHaveCount(2);
    expect(await original.evaluate(el => el.isConnected)).toBe(true);
  });
});

test('X auto-translates dynamically loaded posts and updates the translation after expansion', async () => {
  await withExtension(async ({ context, options }) => {
    await options.evaluate(baseUrl => chrome.runtime.sendMessage({
      type: 'PATCH_SETTINGS',
      patch: { baseUrl, model: 'local-test-model', autoTranslateDomains: ['x.com'] },
    }), origin);
    const start = requests.length;
    const page = await context.newPage();
    await page.route('https://x.com/**', route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><html lang="zh-CN"><body><main>首页</main></body></html>',
    }));
    await page.goto('https://x.com/home');
    await expect(page.locator('html')).toHaveAttribute('data-goooslate-mode', 'bilingual');
    await page.locator('main').evaluate(main => {
      main.innerHTML = `
        <div role="article"><article role="none">
          <div dir="auto" lang="en">PRIVATE_AUTHOR</div>
          <div id="post" class="text-body whitespace-pre-wrap letterforms-chirp" dir="auto" lang="en">
            <span id="post-text">First part of the post</span><button>Show more</button>
          </div>
        </article></div>
        <div contenteditable="true"><article>
          <div class="whitespace-pre-wrap" dir="auto" lang="en">PRIVATE_DRAFT</div>
        </article></div>
        <article style="margin-top:5000px">
          <div id="reply" class="whitespace-pre-wrap letterforms-chirp" dir="auto">A reply without a language tag.</div>
        </article>`;
    });
    const translation = page.locator('#post + goooslate-translation[data-state="done"]');
    await expect(translation).toBeVisible();
    await page.locator('#post-text').evaluate(span => { span.textContent += ' and the expanded ending.'; });
    const sent = () => JSON.stringify(requests.slice(start));
    await expect.poll(sent).toContain('First part of the post and the expanded ending.');
    await expect(translation).toBeVisible();
    await expect(page.locator('goooslate-translation')).toHaveCount(1);
    await page.locator('#reply').scrollIntoViewIfNeeded();
    await expect(page.locator('#reply + goooslate-translation[data-state="done"]')).toBeVisible();
    expect(sent()).toContain('A reply without a language tag.');
    expect(sent()).not.toMatch(/PRIVATE_|Show more/);
  });
});

test('arXiv HTML papers auto-translate on scroll and keep inline MathML intact', async () => {
  await withExtension(async ({ context, options }) => {
    await options.evaluate(baseUrl => chrome.runtime.sendMessage({
      type: 'PATCH_SETTINGS',
      patch: { baseUrl, model: 'local-test-model', autoTranslateDomains: ['arxiv.org'] },
    }), origin);
    const start = requests.length;
    const page = await context.newPage();
    await page.route('https://arxiv.org/**', route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html lang="en"><body>
        <article class="ltx_document">
          <h1 class="ltx_title ltx_title_document">Measuring changes in temperature</h1>
          <div class="ltx_abstract"><p class="ltx_p">We compare several temperature sensors under identical conditions.</p></div>
          <section class="ltx_section" style="margin-top:5000px">
            <p class="ltx_p">The variable <math display="inline" alttext="T"><semantics><mi>T</mi><annotation encoding="application/x-tex">T</annotation></semantics></math> represents temperature.</p>
            <figure><figcaption class="ltx_caption">Temperature over time.</figcaption></figure>
          </section>
          <section class="ltx_bibliography"><h2 class="ltx_title">BIBLIOGRAPHY_DO_NOT_SEND</h2></section>
        </article>
      </body></html>`,
    }));
    await page.goto('https://arxiv.org/html/2508.08228v1');
    const done = 'goooslate-translation[data-state="done"]';
    await expect(page.locator(`h1 ${done}`)).toBeVisible();
    await expect(page.locator(`.ltx_abstract ${done}`)).toBeVisible();
    await page.locator('.ltx_section p').scrollIntoViewIfNeeded();
    await expect(page.locator(`.ltx_section p ${done}`)).toBeVisible();
    await expect(page.locator(`figcaption ${done}`)).toBeVisible();
    await expect(page.locator('math mi')).toHaveText('T');
    await expect(page.locator('math annotation')).toHaveText('T');
    const sent = JSON.stringify(requests.slice(start));
    expect(sent).toContain('The variable T represents temperature.');
    expect(sent).not.toContain('BIBLIOGRAPHY_DO_NOT_SEND');
  });
});

async function openRuleFixture(context, options, url, body) {
  const page = await context.newPage();
  await page.route(new URL(url).origin + '/**', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><html lang="en"><body>${body}</body></html>`,
  }));
  await page.goto(url);
  const id = await options.evaluate(async url => (await chrome.tabs.query({ url }))[0].id, url);
  const send = message => options.evaluate(({ id, message }) => chrome.tabs.sendMessage(id, message), { id, message });
  const state = () => send({ type: 'GET_PAGE_STATE' });
  await expect.poll(async () => (await state().catch(() => null))?.domain).toBe(new URL(url).hostname);
  const initial = await send({ type: 'SET_DISPLAY_MODE', mode: 'bilingual' });
  return { page, initial, state, rescan: () => send({ type: 'RESCAN_PAGE' }) };
}

test('public recovery waits for hydration, fills only missing prose and resets on navigation', async () => {
  await withExtension(async ({ context, options, extensionId }) => {
    await configure(options);
    const start = requests.length;
    const { page, state, rescan, initial } = await openRuleFixture(context, options,
      'https://developers.google.com/search/docs/test', `
      <main><article><p id="new">Recovered article paragraph in a new layout.</p>
        <aside><p>PRIVATE_ASIDE</p></aside><form><p>PRIVATE_INPUT</p></form>
        <div aria-busy="true"><p>PRIVATE_SKELETON</p></div>
      </article><p>PRIVATE_OUTSIDE</p></main>`);
    expect(initial.coverage.status).toBe('waiting');
    await page.locator('article').evaluate(article => {
      const h = document.createElement('h1');
      h.textContent = 'Heading from hydrated page';
      article.prepend(h);
    });
    await expect(page.locator('h1 goooslate-translation')).toHaveAttribute('data-state', 'done');
    await expect(page.locator('#new goooslate-translation')).toHaveAttribute('data-state', 'done');
    expect((await state()).coverage).toMatchObject({ status: 'fallback', recovered: 1, failed: 0 });
    const count = requests.length;
    const popup = await context.newPage();
    await page.bringToFront();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator('#status-text')).toHaveText('已补扫正文');
    await popup.locator('#rule-badge').click();
    await popup.close();
    await rescan();
    await expect(page.locator('goooslate-translation')).toHaveCount(2);
    expect(requests.length).toBe(count);
    await page.evaluate(() => {
      history.pushState({}, '', '/account/settings');
      document.querySelector('article').innerHTML = '<p>PRIVATE_ACCOUNT</p>';
    });
    await expect.poll(async () => (await state()).coverage.status).toBe('restricted');
    await rescan();
    await expect(page.locator('goooslate-translation')).toHaveCount(0);
    await page.evaluate(() => {
      history.pushState({}, '', '/search/docs/next');
      document.querySelector('article').innerHTML = '<h1>Next page title</h1>';
    });
    await expect(page.locator('h1 goooslate-translation')).toHaveAttribute('data-state', 'done');
    expect((await state()).coverage.recovered).toBe(0);
    expect(JSON.stringify(requests.slice(start))).not.toContain('PRIVATE_');
  });
});

test('arXiv result expansion replaces hidden abstracts and preserves scoped translation on rescan', async () => {
  await withExtension(async ({ context, options }) => {
    await configure(options);
    const start = requests.length;
    const { page, state, rescan } = await openRuleFixture(context, options, 'https://arxiv.org/search/', `
      <style>.is-hidden { display:none }</style>
      <li class="arxiv-result">
        <p class="list-title"><a href="/abs/123">PRIVATE_IDENTIFIER</a></p>
        <p class="title is-5">Understanding a longer experiment</p>
        <p class="abstract"><span class="abstract-short">Brief overview.</span>
          <span class="abstract-full is-hidden">More details about the experiment.</span></p>
      </li>`);
    await expect.poll(async () => (await state()).translatedCount).toBe(2);
    expect(JSON.stringify(requests.slice(start))).not.toMatch(/More details|PRIVATE_/);
    await page.evaluate(() => {
      document.querySelector('.abstract-short').classList.add('is-hidden');
      document.querySelector('.abstract-full').classList.remove('is-hidden');
    });
    await expect.poll(() => JSON.stringify(requests.slice(start))).toContain('More details about the experiment.');
    await expect(page.locator('.abstract goooslate-translation')).toHaveAttribute('data-state', 'done');
    await rescan();
    await expect(page.locator('goooslate-translation')).toHaveCount(2);
    expect(JSON.stringify(requests.slice(start))).not.toContain('PRIVATE_');
  });
});

test('Telegram Web A and K keep messages isolated and never use generic scanning for private pages', async () => {
  await withExtension(async ({ context, options }) => {
    await configure(options);
    const start = requests.length;
    const { page, state, rescan } = await openRuleFixture(context, options, 'https://web.telegram.org/a/', `
      <main><article><p>PRIVATE_PREVIEW</p></article></main>
      <div role="textbox"><span class="translatable-message">PRIVATE_DRAFT</span></div>`);
    await expect.poll(async () => (await state()).coverage.status).toBe('filtered');
    await rescan();
    expect(requests.length).toBe(start);
    await page.evaluate(() => {
      document.querySelector('main').insertAdjacentHTML('beforeend',
        '<div class="Message"><div class="text-content">Example of a Web A message<span class="MessageMeta">PRIVATE_TIME</span></div></div>');
    });
    await expect(page.locator('.Message goooslate-translation')).toHaveAttribute('data-state', 'done');
    await page.evaluate(() => {
      history.pushState({}, '', '/k/');
      document.querySelector('main').innerHTML = '<div class="message"><div class="text-content"><span class="translatable-message">Example of a Web K message<span class="reactions">PRIVATE_REACTION</span></span></div></div>';
    });
    await expect(page.locator('.message goooslate-translation')).toHaveAttribute('data-state', 'done');
    await expect(page.locator('goooslate-translation')).toHaveCount(1);
    const sent = JSON.stringify(requests.slice(start));
    expect(sent).toContain('Example of a Web A message');
    expect(sent).toContain('Example of a Web K message');
    expect(sent).not.toContain('PRIVATE_');
  });
});

test('the privacy disclosure opens a bundled bilingual policy without external navigation', async () => {
  await withExtension(async ({ context, options, extensionId }) => {
    if (process.env.GENERATE_STORE_SCREENSHOTS === '1') {
      await options.setViewportSize({ width: 1280, height: 800 });
      await options.screenshot({ path: path.join(root, 'docs/store/settings.png') });
    }
    await expect(options.locator('body')).toContainText('网页段落、字幕和自定义翻译要求');
    const [policy] = await Promise.all([
      context.waitForEvent('page'),
      options.getByRole('link', { name: '阅读隐私政策 / Privacy policy' }).click(),
    ]);
    await expect(policy).toHaveURL(`chrome-extension://${extensionId}/privacy.html`);
    await expect(policy.getByRole('heading', { name: 'GoooSlate 隐私政策', exact: true })).toBeVisible();
    await expect(policy.getByRole('heading', { name: 'GoooSlate Privacy Policy', exact: true })).toBeAttached();
  });
});

test('YouTube bilingual store preview renders both lines with the production popup', async () => {
  await withExtension(async ({ context, options, extensionId }) => {
    const configured = await options.evaluate(baseUrl => chrome.runtime.sendMessage({
      type: 'PATCH_SETTINGS', patch: { baseUrl, model: 'custom-model', autoStartYouTubeSubtitles: true },
    }), origin);
    expect(configured.ok).toBe(true);
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route('https://www.youtube.com/**', route => {
      if (route.request().url().includes('/api/timedtext')) {
        return route.fulfill({ json: { events: [
          { tStartMs: 76000, dDurationMs: 4000, segs: [{ utf8: demoSource }] },
        ] } });
      }
      return route.fulfill({ path: path.join(root, 'e2e/fixtures/watch.html'), contentType: 'text/html; charset=utf-8' });
    });
    await page.goto('https://www.youtube.com/watch?v=alps');
    const source = page.locator('.goooslate-caption-source');
    const target = page.locator('.goooslate-caption-target');
    await expect(source).toHaveText(demoSource);
    await expect(target).toHaveText(demoTranslation);
    await expect(source).toBeVisible();
    await expect(target).toBeVisible();
    const popup = await context.newPage();
    await page.bringToFront();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator('#subtitle-track')).toContainText('自动生成');
    await expect(popup.locator('#status-text')).toHaveText('字幕翻译已开启');
    await expect(popup.locator('#subtitle-group [data-mode="bilingual"]')).toHaveAttribute('aria-checked', 'true');
    if (process.env.GENERATE_STORE_SCREENSHOTS === '1') {
      // Headless Chromium opens extension popups in a separate tab. Present
      // that exact rendering over the local fixture for the store capture.
      const panel = await popup.locator('body').screenshot({ animations: 'disabled' });
      await page.evaluate(async data => {
        const img = new Image();
        img.id = 'popup-preview';
        img.src = data;
        await img.decode();
        document.body.append(img);
      }, 'data:image/png;base64,' + panel.toString('base64'));
      await page.screenshot({ path: path.join(root, 'docs/store/youtube.png'), animations: 'disabled' });
    }
  });
});

test('YouTube subtitle controls pretranslate ASR, follow playback and restore the native player', async () => {
  await withExtension(async ({ context, options, extensionId }) => {
    await configure(options);
    const start = requests.length;
    const page = await context.newPage();
    const trackRequests = [];
    await page.route('https://www.youtube.com/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/timedtext') {
        trackRequests.push(url);
        const id = url.searchParams.get('v');
        const events = Array.from({ length: 36 }, (_, index) => ({
          tStartMs: index * 3000,
          dDurationMs: 4500,
          segs: [{ utf8: 'Caption ' }, { utf8: id + ' ' + index + '.' }],
        }));
        return route.fulfill({ json: { events } });
      }
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <html lang="en"><body>
          <div id="movie_player" style="position:relative;width:800px;height:450px;background:#333">
            <video class="html5-main-video"></video>
            <div class="ytp-caption-window-container">Native caption</div>
            <button class="ytp-subtitles-button" aria-pressed="false">CC</button>
          </div>
          <script>
            const button = document.querySelector('button');
            button.onclick = () => {
              const active = button.getAttribute('aria-pressed') === 'false';
              button.setAttribute('aria-pressed', String(active));
              if (active) fetch('/api/timedtext?v=' + new URL(location.href).searchParams.get('v') +
                '&lang=en&kind=asr&fmt=json3&signature=LOCAL_ONLY');
            };
          </script>
        </body></html>` });
    });
    await page.goto('https://www.youtube.com/watch?v=first');
    const tabId = await options.evaluate(async () => (await chrome.tabs.query({ url: 'https://www.youtube.com/*' }))[0].id);
    const message = payload => options.evaluate(({ id, payload }) => chrome.tabs.sendMessage(id, payload), { id: tabId, payload });
    const state = async () => (await message({ type: 'GET_PAGE_STATE' }))?.subtitles;
    await expect.poll(state).toMatchObject({ mode: 'off' });
    expect(trackRequests).toHaveLength(0);
    const popup = await context.newPage();
    await page.bringToFront();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    const modes = popup.locator('#subtitle-group');
    await modes.getByText('双语字幕').click();
    const overlay = page.locator('.goooslate-captions');
    const native = page.locator('.ytp-caption-window-container');
    const cc = page.locator('.ytp-subtitles-button');
    await expect(overlay).toContainText('Caption first 0.');
    await expect(overlay).toContainText('模拟译文');
    await expect(native).toBeHidden();
    await expect(cc).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(state).toMatchObject({ status: 'ready', automatic: true, language: 'en' });
    await expect(popup.locator('#subtitle-track')).toContainText('自动生成');
    await expect(popup.locator('#status-text')).toHaveText('字幕翻译已开启');
    const sent = () => JSON.stringify(requests.slice(start));
    expect(sent()).toContain('nearby lines');
    const batches = requests.slice(start).map(body => JSON.parse(body.messages.at(-1).content));
    const opening = batches.find(batch => batch[0]?.text === 'Caption first 0.');
    const following = batches.find(batch => batch[0]?.text === 'Caption first 2.');
    expect(opening).toEqual({
      0: { text: 'Caption first 0.' },
      1: { text: 'Caption first 1.', after: 'Caption first 2.' },
    });
    expect(following[0]).toMatchObject({ before: 'Caption first 1.' });
    expect(sent()).toContain('Caption first 14.');
    expect(sent()).not.toContain('Caption first 15.');
    expect(sent()).not.toContain('LOCAL_ONLY');
    expect((await message({ type: 'GET_PAGE_STATE' })).active).toBe(false);

    await modes.getByText('仅译文').click();
    await expect(overlay).not.toContainText('Caption');
    await expect(overlay).toContainText('模拟译文');
    await modes.getByText('双语字幕').click();
    const seek = time => page.locator('video').evaluate((video, time) => {
      video.currentTime = time;
      video.dispatchEvent(new Event('seeked'));
    }, time);
    await seek(70);
    await expect(overlay).toContainText('Caption first 23.');
    await expect(overlay).toContainText('模拟译文');
    await expect.poll(state).toMatchObject({ status: 'ready' });
    expect(sent()).not.toContain('Caption first 17.');
    const count = requests.length;
    await seek(0);
    await expect(overlay).toContainText('Caption first 0.');
    await expect(overlay).toContainText('模拟译文');
    expect(requests.length).toBe(count);
    await page.locator('#movie_player').evaluate(el => el.requestFullscreen());
    expect(await overlay.evaluate(el => document.fullscreenElement.contains(el))).toBe(true);
    await expect(overlay).toBeVisible();
    await page.evaluate(() => document.exitFullscreen());
    await popup.locator('#target-lang').selectOption('ja');
    await expect.poll(() => JSON.stringify(requests.slice(count))).toContain('Japanese');
    await expect(overlay).toContainText('模拟译文');
    await expect.poll(state).toMatchObject({ status: 'ready' });
    await page.locator('#movie_player').evaluate(el => el.classList.add('ad-showing'));
    await expect(overlay).toHaveCount(0);
    await expect(native).toBeVisible();
    await page.locator('#movie_player').evaluate(el => el.classList.remove('ad-showing'));
    await expect(overlay).toBeVisible();

    await page.evaluate(() => {
      history.pushState({}, '', '/watch?v=second');
      document.dispatchEvent(new Event('yt-navigate-finish'));
    });
    await expect(overlay).toContainText('Caption second 0.');
    await expect(overlay).toContainText('模拟译文');
    await modes.getByText('关闭翻译').click();
    await expect(overlay).toHaveCount(0);
    await expect(native).toBeVisible();
    await expect(cc).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(state).toMatchObject({ mode: 'off' });
  });
});

test('ASR switches at the spoken clause boundary and reuses both translations on rewind', async () => {
  await withExtension(async ({ context, options }) => {
    await configure(options);
    const start = requests.length;
    const page = await context.newPage();
    await page.route('https://www.youtube.com/**', route => {
      if (route.request().url().includes('/api/timedtext')) {
        return route.fulfill({ json: { events: [
          { tStartMs: 0, dDurationMs: 5200, segs: [
            { utf8: 'I add some detail to make the painting more believable' },
            { utf8: ' and', tOffsetMs: 2850 }, { utf8: ' here I', tOffsetMs: 3050 },
          ] },
          { tStartMs: 3500, dDurationMs: 1650, segs: [{ utf8: 'clone the lighting on the other side' }] },
        ] } });
      }
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><body>
        <div id="movie_player"><video></video></div>
        <script type="application/json">{"captionTracks":[{"baseUrl":"/api/timedtext?v=clauses&kind=asr&lang=en"}]}</script>
        </body>` });
    });
    await options.locator('[data-yt-mode="bilingual"]').click();
    await options.locator('#save-btn').click();
    await expect(options.locator('#save-toast')).toContainText('设置已保存');
    await page.goto('https://www.youtube.com/watch?v=clauses');
    const source = page.locator('.goooslate-caption-source');
    const target = page.locator('.goooslate-caption-target');
    const seek = time => page.locator('video').evaluate((video, time) => {
      video.currentTime = time;
      video.dispatchEvent(new Event('seeked'));
    }, time);
    await expect(target).toContainText('模拟译文');
    await seek(2.84);
    await expect(source).toHaveText('I add some detail to make the painting more believable');
    await seek(2.85);
    await expect(source).toHaveText('and here I clone the lighting on the other side');
    await expect(target).toContainText('模拟译文');
    await seek(0);
    await expect(source).toHaveText(/more believable$/);
    expect(requests.length).toBe(start + 1);
  });
});

test('seeking aborts slow fetches and changing videos isolates topic hints and cached translations', async () => {
  await withExtension(async ({ context, options }) => {
    await configure(options);
    const saved = await options.evaluate(() => chrome.runtime.sendMessage({
      type: 'PATCH_SETTINGS',
      patch: { concurrency: 2, autoStartYouTubeSubtitles: true, youtubeSubtitleMode: 'bilingual' },
    }));
    expect(saved.ok).toBe(true);
    const start = requests.length;
    const canceledBefore = canceledSubtitleRequests;
    const page = await context.newPage();
    await page.route('https://www.youtube.com/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/timedtext') {
        const painting = url.searchParams.get('v') === 'painting';
        const events = painting ? Array.from({ length: 6 }, (_, i) => ({
          tStartMs: i * 5000, dDurationMs: 2500, segs: [{ utf8: 'HOLD_SLOW_CAPTION line ' + i + '.' }],
        })) : [];
        events.push(
          { tStartMs: 90000, dDurationMs: 3000, segs: [{ utf8: 'Render the value.' }] },
          { tStartMs: 160000, dDurationMs: 4000, segs: [{ utf8: painting
            ? 'LOCAL_ONLY Paint the sketch with brushes and add shadows to the composition.'
            : 'LOCAL_ONLY The JavaScript function returns variables from a React component.' }] }
        );
        return route.fulfill({ json: { events } });
      }
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>PRIVATE_TITLE</title>
        <div id="movie_player"><video></video></div>
        <script type="application/json" id="captions">{"captionTracks":[{"baseUrl":"/api/timedtext?v=painting&kind=asr&lang=en"}]}</script>` });
    });
    await page.goto('https://www.youtube.com/watch?v=painting');
    await expect.poll(() => requests.length - start).toBe(2);
    await page.locator('video').evaluate(video => {
      video.currentTime = 90;
      video.dispatchEvent(new Event('seeked'));
    });
    await expect(page.locator('.goooslate-caption-source')).toHaveText('Render the value.');
    await expect(page.locator('.goooslate-caption-target')).toContainText('模拟译文');
    await expect.poll(() => canceledSubtitleRequests - canceledBefore).toBe(2);
    expect(requests.length - start).toBe(3);
    expect(requests.at(-1).messages[0].content).toContain('明暗关系');
    await page.evaluate(() => {
      history.pushState({}, '', '/watch?v=coding');
      const track = document.querySelector('#captions');
      track.textContent = track.textContent.replace('painting', 'coding');
      document.dispatchEvent(new Event('yt-navigate-finish'));
    });
    await expect.poll(() => requests.length - start).toBe(4);
    await expect(page.locator('.goooslate-caption-target')).toContainText('模拟译文');
    expect(requests.at(-1).messages.at(-1).content).toBe(requests.at(-2).messages.at(-1).content);
    expect(requests.at(-1).messages[0].content).toContain('组件');
    expect(requests.at(-1).messages[0].content).not.toContain('明暗关系');
    expect(JSON.stringify(requests.slice(start))).not.toMatch(/LOCAL_ONLY|PRIVATE_TITLE|watch\?v=/);
  });
});

test('automatic subtitles follow settings, replace edited tracks and stop across in-tab navigation', async () => {
  await withExtension(async ({ context, options, extensionId }) => {
    await configure(options);
    const page = await context.newPage();
    const trackIds = [];
    await page.route('https://www.youtube.com/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/timedtext') {
        const id = url.searchParams.get('v');
        const revision = url.searchParams.get('rev');
        trackIds.push(id);
        const lines = ['Opening', id + (revision ? ' revised' : ' original'), 'Ending'];
        const events = lines.map((utf8, i) => ({
          tStartMs: i === 1 && revision === '2' ? 4900 : i * 3000,
          dDurationMs: 5000, segs: [{ utf8 }],
        }));
        return route.fulfill({ json: { events } });
      }
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><body>
        <div id="movie_player" style="position:relative;width:1000px;height:500px">
          <video></video><button class="ytp-subtitles-button" aria-pressed="false">CC</button>
        </div>
        <script>
          const cc = document.querySelector('button');
          cc.onclick = () => {
            const pressed = cc.getAttribute('aria-pressed') !== 'true';
            cc.setAttribute('aria-pressed', String(pressed));
            if (pressed) fetch('/api/timedtext?lang=en&fmt=json3&v=' + new URL(location.href).searchParams.get('v'));
          };
        </script></body>` });
    });
    await page.goto('https://www.youtube.com/watch?v=first');
    const popup = await context.newPage();
    await page.bringToFront();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    const auto = popup.locator('#auto-subtitles-checkbox');
    await popup.locator('label[for="auto-subtitles-checkbox"]').click();
    await expect(auto).toBeChecked();
    const source = page.locator('.goooslate-caption-source');
    const target = page.locator('.goooslate-caption-target');
    await expect(target).toContainText('模拟译文');
    await page.locator('video').evaluate(video => {
      video.currentTime = 4;
      video.dispatchEvent(new Event('seeked'));
    });
    await expect(source).toHaveText('first original');
    const revise = rev => page.evaluate(rev =>
      fetch('/api/timedtext?v=first&lang=en&rev=' + rev).then(r => r.json()), rev);
    await revise(1);
    await expect(source).toHaveText('first revised');
    await revise(2);
    await expect(source).toHaveText('Opening');
    await options.locator('[data-yt-mode="target-only"]').click();
    await options.locator('#save-btn').click();
    await expect(source).toBeHidden();
    const navigate = id => page.evaluate(id => {
      history.pushState({}, '', '/watch?v=' + id);
      document.dispatchEvent(new Event('yt-navigate-finish'));
    }, id);
    await navigate('second');
    await expect.poll(() => JSON.stringify(requests)).toContain('second original');
    await expect(target).toContainText('模拟译文');
    await expect(source).toBeHidden();
    await options.locator('[data-yt-mode="off"]').click();
    await options.locator('#save-btn').click();
    await expect(page.locator('.goooslate-captions')).toHaveCount(0);
    await navigate('third');
    await expect(popup.locator('#subtitle-group [data-mode="off"]')).toHaveAttribute('aria-checked', 'true');
    expect(trackIds).not.toContain('third');
    expect(JSON.stringify(requests)).not.toContain('third original');
  });
});

test('YouTube exclusions prevent track and provider requests, including after manual playback and navigation', async () => {
  await withExtension(async ({ context, options, extensionId }) => {
    await configure(options);
    const start = requests.length;
    await options.locator('[data-yt-mode="bilingual"]').click();
    await options.locator('details.details-card summary').click();
    await options.locator('#excluded-domains').fill('youtube.com');
    await options.locator('#save-btn').click();
    await expect(options.locator('#save-toast')).toContainText('设置已保存');
    const page = await context.newPage();
    const tracks = [];
    await page.route('https://www.youtube.com/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/timedtext') {
        const id = url.searchParams.get('v');
        tracks.push(id);
        return route.fulfill({ json: { events: [
          { tStartMs: 0, dDurationMs: 4000, segs: [{ utf8: 'English subtitles for ' + id + '.' }] },
        ] } });
      }
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <div id="movie_player"><video></video></div>
        <script id="track" type="application/json">{"captionTracks":[{"baseUrl":"/api/timedtext?v=first&kind=asr&lang=en"}]}</script>` });
    });
    const navigate = id => page.evaluate(id => {
      history.pushState({}, '', '/watch?v=' + id);
      document.querySelector('#track').textContent = JSON.stringify({
        captionTracks: [{ baseUrl: '/api/timedtext?v=' + id + '&kind=asr&lang=en' }],
      });
      document.dispatchEvent(new Event('yt-navigate-finish'));
    }, id);
    await page.goto('https://www.youtube.com/watch?v=first');
    const popup = await context.newPage();
    await page.bringToFront();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator('#auto-subtitles-sub')).toContainText('已排除');
    await expect(popup.locator('#auto-subtitles-checkbox')).toBeDisabled();
    await expect(popup.locator('#auto-subtitles-checkbox')).not.toBeChecked();
    const off = popup.locator('#subtitle-group [data-mode="off"]');
    await expect(off).toHaveAttribute('aria-checked', 'true');
    expect(tracks).toEqual([]);
    expect(requests.length).toBe(start);
    await popup.locator('#subtitle-group [data-mode="bilingual"]').click();
    await expect(page.locator('.goooslate-caption-target')).toContainText('模拟译文');
    await expect(off).toHaveAttribute('aria-checked', 'false');
    await navigate('second');
    await expect(off).toHaveAttribute('aria-checked', 'true');
    expect(tracks).toEqual(['first']);
    expect(requests.length).toBe(start + 1);
    const exclude = excludedDomains => options.evaluate(excludedDomains =>
      chrome.runtime.sendMessage({ type: 'PATCH_SETTINGS', patch: { excludedDomains } }), excludedDomains);
    await exclude([]);
    await expect(page.locator('.goooslate-caption-source')).toContainText('second');
    await expect(page.locator('.goooslate-caption-target')).toContainText('模拟译文');
    await exclude(['*.youtube.com']);
    await expect(page.locator('.goooslate-captions')).toHaveCount(0);
    await navigate('third');
    await expect(off).toHaveAttribute('aria-checked', 'true');
    expect(tracks).toEqual(['first', 'second']);
    expect(requests.length).toBe(start + 2);
  });
});

test('a delayed transcript in the watch sidebar recovers when CC is unavailable', async () => {
  await withExtension(async ({ context, options }) => {
    await configure(options);
    const start = requests.length;
    const page = await context.newPage();
    await options.evaluate(() => chrome.runtime.sendMessage({
      type: 'PATCH_SETTINGS', patch: { autoStartYouTubeSubtitles: true, youtubeSubtitleMode: 'bilingual' },
    }));
    await page.route('https://www.youtube.com/**', route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><ytd-app>
        <ytd-watch-flexy video-id="sidebar">
          <div id="movie_player"><video></video><button class="ytp-subtitles-button" disabled>无法显示字幕</button></div>
          <ytd-video-description-transcript-section-renderer>
            <button onclick="sidebar.hidden=false">显示转写文稿</button>
          </ytd-video-description-transcript-section-renderer>
        </ytd-watch-flexy>
        <aside id="sidebar" hidden>
          <div id="visibility-button"><button aria-label="关闭" onclick="sidebar.hidden=true"></button></div>
          <input aria-label="搜索转写内容">
          <button aria-label="第 1 章：SKIP_CHAPTER"></button>
          <div id="rows"></div>
        </aside>
        <button aria-label="0秒钟 OUTSIDE_SIDEBAR"></button>
      </ytd-app>`,
    }));
    await page.goto('https://www.youtube.com/watch?v=sidebar');
    const sidebar = page.locator('#sidebar');
    await expect(sidebar).toBeVisible();
    await page.locator('#rows').evaluate(rows => {
      for (const label of ['0秒钟 Start with the sketch.', '3分钟56秒钟 Refine the painting.']) {
        const button = document.createElement('button');
        button.setAttribute('aria-label', label);
        rows.append(button);
      }
    });
    await expect(page.locator('.goooslate-caption-source')).toHaveText('Start with the sketch.');
    await expect(page.locator('.goooslate-caption-target')).toContainText('模拟译文');
    await expect(sidebar).toBeHidden();
    expect(JSON.stringify(requests.slice(start))).not.toMatch(/SKIP_CHAPTER|OUTSIDE_SIDEBAR|Refine the painting/);
    await page.locator('video').evaluate(video => {
      video.currentTime = 237;
      video.dispatchEvent(new Event('seeked'));
    });
    await expect(page.locator('.goooslate-caption-source')).toHaveText('Refine the painting.');
    await expect(page.locator('.goooslate-caption-target')).toContainText('模拟译文');
    expect(requests.length - start).toBe(2);
  });
});

test('caption fonts keep their weights and a pixel fallback without container units', async () => {
  await withExtension(async ({ context }) => {
    const page = await context.newPage();
    const css = await readFile(path.join(extensionPath, 'content.css'), 'utf8');
    await page.setContent(`<div id="movie_player" style="position:relative;width:1200px;font-size:9px">
      <div class="goooslate-captions">
        <div class="goooslate-caption-line goooslate-caption-source">Original</div>
        <div class="goooslate-caption-line goooslate-caption-target">译文</div>
      </div></div>`);
    const style = await page.addStyleTag({ content: css.replaceAll('cqw', 'unsupportedunit') });
    const source = page.locator('.goooslate-caption-source');
    const target = page.locator('.goooslate-caption-target');
    await expect(source).toHaveCSS('font-size', '16px');
    await expect(target).toHaveCSS('font-size', '17px');
    await style.evaluate((el, css) => { el.textContent = css; }, css);
    await expect(source).toHaveCSS('font-weight', '400');
    await expect(target).toHaveCSS('font-weight', '500');
    const sizes = await page.locator('.goooslate-caption-line').evaluateAll(lines =>
      lines.map(line => parseFloat(getComputedStyle(line).fontSize)));
    expect(sizes[0]).toBeCloseTo(1200 * 0.88 * 0.0155, 2);
    expect(sizes[1]).toBeCloseTo(1200 * 0.88 * 0.0165, 2);
  });
});

test('YouTube handles empty tracks, transcript fallback, manual tracks and cancellation', async () => {
  await withExtension(async ({ context, options }) => {
    await configure(options);
    const start = requests.length;
    const page = await context.newPage();
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    await page.route('https://www.youtube.com/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/timedtext') {
        const id = url.searchParams.get('v');
        if (id === 'late') await delayed;
        if (id === 'empty') return route.fulfill({ body: '' });
        return route.fulfill({ json: { events: [
          { tStartMs: 0, dDurationMs: 4100, segs: [{ utf8: 'Manual ' + id }] },
        ] } });
      }
      const id = url.searchParams.get('v');
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body>
        <ytd-watch-flexy video-id="${id}">
          <div id="movie_player"><video></video><button class="ytp-subtitles-button" disabled>CC</button></div>
          ${id === 'empty' ? `
            <ytd-video-description-transcript-section-renderer>
              <button onclick="panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED')">Show transcript</button>
            </ytd-video-description-transcript-section-renderer>
            <ytd-engagement-panel-section-list-renderer id="panel" visibility="HIDDEN">
              <div id="visibility-button"><button onclick="panel.setAttribute('visibility','HIDDEN')">Close</button></div>
              <transcript-segment-view-model>
                <div class="ytwTranscriptSegmentViewModelTimestamp">0:00</div>
                <span class="ytAttributedStringHost">Transcript line.</span>
              </transcript-segment-view-model>
              <ytd-transcript-segment-renderer>
                <span class="segment-timestamp">1:01:30</span>
                <span class="segment-text">Outside the active window.</span>
              </ytd-transcript-segment-renderer>
            </ytd-engagement-panel-section-list-renderer>` : ''}
        </ytd-watch-flexy>
        ${id === 'none' ? '' : `<script type="application/json">
          {"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=${id}&lang=en"}]}
        </script>`}
        </body></html>` });
    });
    const open = async id => {
      await page.goto('https://www.youtube.com/watch?v=' + id);
      await expect.poll(() => state()).toMatchObject({ mode: 'off' });
    };
    const state = async mode => options.evaluate(async mode => {
      const [tab] = await chrome.tabs.query({ url: 'https://www.youtube.com/*' });
      const payload = mode ? { type: 'SET_SUBTITLE_MODE', mode } : { type: 'GET_PAGE_STATE' };
      if (mode) return (await chrome.tabs.sendMessage(tab.id, payload))?.subtitles;
      return (await chrome.tabs.sendMessage(tab.id, payload).catch(() => null))?.subtitles;
    }, mode);
    const overlay = page.locator('.goooslate-captions');
    await open('none');
    expect(await state('bilingual')).toMatchObject({ mode: 'bilingual' });
    await expect.poll(() => state()).toMatchObject({ status: 'unavailable' });
    expect(requests.length).toBe(start);
    await open('late');
    const pending = page.waitForRequest('**/api/timedtext?*');
    await state('bilingual');
    await pending;
    await state('off');
    release();
    await expect(overlay).toHaveCount(0);
    await open('empty');
    await state('bilingual');
    await expect(overlay).toContainText('Transcript line.');
    await expect(overlay).toContainText('模拟译文');
    await expect(page.locator('#panel')).toHaveAttribute('visibility', 'HIDDEN');
    await state('off');
    await page.getByText('Show transcript').click();
    await state('bilingual');
    await expect(overlay).toContainText('模拟译文');
    await expect(page.locator('#panel')).toHaveAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
    const sent = JSON.stringify(requests.slice(start));
    expect(sent).not.toContain('Outside the active window');
    expect(sent).not.toContain('Manual late');
    expect(requests.length).toBe(start + 1);
    await open('manual');
    await state('bilingual');
    await expect(overlay).toContainText('Manual manual');
    await expect(overlay).toContainText('模拟译文');
    await expect.poll(() => state()).toMatchObject({ status: 'ready', automatic: false });
  });
});
