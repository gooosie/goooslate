# Store listing preparation

This file supplies editable listing copy and explanations. The publisher must enter their actual identity, support contact and public policy URL in the store dashboard and review the current declarations before submission. It does not claim the extension is approved.

Source repository: https://github.com/gooosie/goooslate

Public privacy policy: https://github.com/gooosie/goooslate/blob/main/PRIVACY.md

Public support and bug reports: https://github.com/gooosie/goooslate/issues

## Chinese copy

Name: GoooSlate - 轻量双语翻译

Short description: 网页双语对照翻译，自带 API 直连，支持 OpenAI、Anthropic 兼容接口与本地模型。

Description:

GoooSlate 帮你在阅读外文网页时保留原文、逐段显示译文。支持双语对照、仅译文和仅原文模式，可调整目标语言与译文样式。

使用你自己的 OpenAI 或 Anthropic 兼容 API，也可连接本地 Ollama。扩展不提供免费 API 额度；接口费用由你的服务商收取。

默认手动开启，可按 Alt+T、使用右键菜单，或在扩展弹窗中切换翻译。可为指定网站启用自动翻译，或使用全站自动翻译和排除域名规则。译文缓存保存在浏览器本地，可从设置页清空。

隐私说明：待翻译段落和自定义翻译要求会直接发送至你配置的服务商；API Key 用于认证。网页上的邮件或私人通信也可能包含在待翻译段落中。扩展不经过开发者中转服务器，没有分析统计或广告。密钥和缓存保存在本地，未由扩展额外加密。请先阅读公开隐私政策，再选择适合翻译的网站。

限制：浏览器内置页面和扩展商店页面不支持注入翻译；封闭的 Shadow DOM、跨域 iframe、PDF 和站点变化可能限制适配。需自行配置可用的接口和模型。快捷键冲突可在浏览器扩展快捷键页面调整。

## English copy

Name: GoooSlate - Bilingual Web Translator

Short description: Read web pages side by side with translations using your own OpenAI-compatible, Anthropic-compatible or local API.

Description:

Read foreign-language web pages with paragraph translations while retaining the original text. Switch between bilingual, target-only and original-only views, choose a target language and customize translation styling.

Bring your own OpenAI-compatible or Anthropic-compatible endpoint, or connect local Ollama. GoooSlate does not include API credits. Your provider may charge for requests.

Start manually with Alt+T, the context menu or the extension popup. Enable per-site or global automatic translation with domain exclusions. Translations are cached locally and can be cleared from Settings.

Privacy: source paragraphs and custom instructions go directly to your configured provider; your API key is used for authentication. Displayed emails or private messages may be included in page text. There is no developer-operated relay, advertising or analytics. Keys and caches are stored locally without additional extension-managed encryption. Read the public privacy policy before choosing which pages to translate.

Browser internal pages and store pages cannot be translated. Closed Shadow DOM, cross-origin frames, PDFs and site changes can limit compatibility. You must configure an available endpoint and model. Shortcut conflicts can be resolved in the browser's extension shortcut settings.

## Permission explanations

- storage: store provider settings, user-supplied credentials and translation preferences locally.
- contextMenus: provide the user's right-click translation toggle.
- http://*/* and https://*/*: support user-requested translation and optional automatic translation on arbitrary websites, insert paragraph translations, and contact arbitrary user-configured API endpoints, including local HTTP loopback servers. Remote HTTP API endpoints are blocked by code. No history, cookies, clipboard or downloads permission is requested.

The broad host access is used for the extension's central translation feature. Do not declare that it handles no user data merely because the developer has no server. Page content, user-provided credentials and potentially personal communications are processed as described in PRIVACY.md. Review the dashboard categories against actual behavior; disclose user-provided configuration and local caching as applicable.

## Materials to supply

- Upload release/goooslate-VERSION.zip, with manifest.json at the archive root.
- Use public/icons/icon128.png for the extension icon. Generate other required promotional assets according to the dashboard's current dimensions.
- docs/store/settings.png is a 1280×800 screenshot of the real Settings page in a fresh profile with no credentials. To regenerate it, set GENERATE_STORE_SCREENSHOTS=1 when running npm run test:browser. Supply any additional screenshots using nonprivate sample content. docs/preview.png is an illustrative README preview; do not claim it is evidence of a specific site's compatibility.
- Publish PRIVACY.md or the generated privacy.html at an actual publicly reachable URL, then enter that URL in the dashboard. Keep it synchronized with released behavior.
- Enter the actual publisher and support contact. Enable private vulnerability reporting on the source repository.
- Do not describe “no developer-operated relay” as “no data is sent to third parties.” A remote API provider receives content and authentication data.

Source policy: https://developer.chrome.com/docs/webstore/program-policies/user-data-faq
