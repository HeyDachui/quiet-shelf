# 栖读 0.2.3：TXT 阅读排版稳定候选完整源码包说明

本包由 0.1.8 审计基线持续修复而来，以已持续使用稳定的 0.2.2 为基线完善 TXT 阅读排版，是可复建、可代码审计的 0.2.3 本地稳定候选完整源码交付。它不含用户书籍、结构化资料库原始内容、运行偏好、API 密钥或任何网络凭据。历史安全修复见 `SECURITY_FIX_CHANGELOG.md`，本轮变化见 `CHANGELOG_0.2.3.md`。

## 包含内容

- `src/`：React 阅读器、书房、笔记、画笔、主题和本地状态代码。
- `electron/` 与 `public/preload.cjs`：Electron 主进程、本地索引、受限 IPC 和预加载桥接。
- `public/pdfjs/wasm/`：PDF.js 离线 JBIG2 / OpenJPEG / 色彩解码资源及其许可证；缺少它们会使部分 PDF 不能离线打开。
- `scripts/` 与 `test/`：安全边界单元测试，以及打包版和真实馆藏的回归、稳定性、PDF、AI 焦点、窄窗口与单实例检查。
- `.github/`：GitHub CI 与 Dependabot 配置；CI 执行锁文件安装、类型检查、单元/桌面测试、依赖审计、凭据扫描、Windows 打包、Fuse 读取及最终包自检。
- `package.json`、`package-lock.json`、`vite.config.ts`、`electron-builder.json`、`playwright.config.ts`、`vitest.config.ts`、TypeScript 配置和 `index.html`：完整构建配置。
- `build/`、`LICENSE`、`THIRD_PARTY_NOTICES.md`、`README.md`、`README.zh-CN.md`、`CHANGELOG_0.2.3.md` 与 `QA_INVENTORY.md`：图标、许可证、第三方来源、启动说明、变更和验收记录。

## 有意排除

- `node_modules/`：可由锁定文件重建的第三方依赖。
- `dist/`、`dist-electron/`、`release/`：可由源码生成的构建产物；独立可运行版本另行交付。
- `output/`、`test-results/`：自动化截图、临时报告和测试缓存。
- `sample-data/`：本地样例数据，不属于产品代码。
- `.git/`、`.vscode/`：版本历史和个人编辑器偏好。
- 已删除的模板动图、模板更新组件、示例代码与未引用图标：均不参与当前构建或测试。

## 复建与审计

```powershell
npm.cmd ci
npm.cmd run security:secrets
npm.cmd run typecheck
npm.cmd test
npm.cmd run test:e2e
npm.cmd run build:dir
node scripts\smoke-packaged.mjs
node scripts\qa-single-instance.mjs
```

构建不需要访问图书内容；测试中的 AI 错误恢复只使用不可用的 `127.0.0.1` 端口，不会发送书籍内容到外部服务。
