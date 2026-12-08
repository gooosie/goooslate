import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const isWatch = process.argv.includes('--watch');

const sharedResolve = {
  alias: {
    '@shared': path.join(rootDir, 'src/shared'),
  },
};

function copyStaticAssets() {
  fs.mkdirSync(distDir, { recursive: true });

  // Copy manifest.json
  fs.copyFileSync(
    path.join(rootDir, 'public/manifest.json'),
    path.join(distDir, 'manifest.json')
  );

  // Copy content.css
  fs.copyFileSync(
    path.join(rootDir, 'src/content/content.css'),
    path.join(distDir, 'content.css')
  );

  // Copy icons
  const srcIcons = path.join(rootDir, 'public/icons');
  const destIcons = path.join(distDir, 'icons');
  if (fs.existsSync(srcIcons)) {
    fs.mkdirSync(destIcons, { recursive: true });
    for (const file of fs.readdirSync(srcIcons)) {
      fs.copyFileSync(path.join(srcIcons, file), path.join(destIcons, file));
    }
  }

  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.txt', 'PRIVACY.md']) {
    fs.copyFileSync(path.join(rootDir, file), path.join(distDir, file));
  }
  // PRIVACY.md is the canonical policy; package a readable, offline HTML copy.
  const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const policy = fs.readFileSync(path.join(rootDir, 'PRIVACY.md'), 'utf8');
  const body = policy.trim().split(/\r?\n\s*\r?\n/).map((block) => {
    const heading = block.match(/^(#{1,2}) (.+)$/);
    if (heading) return `<h${heading[1].length}>${escape(heading[2])}</h${heading[1].length}>`;
    const lines = block.split(/\r?\n/);
    if (lines.every((line) => line.startsWith('- '))) return `<ul>${lines.map((line) => `<li>${escape(line.slice(2))}</li>`).join('')}</ul>`;
    return `<p>${escape(block)}</p>`;
  }).join('\n');
  fs.writeFileSync(path.join(distDir, 'privacy.html'), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GoooSlate 隐私政策 / Privacy policy</title><style>body{max-width:850px;margin:40px auto;padding:0 24px;font:16px/1.8 system-ui,sans-serif;color:#202938;background:#fff}h1{font-size:28px;margin-top:48px}h2{font-size:21px;margin-top:32px}li{margin:12px 0}p{white-space:pre-line}@media(prefers-color-scheme:dark){body{background:#111827;color:#e5e7eb}}</style></head><body>${body}</body></html>\n`);
}

async function runBuild() {
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });

  // 1. Build popup and options HTML pages
  await build({
    configFile: false,
    root: path.join(rootDir, 'src'),
    base: './',
    resolve: sharedResolve,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      rollupOptions: {
        input: {
          popup: path.join(rootDir, 'src/popup/popup.html'),
          options: path.join(rootDir, 'src/options/options.html'),
        },
        output: {
          entryFileNames: 'assets/[name].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  });

  // Flatten popup/popup.html -> popup.html and options/options.html -> options.html
  for (const page of ['popup', 'options']) {
    const nested = path.join(distDir, page, `${page}.html`);
    const flat = path.join(distDir, `${page}.html`);
    if (fs.existsSync(nested)) {
      let html = fs.readFileSync(nested, 'utf8');
      html = html.replace(/(src|href)="\.\.\/assets\//g, '$1="./assets/');
      fs.writeFileSync(flat, html, 'utf8');
      fs.rmSync(path.join(distDir, page), { recursive: true, force: true });
    }
  }

  // 2. Build Background Service Worker as a single self-contained ES module
  await build({
    configFile: false,
    root: rootDir,
    resolve: sharedResolve,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      lib: {
        entry: path.join(rootDir, 'src/background/index.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  // 3. Build Content Script as a single self-contained IIFE bundle
  await build({
    configFile: false,
    root: rootDir,
    resolve: sharedResolve,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      lib: {
        entry: path.join(rootDir, 'src/content/index.ts'),
        name: 'GoooSlateContent',
        formats: ['iife'],
        fileName: () => 'content.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });

  copyStaticAssets();
  console.log('\n[goooslate] Build complete -> dist/');
}

let isBuilding = false;
let pendingRebuild = false;

async function runBuildSerialized() {
  if (isBuilding) {
    pendingRebuild = true;
    return;
  }
  isBuilding = true;
  try {
    await runBuild();
  } finally {
    isBuilding = false;
    if (pendingRebuild) {
      pendingRebuild = false;
      await runBuildSerialized();
    }
  }
}

runBuildSerialized()
  .then(() => {
    if (!isWatch) return;
    console.log('[goooslate] Watching src/ and public/ for changes...');
    let timer = null;
    const trigger = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        runBuildSerialized().catch((err) => console.error(err));
      }, 200);
    };
    fs.watch(path.join(rootDir, 'src'), { recursive: true }, trigger);
    fs.watch(path.join(rootDir, 'public'), { recursive: true }, trigger);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
