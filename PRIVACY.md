# GoooSlate 隐私政策

更新日期：2026-12-30。适用于本仓库发布的 GoooSlate 浏览器扩展。

## 数据发送

GoooSlate 默认手动开启，没有开发者中转服务器、账号系统、广告或遥测统计。

开启翻译后，扩展会将可见区域附近的网页段落或字幕文本，连同目标语言、模型名称、自定义提示词及认证信息，直接发送至你配置的 API 接口。“测试连接”使用固定测试句、内置指令和必要的接口参数，不发送网页、字幕或自定义提示词。

字幕翻译会向 YouTube 请求字幕，必要时短暂开启 CC 或打开转写文稿。扩展会预译接下来约 45 秒的字幕，可能包含尚未观看的内容。自动字幕可附带相邻台词。扩展在本地判断视频主题，匹配时会附上固定术语提示，不会为此额外发送抽样内容、视频标题或网址。

开启自动翻译或 YouTube 自动字幕后，匹配页面会在打开时自动发送上述内容；排除域名对两者均优先生效，你也可随时关闭。扩展跳过常见输入框和隐藏内容，但请避免在含敏感信息的页面开启翻译。

扩展不采集音视频、浏览历史、Cookie 或表单值。所选第三方服务商的数据留存、使用政策与接口费用由该服务商决定；配置本地模型时数据仅发往本地地址。

## 本地存储与清除

- 你的接口配置、API Key、偏好设置、域名规则及译文缓存（最多约 10,000 条）均保存在浏览器本地存储中，不上传同步存储，扩展未额外加密。
- 可在设置页“高级选项”点击“清空本地翻译缓存”清除译文；清空对应地址的 API Key 并保存可移除密钥；卸载扩展会清除扩展的全部本地数据。

## 权限说明

- storage：在本地保存设置、密钥与缓存。
- contextMenus：提供右键菜单中的翻译开关。
- 网站访问权限：在网页上读取待翻译内容、显示译文，并直连你配置的 API 接口（远程接口仅允许 HTTPS，本地地址允许 HTTP）。

## 联系与更新

隐私或安全问题请通过本仓库 Issues 或 SECURITY.md 联系维护者，提交时请勿包含 API Key 或私人内容。政策更新会随扩展版本同步发布，并可在设置页离线查看。

# GoooSlate Privacy Policy

Last updated: 2026-12-30. Applies to the GoooSlate browser extension released from this repository.

## Data sent

GoooSlate starts manually by default and has no developer-operated relay server, account system, advertising, or telemetry.

When translation is on, the extension sends nearby page paragraphs or captions, your target language, model name, custom prompt and authentication credentials to the API endpoint you configure. “Test connection” uses a fixed example, built-in instructions and required API parameters. It excludes page text, subtitles and your custom prompt.

Subtitle translation requests captions from YouTube and may briefly enable CC or open the transcript. It translates roughly 45 seconds ahead, so your provider may receive lines you have not watched yet. Automatic captions may include adjacent lines for context. The extension detects topics locally and can include a fixed terminology hint. Topic detection sends no additional samples, video title or URL.

If you enable automatic page translation or automatic YouTube subtitles, matching pages send this text automatically when opened; domain exclusions take precedence over both, and you can turn them off at any time. Common inputs and hidden elements are skipped, though you should avoid enabling translation on pages with sensitive content.

The extension does not capture audio, video, browsing history, cookies, or form values. Data handling and API charges are governed by the provider you choose; local models receive requests only at your local endpoint.

## Local storage and deletion

- Your endpoint settings, API keys, preferences, domain rules, and translation cache (up to roughly 10,000 entries) are stored locally in the browser—not in browser sync storage—without additional extension-level encryption.
- Clear cached translations under Settings → Advanced, remove an API key by clearing it and saving, or uninstall the extension to remove all local extension data.

## Permissions

- storage: save settings, API keys, and local cache.
- contextMenus: add the right-click translation toggle.
- Website access: read text to translate, display translations on web pages, and connect directly to your configured API endpoint (HTTPS for remote endpoints; HTTP only for local addresses).

## Contact and updates

For privacy or security questions, contact the maintainers via GitHub Issues or SECURITY.md without sharing API keys or private content. Policy updates ship with new releases and can be viewed offline from Settings.
