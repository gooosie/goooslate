<div align="center">
  <img src="./public/icons/icon.svg" alt="GoooSlate Logo" width="72" height="72" />
  <h1>GoooSlate</h1>
  <p><strong>轻量级网页双语对照翻译扩展 · 自定义 API 直连</strong></p>
  <p>
    <strong>简体中文</strong> | <a href="./README.en.md">English</a>
  </p>
</div>

<p align="center">
  <img src="./docs/preview.png" alt="GoooSlate 双语对照翻译预览" width="100%" />
</p>

GoooSlate 是一款轻量、干净的 Chrome 双语网页翻译扩展。无需注册账号、不经过第三方中转服务器，填好你自己的大模型 API（或本地 Ollama）即可直接开始双语阅读。

## 为什么选择 GoooSlate

- **自带 API 直连**：支持 **OpenAI 兼容** 与 **Anthropic 兼容** 两种接口协议，内置 DeepSeek、OpenAI、Claude、Ollama 快捷填入，也支持任意中转站或本地模型。
- **不破坏网页排版**：独立插入译文，支持 **双语对照 / 仅译文 / 仅原文** 一键切换，提供 4 种译文样式并自动适配深浅色模式。
- **开箱适配常用网站**：针对 X (Twitter)、YouTube、GitHub、Reddit、Hacker News、Stack Overflow、Wikipedia、arXiv、Gmail、Google 搜索、Discord、Telegram、Bluesky 等站点专门优化，自动跳过代码块与输入框。
- **省心省 Token**：优先翻译可见区域及附近的段落，自动跳过已是目标语言的内容，已译段落会缓存在本地避免重复请求。
- **自主管理数据**：密钥和缓存保存在浏览器本地；网页段落、自定义要求及认证信息直接发往你配置的服务商。没有开发者中转服务器、广告或遥测。详见[隐私政策](./PRIVACY.md)。

## 安装与使用

从 [GitHub Releases](https://github.com/gooosie/goooslate/releases/latest) 下载 `goooslate-VERSION.zip` 并解压即可加载，无需 Node.js。也可从源码构建，需 **Node.js 24 LTS（或 26+）**、npm 及 Chrome / Edge 102+；推荐使用浏览器当前稳定版。

```bash
npm ci
npm run build
```

1. 在 Chrome / Edge 中打开 `chrome://extensions/`
2. 打开右上角 **开发者模式**
3. 点击 **加载已解压的扩展程序**，选择生成的 `dist` 目录，或发布包解压后包含 `manifest.json` 的目录
4. 点击扩展图标进入 **设置**，选择接口协议并填写 `Base URL`、`模型名称` 和 `API Key`（本地 Ollama 可留空），点击 **测试连接** 后保存
5. 在支持的外文网页按 **`Alt+T`**、使用右键菜单，或打开扩展弹窗点击翻译开关

远程接口要求 HTTPS；HTTP 仅用于本地回环地址。连接测试会发送固定测试句，翻译请求可能产生服务商费用。已有本地配置不会被快捷预设更新覆盖；旧模型停用时请重新选择预设或填写可用模型后保存。

## 常用功能

- **自动翻译**：默认手动开启；可在弹窗中为当前网站单独开启「此网站自动翻译」，或在设置页开启全站外文自动翻译并配置排除域名。
- **支持语言**：简体中文、繁體中文、English、日本語、한국어、Français、Deutsch、Español。
- **自定义风格与规则**：可在设置页补充翻译风格要求（如保留术语、偏口语化），也可在高级选项里为特定网站编写自定义 JSON 规则。
- **隐私控制**：自动翻译默认关闭。启用后，匹配网页的段落可能包含邮件或私人消息，请配置排除域名。排除列表只控制自动翻译，手动开启仍会发送内容。高级选项可清空译文缓存。

浏览器内置页面、扩展商店页面不支持翻译；封闭 Shadow DOM、跨域 iframe 和 PDF 不在当前支持范围。站点结构变化可能影响专门规则。快捷键可在 `chrome://extensions/shortcuts` 中调整。

## 卸载与数据删除

在扩展管理页移除 GoooSlate 即可卸载。密钥存储未由扩展额外加密；清空缓存不会删除密钥。删除某个密钥时，切换到对应 Base URL，清空 API Key 并保存。卸载和清空本地数据不会删除服务商已收到的数据或撤销密钥，必要时请在服务商控制台操作。详见[隐私政策](./PRIVACY.md)。

<details>
<summary>开发与测试命令</summary>

```bash
npm run watch       # 监听源码变更自动重建 dist/
npm run typecheck   # TypeScript 类型检查
npm test            # 运行单元测试
npm run icons       # 从 public/icons/icon.svg 重新生成图标
npm run check       # 类型检查与单元测试
npx playwright install chromium
npm run test:browser # 隔离 Chromium + 本地模拟 API，不使用真实密钥
npm run package     # 检查、构建、校验并生成 release/ ZIP 与 SHA-256
```

</details>

## 开源与发布

采用 [MIT 许可证](./LICENSE)。第三方声明见 [THIRD_PARTY_NOTICES.txt](./THIRD_PARTY_NOTICES.txt)。本项目为独立开发的非官方扩展，与所列服务商没有隶属或背书关系。

[贡献指南](./CONTRIBUTING.md) · [安全报告](./SECURITY.md) · [版本记录](./CHANGELOG.md) · [发布流程](./docs/RELEASING.md) · [商店文案与权限说明](./docs/STORE_LISTING.md)
