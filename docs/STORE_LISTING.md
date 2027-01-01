# Store listing preparation

Editable store copy and submission notes. Fill in your publisher identity, support contact, and public privacy policy URL in the store dashboard before submitting.

Source repository: https://github.com/gooosie/goooslate
Public privacy policy: https://github.com/gooosie/goooslate/blob/main/PRIVACY.md
Support & issues: https://github.com/gooosie/goooslate/issues

## Chinese copy

Name: GoooSlate - 轻量双语翻译

Short description: 网页与 YouTube 双语对照翻译，自带 API 直连，支持 OpenAI、Anthropic 兼容接口与本地模型。

Description:

GoooSlate 让你更轻松地阅读外文网页和观看 YouTube 视频：保留原文、逐段显示译文，支持双语对照、仅译文和仅原文切换，内置 4 种译文样式并自动适配深浅色模式。

在桌面版 YouTube 视频页，可单独开启双语字幕或仅译文，跟随播放进度、拖动、倍速与全屏，支持手动开启或设为进入视频页自动开启，无需录音。

自由接入你自己的 OpenAI / Anthropic 兼容接口，支持云端服务或本地部署的模型，按需翻译并缓存在本地，无账号、无广告、无开发者中转。可使用快捷键（默认 Alt+T）、右键菜单或扩展弹窗随时切换，也支持按网站开启或排除自动翻译。

说明：待翻译的网页段落或字幕会直接发送至你配置的接口，API Key 与译文缓存在浏览器本地。浏览器内置页、扩展商店页与 PDF 不支持翻译。

## English copy

Name: GoooSlate - Bilingual Web Translator

Short description: Bilingual web and YouTube subtitle translator using your own OpenAI-compatible, Anthropic-compatible, or local API.

Description:

Read foreign web pages and watch YouTube videos effortlessly with GoooSlate. Keep original text alongside translations, switch between bilingual, target-only, and original-only views, and choose from 4 styles that adapt to light and dark themes.

On desktop YouTube watch pages, enable bilingual or translation-only subtitles that follow playback, seeking, speed changes, and fullscreen—manually or automatically—without recording audio.

Connect your own OpenAI-compatible or Anthropic-compatible API, whether cloud-hosted or running locally. Translations run on demand and are cached locally, with no accounts, ads, or developer relay servers. Toggle anytime with a shortcut (default Alt+T), the context menu, or the popup, and configure per-site auto-translate or exclusions.

Note: Text you choose to translate is sent directly to your configured API provider, and your API key and cache are stored locally in the browser. Browser internal pages, extension stores, and PDFs are not supported.

## Permission explanations

- storage: store API settings, credentials, preferences, and local cache.
- contextMenus: add the right-click translation toggle.
- http://*/* and https://*/*: read and insert translations on web pages, support optional auto-translate, and connect directly to user-configured API endpoints (HTTPS for remote endpoints; HTTP only for local loopback servers).

## Submission checklist

- Upload `release/goooslate-VERSION.zip` (with `manifest.json` at the root).
- Icon: `public/icons/icon128.png`. Screenshots (1280 × 800): [settings.png](store/settings.png) and [youtube.png](store/youtube.png) (regenerate via `GENERATE_STORE_SCREENSHOTS=1 npm run test:browser`).
- Enter a publicly reachable URL for `PRIVACY.md` (or hosted `privacy.html`) and align store Privacy Practices disclosures with `PRIVACY.md`.
