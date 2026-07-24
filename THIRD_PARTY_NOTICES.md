# Third-party notices

本项目的 npm 锁文件固定了实际依赖版本。以下是直接采用或明确研究过的主要上游。

| 项目 | 来源 | 许可证 | 本项目中的范围 |
|---|---|---|---|
| electron-vite-react | https://github.com/electron-vite/electron-vite-react | MIT | 初始工程模板，已重写主界面和主进程业务 |
| Electron | https://github.com/electron/electron | MIT | 桌面窗口与安全 IPC |
| React | https://github.com/facebook/react | MIT | UI 运行时 |
| PDF.js | https://github.com/mozilla/pdf.js | Apache-2.0 | 离线 PDF 解析和画布渲染 |
| Lucide | https://github.com/lucide-icons/lucide | ISC | 本地图标组件 |
| Marked | https://github.com/markedjs/marked | MIT | Markdown 解析 |
| DOMPurify | https://github.com/cure53/DOMPurify | MPL-2.0 / Apache-2.0 | HTML/Markdown 输出净化 |
| csv-parse | https://github.com/adaltas/node-csv | MIT | CSV 登记表读取 |

仅作为产品研究、未复制代码：

- Koodo Reader：https://github.com/koodo-reader/koodo-reader ，AGPL-3.0。
- Foliate：https://github.com/johnfactotum/foliate ，GPL-3.0。
- Codex Dream Skin：https://github.com/Fei-Away/Codex-Dream-Skin ，MIT；未使用其人物图片、主题素材或注入机制。
- Excalidraw：https://github.com/excalidraw/excalidraw ，MIT；当前只保留后续替换画布的接口，尚未打包该组件。

应用运行时不会从上述网站、CDN 或字体服务加载资源。

