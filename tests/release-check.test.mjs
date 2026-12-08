// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkRelease } from '../scripts/check-release.mjs';

let fixture;
afterEach(() => { if (fixture) fs.rmSync(fixture, { recursive: true, force: true }); fixture = undefined; });

function createFixture() {
  fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'goooslate-release-test-'));
  const write = (file, content) => { fs.mkdirSync(path.dirname(path.join(fixture, file)), { recursive: true }); fs.writeFileSync(path.join(fixture, file), content); };
  const manifest = { version: '0.1.0', background: { service_worker: 'background.js' }, action: { default_popup: 'popup.html', default_icon: { 16: 'icons/icon16.png' } }, options_ui: { page: 'options.html' }, icons: { 16: 'icons/icon16.png' }, content_scripts: [{ js: ['content.js'], css: ['content.css'] }] };
  write('package.json', JSON.stringify({ version: '0.1.0', license: 'MIT' }));
  write('public/manifest.json', JSON.stringify(manifest));
  write('dist/manifest.json', JSON.stringify(manifest));
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.txt', 'PRIVACY.md']) { write(file, 'Release declaration'); write(`dist/${file}`, 'Release declaration'); }
  for (const file of ['SECURITY.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'README.md', 'README.en.md', 'docs/RELEASING.md', 'docs/STORE_LISTING.md', '.github/workflows/ci.yml', '.github/workflows/release.yml']) write(file, 'Documentation');
  for (const file of ['background.js', 'content.js', 'content.css', 'icons/icon16.png']) write(`dist/${file}`, '');
  for (const file of ['popup.html', 'options.html', 'privacy.html']) write(`dist/${file}`, '<!doctype html><p>Bundled page</p>');
  write('.gitignore', '.env\n.env.*\n.npmrc\n*.key\n*.pem\nrelease/\ntest-results/\n');
  return { root: fixture, write };
}

describe('release artifact validation', () => {
  it('accepts an internally consistent extension with bundled declarations', () => {
    const { root } = createFixture();
    expect(checkRelease(root).report.version).toBe('0.1.0');
  });
  it('rejects unexpected files such as an accidentally copied credential file', () => {
    const { root, write } = createFixture();
    write('dist/.env', 'DO_NOT_SHIP=yes');
    expect(() => checkRelease(root)).toThrow('Unexpected artifact file');
  });
  it('rejects a missing content-script target', () => {
    const { root } = createFixture();
    fs.unlinkSync(path.join(root, 'dist/content.js'));
    expect(() => checkRelease(root)).toThrow('Missing artifact file');
  });
  it('rejects stale bundled policies', () => {
    const { root, write } = createFixture();
    write('PRIVACY.md', 'Updated data handling');
    expect(() => checkRelease(root)).toThrow('Stale bundled document');
  });
  it('detects a token in an otherwise allowed JavaScript asset without echoing it', () => {
    const { root, write } = createFixture();
    const token = 'sk-' + 'x'.repeat(40);
    write('dist/assets/config.js', `const key = '${token}';`);
    try { checkRelease(root); throw new Error('Scanner missed the token'); }
    catch (error) { expect(error.message).toContain('Potential API token'); expect(error.message).not.toContain(token); }
  });
  it('rejects a remote executable asset reference', () => {
    const { root, write } = createFixture();
    write('dist/popup.html', '<script src="https://code.example/remote.js"></script>');
    expect(() => checkRelease(root)).toThrow('Missing or nonlocal HTML asset');
  });
});
