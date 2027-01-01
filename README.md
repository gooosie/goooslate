<div align="center">
  <img src="./public/icons/icon.svg" alt="GoooSlate Logo" width="72" height="72" />
  <h1>GoooSlate</h1>
  <p><strong>轻量级双语网页与 YouTube 字幕翻译扩展 · 自带 API 直连</strong></p>
  <p>
    <strong>简体中文</strong> | <a href="./README.en.md">English</a>
  </p>
</div>

<p align="center">
  <img src="./docs/preview.png" alt="GoooSlate 双语对照翻译预览" width="100%" />
</p>

GoooSlate 是一款轻量、干净的双语翻译浏览器扩展。接入你自己的大模型 API 或本地部署的模型即可使用，支持网页双语阅读与 YouTube 双语字幕，无账号、无中转、无广告。

## 特性

- **自带 API 直连**：支持 OpenAI / Anthropic 兼容协议，自由接入云端接口、中转站或本地部署的模型。
- **双语网页阅读**：支持双语对照、仅译文、仅原文切换与 4 种译文样式，自适应深浅色模式，自动跳过代码块与输入框。
- **YouTube 双语字幕**：桌面版视频页支持双语或仅译文字幕，跟随拖动、倍速与全屏播放。
- **按需翻译与本地缓存**：优先翻译当前可视区域与播放进度，自动跳过目标语言，译文缓存在本地避免重复请求。
- **多语言与自定义**：支持中、英、日、韩、法、德、西等 8 种目标语言，可自定义翻译风格与站点规则。

<p align="center">
  <img src="./docs/store/youtube.png" alt="GoooSlate YouTube 双语字幕预览" width="100%" />
</p>

## 安装与使用

### 1. 加载扩展

从 [GitHub Releases](https://github.com/gooosie/goooslate/releases/latest) 下载压缩包并解压，或从源码构建（推荐 Node.js 24 LTS）：

```bash
npm ci
npm run build
```

打开 `chrome://extensions/` 或 `edge://extensions/`，开启 **开发者模式**，点击 **加载已解压的扩展程序** 并选择包含 `manifest.json` 的目录（源码构建时为 `dist`）。

**升级已解压的扩展**时，请保持开发者模式开启，用新版文件更新原加载目录，在扩展管理页点击 GoooSlate 的「重新加载」，再刷新已打开的网页。无需卸载旧版。

### 2. 配置 API

点击扩展图标进入 **设置**，选择接口协议并填写 `Base URL`、`模型名称` 和 `API Key`（本地接口可留空），点击 **测试连接** 后保存。

### 3. 日常使用

- **网页默认手动翻译**。使用弹窗中显示的快捷键（默认 `Alt+T`）、右键菜单或弹窗开关启动。想让 X 每次都自动翻译，在 `x.com` 打开弹窗并开启「此网站自动翻译」。全站自动翻译和排除域名可在设置页配置。
- 开启网页翻译后，点击弹窗顶部的站点规则名称可**重新扫描正文**。邮件、聊天和自定义规则只扫描指定范围。
- **YouTube 字幕**：在桌面版视频页打开扩展弹窗，选择「双语字幕」或「仅译文」；如需进入视频页自动开启，可在弹窗或设置页启用自动字幕（排除域名同样生效）。
- 如果未绑定，点击弹窗里的**设置快捷键**，在 GoooSlate 的「开启或关闭当前网页双语翻译」一行设置按键。也可以在 `chrome://extensions/shortcuts` 或 `edge://extensions/shortcuts` 修改。重新打开弹窗即可查看新按键。
- 在设置页「高级选项」中可**清空译文缓存**。

> 暂不支持浏览器内置页面、扩展商店页面、PDF，以及 YouTube 直播、Shorts 和无字幕视频。

<details>
<summary>开发与测试命令</summary>

```bash
npm run watch        # 监听源码变更自动重建 dist/
npm run check        # TypeScript 类型检查与单元测试
npm run icons        # 从 public/icons/icon.svg 重新生成图标
npx playwright install chromium
npm run test:browser # 运行浏览器端到端测试（本地模拟接口）
npm run package      # 校验、构建并打包 release/ ZIP 与 SHA-256
```

</details>

## 开源与文档

基于 [MIT 许可证](./LICENSE) 开源，第三方声明见 [THIRD_PARTY_NOTICES.txt](./THIRD_PARTY_NOTICES.txt)。

[隐私政策](./PRIVACY.md) · [版本记录](./CHANGELOG.md) · [贡献指南](./CONTRIBUTING.md) · [安全报告](./SECURITY.md) · [发布流程](./docs/RELEASING.md) · [商店文案](./docs/STORE_LISTING.md)
