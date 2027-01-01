# Changelog

## 0.2.1 — 2027-01-01

### 中文

- **YouTube 字幕**。桌面版视频页支持双语字幕和仅译文，适用于人工字幕和自动生成的字幕。字幕跟随拖动、倍速和全屏播放，支持失败重试。自动开启可单独设置，排除域名优先生效。
- **X 翻译**。恢复新版时间线、帖子详情、引用、回复和个人简介的翻译，跳过发帖输入框。
- **动态页面**。滚动或切换筛选条件导致网址变化时，只要正文提取规则相同，就会保留译文和正在进行的翻译。
- **正文识别**。改进 arXiv、GitHub、Hacker News、YouTube 和 Google 文档页的翻译，支持 Telegram Web A 和 K。可在弹窗重新扫描正文，邮件、聊天和自定义规则仍限定在指定范围。
- **设置与快捷键**。设置页可预览译文样式，移除了服务商快捷填入按钮。弹窗和工具栏显示实际快捷键，未绑定时可从弹窗打开快捷键设置。
- **测试依赖**。将 `ws` 更新至 8.23.4。

### English

- **YouTube subtitles.** Desktop videos now support bilingual and translation-only modes for manual and auto-generated captions. Subtitles follow seeking, speed changes and fullscreen playback. Retry failed translations in the popup. Automatic start is independent of page translation and respects domain exclusions.
- **X translation.** Restored translation of posts, quotes, replies and profile bios on the new layout. Editors stay excluded.
- **Dynamic pages.** Feed and filter URL changes preserve translations and pending requests when the extraction rules stay the same.
- **Text extraction.** Improved coverage on arXiv, GitHub, Hacker News, YouTube and Google documentation pages. Added Telegram Web A and K support and a rescan action in the popup. Mail, chat and custom rules keep their original scope.
- **Settings and shortcuts.** Added a live style preview and removed provider quick-fill buttons. The popup and toolbar show the assigned shortcut. If none is assigned, the popup links to the shortcut editor.
- **Test dependencies.** Updated `ws` to 8.23.4.

## 0.1.0 — 2026-12-09

首个公开版本。支持双语阅读、自定义翻译接口、网站自动翻译和本地缓存。详见 [GitHub Release](https://github.com/gooosie/goooslate/releases/tag/v0.1.0)。

- Bilingual, target-only and original-only web reading with configurable translation styles.
- OpenAI-compatible and Anthropic-compatible endpoints, including local Ollama.
- Current DeepSeek, OpenAI and Claude quick-fill presets; unsupported fixed sampling parameters removed.
- Non-thinking translation requests for the official DeepSeek OpenAI endpoint.
- Shadow DOM display modes and themes, including nested roots and sites with restrictive style CSPs.
- Local translation caching, viewport-based scheduling and site-specific extraction rules.
- MIT license, bilingual privacy policy, contributor and security guidance.
- Automated unit/browser checks, artifact validation and ZIP packaging with SHA-256 checksums.
