<div align="center">
  <img src="./public/icons/icon.svg" alt="GoooSlate Logo" width="72" height="72" />
  <h1>GoooSlate</h1>
  <p><strong>Lightweight bilingual web translator extension · Bring your own API</strong></p>
  <p>
    <a href="./README.md">简体中文</a> | <strong>English</strong>
  </p>
</div>

<p align="center">
  <img src="./docs/preview.png" alt="GoooSlate bilingual web translation preview" width="100%" />
</p>

GoooSlate is a lightweight, clean Chrome extension for bilingual web reading. No accounts, no third-party relay servers—just connect your own LLM API (or local Ollama) and start translating.

## Highlights

- **Bring Your Own API**: Works with any **OpenAI-compatible** or **Anthropic-compatible** endpoint, with one-click quick-fill for DeepSeek, OpenAI, Claude, and local Ollama.
- **Clean Bilingual Reading**: Switch effortlessly between **Bilingual**, **Target-only**, and **Original-only** modes, with 4 visual styles and automatic light/dark mode support.
- **Ready for Popular Sites**: Tuned for X (Twitter), YouTube, GitHub, Reddit, Hacker News, Stack Overflow, Wikipedia, arXiv, Gmail, Google Search, Discord, Telegram, and Bluesky—automatically skipping code blocks and input fields.
- **Fast & Token-Friendly**: Translates paragraphs in and near the viewport, skips text already in your target language, and caches translations locally to avoid redundant requests.
- **Control Your Data**: Keys and caches are stored locally. Page paragraphs, custom instructions and authentication information go directly to your configured provider. No developer-operated relay, advertising or telemetry. Read the [privacy policy](./PRIVACY.md).

## Installation & Quick Start

Download `goooslate-VERSION.zip` from [GitHub Releases](https://github.com/gooosie/goooslate/releases/latest), extract it and load it without Node.js. To build from source, use **Node.js 24 LTS (or 26+)**, npm and Chrome / Edge 102+. A current stable browser is recommended.

```bash
npm ci
npm run build
```

1. Open `chrome://extensions/` in Chrome or Edge
2. Enable **Developer mode** in the top-right corner
3. Click **Load unpacked** and select `dist`, or the extracted release folder containing `manifest.json`
4. Open the extension **Settings**, choose a protocol, enter your `Base URL`, `Model`, and `API Key` (optional for local Ollama), then click **Test Connection** and **Save**
5. Press **`Alt+T`**, use the context menu, or open the extension popup and click its translation toggle on a supported page

Remote endpoints require HTTPS; HTTP is allowed only for loopback addresses. Connection tests send a fixed sample sentence and API usage may incur provider charges. Updating presets does not overwrite your saved custom configuration; if an old model is retired, select a current preset or enter an available model and save.

## Everyday Controls

- **Auto-Translate**: Manual by default. Enable auto-translate for individual sites directly from the popup, or turn on global auto-translate in Settings with a custom exclusion list.
- **Target Languages**: Simplified Chinese, Traditional Chinese, English, Japanese, Korean, French, German, and Spanish.
- **Customization**: Add custom translation style prompts or site-specific JSON rules anytime in Settings.
- **Privacy Controls**: Automatic translation is off by default. Once enabled, matching pages may send displayed emails or private messages; configure domain exclusions appropriately. Exclusions only control automatic translation. Manually starting translation still sends content. Clear translations from the advanced settings.

Browser internal pages and extension store pages cannot be translated. Closed Shadow DOM, cross-origin frames and PDFs are outside the current support scope. Site changes can affect extraction rules. Change conflicting shortcuts at `chrome://extensions/shortcuts`.

## Uninstall & Delete Data

Remove GoooSlate from the browser extension manager to uninstall. Keys are not additionally encrypted by the extension; clearing translations does not remove credentials. To remove a provider key, select its Base URL, empty API Key and save. Uninstalling or clearing local data does not delete data already sent to providers or revoke keys. Use the provider's dashboard when needed. See the [privacy policy](./PRIVACY.md).

<details>
<summary>Development & Testing Commands</summary>

```bash
npm run watch       # Rebuild dist/ automatically on source changes
npm run typecheck   # Run TypeScript type checking
npm test            # Run unit tests
npm run icons       # Regenerate PNG icons from public/icons/icon.svg
npm run check       # Type checking and unit tests
npx playwright install chromium
npm run test:browser # Isolated Chromium + local mock API; no real credentials
npm run package     # Check, build, validate and create release ZIP + SHA-256
```

</details>

## Open Source & Releases

Licensed under [MIT](./LICENSE). See [THIRD_PARTY_NOTICES.txt](./THIRD_PARTY_NOTICES.txt) for bundled notices. GoooSlate is an independent, unofficial extension and is not affiliated with or endorsed by the listed providers.

[Contributing](./CONTRIBUTING.md) · [Security](./SECURITY.md) · [Changelog](./CHANGELOG.md) · [Release guide](./docs/RELEASING.md) · [Store listing and permission explanations](./docs/STORE_LISTING.md)
