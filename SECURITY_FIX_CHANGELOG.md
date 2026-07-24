# QuietShelf 0.1.8 审计修复说明

当前修复版本：`0.2.3`  
依据报告：`QuietShelf-0.1.8-security-audit.md`  
原始审计源码包 SHA-256：`6943E0F47E4E3DAC52EE23665367437AC5120442D62C2B05A9A1F4082BE273C9`

## 修复结论

审计报告中的 4 项高危问题（QS-01 至 QS-04）及 6 项中危问题（QS-05 至 QS-10）均已完成代码修复和回归。低危项 QS-11 已完成；QS-12 的源码隐私、CI、Fuses、SBOM、校验清单与测试覆盖已完成，只有需要外部开发者身份的 Windows/macOS 正式签名与公证仍待发布者购买证书后执行。

| ID | 状态 | 主要变化 |
|---|---|---|
| QS-01 | 已修复 | 密钥绑定 `(provider, endpoint.origin)`；服务商或 Origin 变化即失效；旧版无绑定密钥迁移时删除；增加显式删除密钥；自定义 Origin 由主进程原生对话框确认后才能输入新密钥。 |
| QS-02 | 已修复 | 所有 AI POST 使用 `redirect: 'error'`，任何 3xx 都不会转发正文或认证头。 |
| QS-03 | 已修复 | 所有 IPC 统一校验主窗口、主框架和受信 Origin；参数在主进程校验类型、长度和枚举；渲染器快照不再含绝对路径；“显示文件”只传书籍 ID。 |
| QS-04 | 已修复 | 全局及窗口启用 Chromium 沙箱；移除插件开关；生产界面从 `app://quietshelf` 加载；网页权限、设备权限和显示捕获默认拒绝。 |
| QS-05 | 已修复 | 90 秒计时覆盖 Fetch 与完整正文读取；正文按流计数并限制 2 MiB；声明长度和实际长度都检查。 |
| QS-06 | 已修复 | 生产 CSP 移除脚本 `unsafe-inline`、任意 HTTPS 和 localhost 连接；增加 `object-src/frame-src/base-uri/form-action 'none'`；富文本改为标签和属性白名单。 |
| QS-07 | 已修复 | PDF URL 改为高熵临时令牌；令牌绑定规范路径、根目录、文件身份和期限；仅允许 PDF、GET/HEAD 与单段 Range；打开文件后再次核对身份。 |
| QS-08 | 已加固 | PDF 页数限制 5,000；画布单边、总像素、文本项、文字数量和预检查时间均有硬上限；继续只渲染当前页附近画布。 |
| QS-09 | 已修复 | 索引迁入独立 Electron Utility Process；窗口保持响应；支持可见进度、主动取消、120 秒超时、32 个根目录、单根目录 20,000 文件/50,000 项及全局 100,000 本上限。旧扫描可被新扫描安全替换。 |
| QS-10 | 已修复 | 运行日志限制 2 MiB、保留 3 份；渲染器诊断采用固定类型、每分钟预算和长度限制；URL 查询与本地路径脱敏。 |
| QS-11 | 已修复（平台边界保留） | 密钥可显式删除；敏感 JSON 原子写入并设置 `0600`，目录尝试设置 `0700`；Linux `basic_text` 后端拒绝持久化云密钥。Windows ACL 仍需最终安装包级验证。 |
| QS-12 | 部分完成（外部身份待办） | 移除作者邮箱和固定开发机路径；结构化资料库改为用户显式选择；加入 GitHub CI、Dependabot、源码凭据扫描、依赖审计、CycloneDX SBOM、逐文件 SHA-256 清单；生产包关闭 RunAsNode、NODE_OPTIONS、CLI 调试和 file 协议额外权限，并开启 Cookie 加密、ASAR 完整性与仅从 ASAR 加载。Windows 代码签名和 macOS notarization 仍需正式证书/开发者账号。 |

## 关键文件

- `electron/main/security.ts`：AI 信任绑定、端点校验、重定向/超时/限长策略、IPC Origin 判定、公开快照脱敏。
- `electron/main/file-access.ts`：PDF 令牌、规范路径、根目录和文件身份授权。
- `electron/main/index.ts`：受信 IPC 包装、沙箱与权限策略、`app://`/`qread://` 协议、日志轮转、敏感配置原子写入。
- `electron/main/index-worker.ts`、`electron/main/indexer.ts`：后台索引进程、进度/取消协议、显式书库配置和扫描上限。
- `public/preload.cjs`、`src/global.d.ts`：缩减为业务动作，不再暴露任意路径操作。
- `src/App.tsx`：自定义 AI 接收方确认、密钥绑定状态和删除入口。
- `src/components/Reader.tsx`：严格 HTML/Markdown 白名单，不向页面公开绝对路径。
- `src/components/PdfReader.tsx`：PDF 页数、画布、文本和检查时间上限。
- `vite.config.ts`、`index.html`：生产/开发分离 CSP。
- `test/security.test.ts`、`test/file-access.test.ts`、`test/indexer.test.ts`、`test/e2e/desktop.pw.ts`：安全与后台索引回归。
- `.github/workflows/ci.yml`、`scripts/scan-source-secrets.mjs`：持续集成、依赖审计、凭据扫描和最终包自检。

## 回归测试覆盖

安全测试直接覆盖以下反例：

1. OpenAI 密钥切换 Claude 后必须失效。
2. 同服务商同 Origin 只改路径时密钥保留。
3. 同服务商改为另一 Origin 时密钥失效。
4. 自定义 Origin 未经原生确认不能绑定密钥。
5. 旧版无绑定密钥不能被发送，并在迁移时删除。
6. 显式删除后序列化配置不含 `encryptedKey`。
7. 跨域 307 的目标服务器没有收到 POST。
8. 响应头先到、正文延迟时仍会超时。
9. 声明或实际正文超过字节上限时拒绝。
10. 子框架、其他窗口和未知 Origin 的 IPC 判定拒绝。
11. `app://` 路径穿越拒绝。
12. 公开书库快照不含绝对路径和内部来源记录。
13. PDF 令牌不含路径、仅允许授权根目录、文件变化后失效、非 PDF 拒绝。
14. 真实 Electron 窗口从 `app://` 启动、沙箱开启、Node 集成关闭、权限为 denied、PDF URL 为不透明令牌。
15. 未配置书库时不会扫描任何机器专用目录；只有显式目录会进入索引。
16. 刷新时真实 Utility Process 存在，窗口仍可导航，取消后可恢复。
17. 最终打包程序在关闭 CLI 调试后仍能完成应用内自检，并验证沙箱、CSP、后台索引和单实例恢复。

0.2.1 的实际命令和最终结果记录在交付目录旁的 `QuietShelf-0.2.1-regression-evidence` 中；0.2.2 的 AI 交互回归记录在 `QuietShelf-0.2.2-regression-evidence` 中；0.2.3 的 TXT 排版与完整回归记录在 `QuietShelf-0.2.3-reading-layout-evidence` 中。

## 0.2.1 稳定性修复

- 修复阅读状态合并顺序：每次打开或更新进度都使用本次访问时间和当前书目元数据，旧记录不能覆盖 `updatedAt`、书籍 ID、书名、作者或格式。
- PDF 的尺寸观察、初始页码、自动滑动和自动翻页统一在用户确认打开后启动；保存为自动阅读模式后重新打开会真实恢复，确认窗口停留期间不会后台翻页。
- 笔记、个人书籍信息和画笔现在检查浏览器存储写入结果；失败时显示明确红色提示，不再把未落盘内容标成“已自动保存”。
- 构建链显式锁定 `fast-uri@3.1.4`，修复 `GHSA-v2hh-gcrm-f6hx / CVE-2026-16221`；`npm audit --audit-level=moderate` 为 0 漏洞。
- 新增阅读状态单元测试和自包含 Electron 阅读回归，覆盖旧时间戳、身份字段保护、存储失败提示、PDF 确认后自动滑动及自动翻页。

## 兼容性说明

- 离线阅读、搜索、笔记、主题、TXT/Markdown/HTML/PDF 阅读路径保持不变。
- 由于渲染器不再获得绝对路径，详情页只显示“在文件夹中显示”动作，不再展示路径文字。
- 升级后旧版未绑定 Origin 的密钥会被安全删除，用户需重新输入一次。这是有意的安全迁移。
- 自定义 AI 域名首次使用会多一次主进程确认；官方预设和本机回环地址无需额外确认。
- 任意 AI 3xx 响应现在都会失败，不再自动跳转。
- 0.2.0 首次启动不再自动扫描固定磁盘；请在设置中添加普通书库，或显式选择可选结构化资料库。
- 0.2.1 不改变现有书库、笔记和阅读进度的数据格式，可直接沿用 0.2.0 用户数据。
- 0.2.3 仅增加 TXT 显示偏好；不改变原书、书库、笔记、AI 密钥或 PDF 状态的数据格式。旧默认字号和行距会迁移到新的舒适默认，用户已经主动设置的其他数值保留。
- 旧版 schema 4 索引只用于迁移曾经配置过的结构化根目录，不会扩大扫描范围。

## 发布身份边界

当前源码与本地构建适合自用、代码审阅和继续开发。未签名程序放到 GitHub 作为源码没有问题，但不应把未签名 EXE 描述为“已验证发布者”的正式安装包。获得 Windows 代码签名证书（以及发布 macOS 时的 Apple Developer 身份）后，应重新生成安装器、签名并复核最终哈希。
