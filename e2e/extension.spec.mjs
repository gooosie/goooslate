import { test, expect, chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const extensionPath = process.env.EXTENSION_UNPACKED_PATH || path.join(root, 'dist');
let server;
let origin;
let requests;

test.beforeAll(async () => {
  requests = [];
  server = createServer(async (req, res) => {
    if (req.method === 'POST') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      requests.push(body);
      const input = body.messages.at(-1).content;
      let content;
      try {
        const paragraphs = JSON.parse(input);
        content = JSON.stringify(Object.fromEntries(Object.keys(paragraphs).map(key => [key, '模拟译文，用于验证浏览器显示与隐私保护。'])));
      } catch {
        content = '模拟译文，用于验证浏览器显示与隐私保护。';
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
    await options.locator('#quick-fill-chips button').first().waitFor();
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
}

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
    await options.locator('#theme').selectOption('quote');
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
    await options.locator('#test-btn').click();
    await expect(options.locator('#test-result')).toContainText('连接成功');
    const page = await context.newPage();
    await page.goto(origin);
    const tabId = await options.evaluate(async url => (await chrome.tabs.query({ url: `${url}/*` }))[0].id, origin);
    await options.evaluate(id => chrome.tabs.sendMessage(id, { type: 'SET_DISPLAY_MODE', mode: 'bilingual' }), tabId);
    await expect(page.locator('#regular goooslate-translation')).toHaveAttribute('data-state', 'done');
    const sent = JSON.stringify(requests.slice(start));
    expect(sent).toContain('This public paragraph');
    for (const sentinel of ['PRIVATE_DRAFT_DO_NOT_SEND', 'HIDDEN_TEXT_DO_NOT_SEND', 'EXCLUDED_TEXT_DO_NOT_SEND']) expect(sent).not.toContain(sentinel);
  });
});

test('the privacy disclosure opens a bundled bilingual policy without external navigation', async () => {
  await withExtension(async ({ context, options, extensionId }) => {
    if (process.env.GENERATE_STORE_SCREENSHOTS === '1') {
      await options.setViewportSize({ width: 1280, height: 800 });
      await options.screenshot({ path: path.join(root, 'docs/store/settings.png') });
    }
    await expect(options.locator('body')).toContainText('网页段落和自定义翻译要求');
    const [policy] = await Promise.all([
      context.waitForEvent('page'),
      options.getByRole('link', { name: '阅读隐私政策 / Privacy policy' }).click(),
    ]);
    await expect(policy).toHaveURL(`chrome-extension://${extensionId}/privacy.html`);
    await expect(policy.getByRole('heading', { name: 'GoooSlate 隐私政策', exact: true })).toBeVisible();
    await expect(policy.getByRole('heading', { name: 'GoooSlate Privacy Policy', exact: true })).toBeAttached();
  });
});
