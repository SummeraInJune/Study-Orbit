# 第三方组件与许可汇总

- 版本：2026-11-13（AI 答疑移除后）
- 说明：正式引入依赖前再次核对上游 LICENSE 与实际版本；本文件不是法律意见。
- AI 答疑相关依赖、模型和方案已归档到 `../ai-qa-archive/`；当前应用不包含 AI 功能。

## 计划使用

| 组件/服务 | 用途 | 版本/来源 | 许可 | 备注 |
|---|---|---|---|---|
| Electron | 桌面壳 | `electron`（规划） | MIT | 运行时下载走镜像 |
| Vue 3 | 渲染层 | `vue`（规划） | MIT | — |
| Vite | 构建 | `vite`（规划） | MIT | — |
| frappe-gantt | 甘特图 | [frappe/gantt](https://github.com/frappe/gantt) 1.2.2 | MIT | 封装为 Vue 组件；src/frappe-gantt.css 为上游 CSS 副本，保留 MIT 声明 |
| frappe-gantt（备选） | 甘特图 | 同上 | MIT | 已选 |

## 已调研但不采用（仅记录）

| 组件 | 用途 | 许可 | 不采用原因 |
|---|---|---|---|
| tesseract.js | 本地 OCR | Apache-2.0 | 不部署本地 OCR；公式识别弱 |
| RapidOCR | 本地 OCR | Apache-2.0 | 需 Python/ONNX 环境 |
| Pix2Text | 公式/版面 OCR | MIT | 需 Python 环境 |
| LaTeX-OCR (pix2tex) | 公式 OCR | MIT | 需 Python 环境 |
| vis-timeline | 时间线 | NOASSERTION | 非专用甘特图，许可需核实 |
| gantt-elastic | 甘特图 | MIT | 体积/复杂度高于 frappe-gantt |

## 知识库许可

知识库不在本文件逐条复制；见 `docs/KNOWLEDGE_BASES.md`。许可不明（NOASSERTION）的仓库默认不下载；CC BY-NC 内容仅个人使用，不用于商业分发。
