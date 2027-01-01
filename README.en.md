<div align="center">
  <img src="./public/icons/icon.svg" alt="GoooSlate Logo" width="72" height="72" />
  <h1>GoooSlate</h1>
  <p><strong>Lightweight bilingual web & YouTube subtitle translator · Bring your own API</strong></p>
  <p>
    <a href="./README.md">简体中文</a> | <strong>English</strong>
  </p>
</div>

<p align="center">
  <img src="./docs/preview.png" alt="GoooSlate bilingual web translation preview" width="100%" />
</p>

GoooSlate is a lightweight, clean browser extension for bilingual web reading and YouTube subtitles. Connect your own LLM API or locally hosted model directly—no accounts, no relay servers, no ads.

## Features

- **Bring Your Own API**: Works with OpenAI-compatible and Anthropic-compatible APIs, whether cloud-hosted, relayed, or running locally.
- **Bilingual Web Reading**: Switch between Bilingual, Target-only, and Original-only views with 4 visual styles, automatic light/dark mode, and automatic skipping of code blocks and input fields.
- **YouTube Bilingual Subtitles**: Enable bilingual or translation-only subtitles on desktop watch pages, following seeking, playback speed, and fullscreen.
- **On-Demand & Cached Locally**: Translates visible paragraphs and upcoming subtitles on demand, skips text already in your target language, and caches results locally.
- **Multilingual & Customizable**: Supports 8 target languages (Chinese, English, Japanese, Korean, French, German, Spanish), with custom style prompts and site rules.

<p align="center">
  <img src="./docs/store/youtube.png" alt="GoooSlate YouTube bilingual subtitles preview" width="100%" />
</p>

## Quick Start

### 1. Load the Extension

Download and extract the release archive from [GitHub Releases](https://github.com/gooosie/goooslate/releases/latest), or build from source (Node.js 24 LTS recommended):

```bash
npm ci
npm run build
```

Open `chrome://extensions/` or `edge://extensions/`, enable **Developer mode**, click **Load unpacked**, and select the folder containing `manifest.json` (`dist` for a source build).

**Updating an unpacked extension?** Keep Developer mode enabled, update the files in the same folder, click **Reload** on the GoooSlate card, then refresh open tabs. Leave the existing extension installed.

### 2. Configure Your API

Open **Settings**, choose an API protocol, enter your `Base URL`, `Model`, and `API Key` (optional for local endpoints), then click **Test Connection** and save.

### 3. Everyday Use

- **Page translation starts manually by default.** Use the shortcut shown in the popup (default `Alt+T`), the context menu, or the popup switch. To translate X automatically, open the popup on `x.com` and enable “此网站自动翻译”. Configure global auto-translation and excluded domains in Settings.
- **Rescan a page** by clicking the site rule name at the top of the popup while translation is on. Email, chat and custom rules stay within their designated areas.
- **YouTube subtitles**: On a desktop watch page, open the popup and choose bilingual or translation-only. Optional automatic start is available in the popup and Settings (domain exclusions apply as well).
- **Set a shortcut** by clicking “设置快捷键” in the popup when no key is assigned. Choose the page translation command under GoooSlate. You can also change it at `chrome://extensions/shortcuts` or `edge://extensions/shortcuts`. Reopen the popup to see the new binding.
- **Clear cached translations** under Settings → Advanced.

> Browser internal pages, extension store pages, PDFs, and YouTube live streams, Shorts, or captionless videos are not supported.

<details>
<summary>Development & Testing Commands</summary>

```bash
npm run watch        # Rebuild dist/ automatically on source changes
npm run check        # Run TypeScript type checking and unit tests
npm run icons        # Regenerate PNG icons from public/icons/icon.svg
npx playwright install chromium
npm run test:browser # Run browser E2E tests against a local mock API
npm run package      # Validate, build, and create release/ ZIP + SHA-256
```

</details>

## License & Docs

Licensed under [MIT](./LICENSE). Third-party notices are in [THIRD_PARTY_NOTICES.txt](./THIRD_PARTY_NOTICES.txt).

[Privacy Policy](./PRIVACY.md) · [Changelog](./CHANGELOG.md) · [Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [Release Guide](./docs/RELEASING.md) · [Store Listing](./docs/STORE_LISTING.md)
