# GoooSlate 隐私政策

更新日期：2026-12-09。适用于本仓库发布的 GoooSlate 浏览器扩展。

## 网页内容与网络请求

GoooSlate 默认手动开启。开启翻译后，扩展提取可见区域及附近的网页段落，直接发送至你在设置中指定的 API 端点。请求包括待翻译文字、目标语言、模型名称和自定义翻译要求。扩展不主动将网页完整 URL、标题、Cookie、浏览历史或表单值放入翻译请求。

扩展会跳过检测到的输入框、可编辑区域、隐藏内容及 translate=no 内容，但这不表示网页中所有敏感信息都能被自动识别。显示在网页上的邮件、私人消息、账户信息等可能被当作普通段落发送。请自行判断哪些网页适合翻译。

开启全站或指定网站自动翻译后，匹配网页的段落会自动发送，不再逐次询问。排除域名列表只控制自动翻译；手动开启仍会发送内容。你可以随时关闭翻译或调整自动翻译与排除规则。已发出的请求无法撤回。

点击“测试连接”只会发送固定测试句、模型配置及认证信息，不会发送当前网页内容。请求可能产生由服务商收取的 API 费用。

扩展没有开发者运营的中转服务、账户系统、广告、分析统计或遥测。选择远程端点时，该服务商会收到翻译请求、用于认证的 API Key，以及网络通信本身暴露的信息（如 IP 地址）。服务商的数据留存、训练使用及删除规则由其政策决定。使用中转商时，请求也会经过该中转商。配置本地模型时，请求直接发往你指定的本地端点。

## 本地存储与删除

- API Key、按端点来源保存的历史密钥、接口设置、自动翻译域名、排除域名及自定义要求保存在浏览器的本地扩展存储中，不使用 Chrome 同步存储。
- 译文及其缓存索引保存在浏览器本地 IndexedDB，并存在有界内存缓存中。持久缓存最多保留约 10,000 条；按条数清理，不设置基于时间的自动过期。
- 扩展没有额外加密这些本地数据；它们的保护依赖浏览器、操作系统及设备访问控制。本地存储不等于加密保险库。
- 在设置页“高级选项”点击“清空本地翻译缓存”可删除当前缓存。正在进行的翻译请求完成后可能再次写入缓存；如需保持为空，请先关闭相关网页的翻译，再清空缓存。
- 清除某个服务商的密钥：切换至对应 Base URL，清空 API Key 并保存。其他来源的历史密钥需分别清除。清除缓存不会删除密钥。
- 卸载扩展会移除扩展的本地浏览器数据。卸载或清空本地数据不会删除服务商已收到的数据，也不会撤销 API Key；如有需要，请到服务商控制台撤销密钥并申请删除远端数据。

## 权限用途与传输安全

- storage：保存设置、密钥与本地状态。
- contextMenus：提供右键菜单中的翻译开关。
- HTTP/HTTPS 网站访问权限与内容脚本：读取网页段落、显示译文、支持自动翻译，并连接用户自定义 API。扩展不申请浏览历史、Cookie、下载或剪贴板权限。

远程 API 只允许 HTTPS；HTTP 仅用于 localhost、127.0.0.1、IPv6 回环地址及 .localhost 本地地址。API 请求禁止重定向，避免认证信息随重定向被发送至其他端点。密钥按 URL 来源隔离，内容脚本只接收不含密钥的设置摘要。

## 联系与政策变更

一般隐私问题可通过本项目代码仓库的 Issues 联系维护者，请勿附上 API Key、私人网页内容或未经脱敏的日志。安全问题请遵循仓库中的 SECURITY.md。政策变更会随源代码和版本说明一同发布；使用前可在设置页打开随扩展打包的本政策。

# GoooSlate Privacy Policy

Last updated: 2026-12-09. Applies to the GoooSlate browser extension released from this repository.

## Page content and network requests

Translation starts manually by default. When enabled, the extension extracts paragraphs in and near the viewport and sends them directly to the API endpoint you configure. Requests include source text, the target language, model name and your custom translation instructions. The extension does not intentionally include the full page URL, title, cookies, browsing history or form values in translation requests.

Detected inputs, editable regions, hidden content and translate=no content are excluded. This is not a guarantee that all sensitive information can be identified: displayed emails, private messages and account information may be sent as ordinary page text. Choose carefully which pages to translate.

If you enable global or per-site automatic translation, matching pages are translated without asking each time. Domain exclusions only control automatic translation; manually starting translation still sends content. You can stop translation or change these settings at any time. Requests already sent cannot be recalled.

“Test connection” sends a fixed sample sentence, model configuration and authentication information, rather than the current page. Your API provider may charge for these requests.

There is no developer-operated relay, account system, advertising, analytics or telemetry. A remote endpoint receives translation requests, your API key for authentication, and information inherent in network communication, such as your IP address. Its own policies govern retention, model training and deletion. Requests also pass through any relay provider you choose. For local models, requests go directly to the local endpoint you configure.

## Local storage and deletion

- API keys, remembered keys for previous endpoint origins, settings, automatic and excluded domains and custom instructions are stored in local extension storage, not Chrome sync storage.
- Translations and cache indexes are stored in local IndexedDB and a bounded memory cache. The persistent cache keeps approximately 10,000 entries, pruned by count rather than a time-based expiry.
- The extension does not add encryption to these local records. Protection depends on your browser, operating system and device access controls. Local storage is not an encrypted vault.
- Use “Clear local translation cache” under advanced settings to delete cached translations. In-progress requests may write new entries after clearing; stop translation in relevant tabs before clearing if the cache must remain empty.
- To remove a provider key, select its Base URL, empty the API Key field and save. Remove remembered keys for other origins separately. Clearing translations does not delete keys.
- Uninstalling removes the extension's local browser data. Local deletion does not remove data already received by providers or revoke API keys. Revoke keys and request remote deletion directly from the relevant provider when needed.

## Permissions and transport

- storage saves settings, credentials and local state.
- contextMenus provides the right-click translation toggle.
- HTTP/HTTPS host access and content scripts read page paragraphs, insert translations, support automatic translation and connect to custom APIs. The extension does not request history, cookies, downloads or clipboard permissions.

Remote APIs require HTTPS. HTTP is only accepted for localhost, 127.0.0.1, IPv6 loopback and .localhost addresses. API redirects are blocked. Credentials are isolated by URL origin and content scripts receive a credential-free settings projection.

## Contact and changes

For general privacy questions, contact the maintainers through this repository's Issues without including credentials, private content or unredacted logs. Follow SECURITY.md for security reports. Policy changes are distributed with source code and release notes. A bundled copy is available from Settings before use.
