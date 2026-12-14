# 学习通作业规划助手

- 状态：当前工作区副本已增加作业读取优化、甘特封装/主题统一、待办日历与管理页、单一日常组件/托盘/启动体验/天气与本地建议；V3 固定尺寸/启动修复、V4 可缩放/边缘吸附、宿主误判重启修复与拖动实时吸附已加入；Windows x64 NSIS 安装包 0.2.0 已生成并完成隔离安装验收（本机自签名，仅本地信任）；真实登录、升级、受信任 CA 签名与多 DPI/真实输入仍为部分验收
- 位置：当前工作区 `<PROJECT_PATH>`；原始仓库 `<ORIGINAL_PROJECT_PATH>`
- AI 归档：`../ai-qa-archive/`（相关代码、集成文件和开发方案）

## 定位

从课程页读取作业列表与开始/截止时间 → 甘特图展示 → 点入作业读取文本/图片/附件 → 本地内容查看与整理；另提供本地单日待办日历和管理页。

- 不包含通知/收件箱/消息功能（与 `delivery-workspace/web-assistant` 分离）。
- 不提交、不上传作业；不修改账密/手机号。
- 待办只保存在本机，不进入作业甘特图，不触发学习通同步。

## 文档

- [docs/DEV_PLAN.md](docs/DEV_PLAN.md) — 分步开发实施方案（v1.1，用户已通过）
- [docs/ARCHITECTURE_HANDOFF.md](docs/ARCHITECTURE_HANDOFF.md) — 完整架构、依赖、工具、问题与开发交接（给后续 agent）
- [docs/KNOWLEDGE_BASES.md](docs/KNOWLEDGE_BASES.md) — 知识库候选清单（P0 初版，未下载）
- [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md) — 第三方组件许可汇总
- [docs/VERIFICATION.md](docs/VERIFICATION.md) — 分阶段验证记录
- [docs/P2_ADDENDUM.md](docs/P2_ADDENDUM.md) — 手动学习任务与甘特图跳转补充方案（A1-A6 已确认，P5 拆 P5.1-P5.3）
- [docs/P4_WEEK_GANTT_ADDENDUM.md](docs/P4_WEEK_GANTT_ADDENDUM.md) — 周分页甘特图与读取上限/优先级补充方案（L1-L3/W1-W4 已确认，P4.1/P5.1）
- [../docs/TODO_FEATURE_PLAN.md](../docs/TODO_FEATURE_PLAN.md) — 待办日历与管理页方案/实施记录
- [../docs/DESKTOP_WIDGETS_PLAN.md](../docs/DESKTOP_WIDGETS_PLAN.md) — 桌面组件、托盘、启动体验、天气与本地建议方案/实施记录
- [../docs/DESKTOP_WIDGETS_DEBUG_REPORT_2026-12-02.md](../docs/DESKTOP_WIDGETS_DEBUG_REPORT_2026-12-02.md) — V1 三组件实施与调试证据
- [../docs/DESKTOP_WIDGETS_V2_PLAN.md](../docs/DESKTOP_WIDGETS_V2_PLAN.md) — V2 单日常组件与 Windows 桌面适配方案/实施记录
- [../docs/DESKTOP_WIDGETS_V2_DEBUG_REPORT_2026-12-02.md](../docs/DESKTOP_WIDGETS_V2_DEBUG_REPORT_2026-12-02.md) — V2 合并、迁移与桌面 P0 证据/未验证项
- [../docs/DESKTOP_WIDGETS_RESIZE_SNAP_DEBUG_REPORT_2026-12-02.md](../docs/DESKTOP_WIDGETS_RESIZE_SNAP_DEBUG_REPORT_2026-12-02.md) — V4 缩放、吸附与布局证据/未验证项
- [../docs/DESKTOP_WIDGETS_HOST_DRAG_FIX_2026-12-02.md](../docs/DESKTOP_WIDGETS_HOST_DRAG_FIX_2026-12-02.md) — 宿主误判导致 12 秒重启的根因、修复与拖动实时吸附证据
- [../docs/WINDOWS_INSTALLER_PACKAGING_REPORT_2026-12-02.md](../docs/WINDOWS_INSTALLER_PACKAGING_REPORT_2026-12-02.md) — Windows NSIS 安装包产物、校验值、安装/卸载验收与未验证项
- [../docs/CODE_SIGNING_SELF_SIGNED_2026-12-03.md](../docs/CODE_SIGNING_SELF_SIGNED_2026-12-03.md) — 本机自签名证书、签名覆盖范围与移除方法
- [../docs/DEBUG_REPORT_2026-11-30.md](../docs/DEBUG_REPORT_2026-11-30.md) — 优化、真实登录、待办验收与清理记录
- AI 相关方案：已归档到 `../ai-qa-archive/docs/`
- 决策与选型依据：`../delivery-workspace/docs/ASSIGNMENT_ASSISTANT_PLAN.md`
- 上下文压缩恢复入口：`../CONTEXT_SUMMARY.md`（先读本文件，再按链接读取专题）

## 关键默认

- 端口 5181；Electron + Vue 3 + Vite。
- 登录：官方扫码/账密；Cookie 加密自动恢复；账密保存默认关闭。
- 甘特图：frappe-gantt（MIT）。
- 待办：本地单日事项，schema 3，支持完成状态和自定义颜色；日历在甘特上方，管理页在自添任务下方；不进入作业甘特图，不触发学习通同步。
- 桌面组件：只创建一个日常组件，内含天气、完整待办、本周/30 天学习任务时间线和自动轮播；可拖动、折叠、原生 resize；托盘常驻，关闭主窗口只隐藏；默认开机自启动且启动不显示主窗口，托盘“退出”才结束。
- 桌面层适配：Windows 上使用自有 Node-API 桥把日常组件挂到桌面宿主，目标为 Win+D/显示桌面后仍可见；原生模块用 `npm run build:native` 构建。中文 IME、拖动缩放、多 DPI、Explorer 重启和安装包仍未完成完整验收。
- 天气：Open-Meteo（无需 API key）+ 离线城市目录；定位坐标仅发天气服务，关闭定位清理精确位置；天气失败不影响任务/待办。
- 日常提示：首版本地确定性规则；未来 provider 候选必须用户审核批准后才能进入轮播；没有模型 SDK/API/密钥/设置。
- 当前不调用任何外部 AI 模型；AI 代码和模型配置见归档说明。
- v0.2.0 不包含知识库、通知、收件箱或消息功能。
- 数据同步：云端作业本地存储并记录，定期更新、不重复拉取；甘特图按完成状态着色并在界面说明。
