import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const projectRoot = fileURLToPath(new URL('../', import.meta.url));

export function walkFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Symbolic links are not allowed in artifacts: ${entry.name}`);
    return entry.isDirectory() ? walkFiles(full) : [full];
  }).sort();
}

const requiredDocs = ['LICENSE', 'THIRD_PARTY_NOTICES.txt', 'PRIVACY.md', 'SECURITY.md', 'CONTRIBUTING.md', 'CHANGELOG.md', 'README.md', 'README.en.md', 'docs/RELEASING.md', 'docs/STORE_LISTING.md', '.github/workflows/ci.yml', '.github/workflows/release.yml'];
const staticFiles = new Set(['manifest.json', 'background.js', 'content.js', 'content.css', 'popup.html', 'options.html', 'privacy.html', 'LICENSE', 'THIRD_PARTY_NOTICES.txt', 'PRIVACY.md']);
const ignoredDirectories = new Set(['node_modules', '.git', 'dist', 'release', '.playwright-mcp', 'test-results', 'playwright-report', 'coverage', '.scratch']);

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (entry.isSymbolicLink()) throw new Error(`Unexpected source symlink: ${entry.name}`);
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) return [];
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(full) : [full];
  });
}

export function scanSecrets(files, root) {
  const patterns = [
    ['private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
    ['API token', /\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16})\b/],
    ['personal absolute path', /(?:[A-Za-z]:[\\/](?:Users|workspace)[\\/]|\/Users\/|\/home\/)[^\s'"<>]+/],
  ];
  for (const file of files) {
    const relative = path.relative(root, file);
    if (!/\.(?:[cm]?[jt]s|json|html|css|md|txt|svg|ya?ml)$/.test(file) && !path.basename(file).startsWith('.') && path.basename(file) !== 'LICENSE') continue;
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      for (const [label, pattern] of patterns) {
        if (pattern.test(lines[i])) throw new Error(`Potential ${label}: ${relative}:${i + 1} (value omitted)`);
      }
    }
  }
}

export function checkRelease(root = projectRoot) {
  const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  const pkg = readJson('package.json');
  const lock = readJson('package-lock.json');
  const sourceManifest = readJson('public/manifest.json');
  const manifest = readJson('dist/manifest.json');
  if (pkg.version !== manifest.version || JSON.stringify(sourceManifest) !== JSON.stringify(manifest)) throw new Error('Source, package and built manifest versions/configuration must match');
  if (lock.version !== pkg.version || lock.packages?.['']?.version !== pkg.version) throw new Error('Lockfile versions must match package version');
  if (pkg.license !== 'MIT') throw new Error('Expected the selected MIT license');
  if (process.env.RELEASE_TAG && process.env.RELEASE_TAG !== `v${pkg.version}`) throw new Error('Release tag must match package and manifest version');
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) throw new Error('Use a three-part Chrome-compatible release version');
  for (const file of requiredDocs) if (!fs.existsSync(path.join(root, file))) throw new Error(`Missing release document: ${file}`);
  const ignores = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split(/\r?\n/);
  for (const pattern of ['.env', '.env.*', '.npmrc', '*.key', '*.pem', 'release/', 'test-results/']) if (!ignores.includes(pattern)) throw new Error(`Missing ignore rule: ${pattern}`);
  const dist = path.join(root, 'dist');
  const files = walkFiles(dist);
  const names = files.map(file => path.relative(dist, file).split(path.sep).join('/'));
  for (const name of names) {
    if (!staticFiles.has(name) && !/^assets\/[\w.-]+\.(?:js|css)$/.test(name) && !/^icons\/icon(?:16|32|48|128)\.png$/.test(name) && name !== 'icons/icon.svg') throw new Error(`Unexpected artifact file: ${name}`);
  }
  for (const name of staticFiles) if (!names.includes(name)) throw new Error(`Missing artifact file: ${name}`);
  const references = [manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page, ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon), ...manifest.content_scripts.flatMap(script => [...(script.js || []), ...(script.css || [])])];
  for (const reference of references) if (!names.includes(reference)) throw new Error(`Missing manifest target: ${reference}`);
  for (const html of ['popup.html', 'options.html', 'privacy.html']) {
    const content = fs.readFileSync(path.join(dist, html), 'utf8');
    for (const [, code] of content.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) if (code.trim()) throw new Error(`Inline executable code in ${html}`);
    for (const [, ref] of content.matchAll(/(?:src|href)="([^"]+)"/g)) {
      if (ref.startsWith('#')) continue;
      const local = path.posix.normalize(ref.replace(/^\.\//, ''));
      if (!names.includes(local)) throw new Error(`Missing or nonlocal HTML asset: ${html} -> ${ref}`);
    }
  }
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.txt', 'PRIVACY.md']) {
    if (!fs.readFileSync(path.join(root, file)).equals(fs.readFileSync(path.join(dist, file)))) throw new Error(`Stale bundled document: ${file}`);
  }
  const sources = sourceFiles(root);
  scanSecrets([...sources, ...files], root);
  const report = { version: pkg.version, artifactFiles: names.length, artifactBytes: files.reduce((total, file) => total + fs.statSync(file).size, 0), scannedSourceFiles: sources.length, checks: ['versions', 'documents', 'ignore rules', 'artifact allowlist', 'manifest targets', 'local HTML assets', 'bundled policy and licenses', 'secret and personal-path patterns'] };
  return { report, files, names };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { console.log(JSON.stringify(checkRelease().report, null, 2)); }
  catch (error) { console.error(`[release-check] ${error.message}`); process.exitCode = 1; }
}
