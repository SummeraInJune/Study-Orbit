# xxtassistant 上下文摘要（压缩/换窗口恢复入口）

- 整理日期：2026-12-02
- 改动/调试日期：2026-11-30、2026-12-01、2026-12-02
- 用途：上下文压缩或新会话恢复时先读本文件，再按链接读取专题文档
- 工作区：`<PROJECT_PATH>`
- 代码副本：`source/`
- 原始仓库：`<ORIGINAL_PROJECT_PATH>`（本次未修改）
- 当前状态（2026-12-11）：在 V4 基础上完成 V5 设置（课程/作业屏蔽、软件字号、组件独立字号、四模块有序布局）、主界面日历移位，以及客户区物理像素 DPI 边界代码与静态审查。逻辑测试 41/41、`npm run build`、`npm run build:native` 通过；隔离 fixture 验证 V4→V5/V1→V5 迁移、屏蔽组合与恢复、字号档位/跟随/重启恢复、窄窗可达性、模块添加/移除/拖动/空布局/顺序重启、日历顺序、V4 缩放与吸附。D2 系统缩放（多 DPI/跨屏/attached）全部待异机验证，本机未运行 DPI 专项。源码版本 0.2.1；0.2.1 自签名 NSIS 已构建、验签并在当前账户独立安装目录完成 P1–P6，交付与偏差见 `docs/WINDOWS_SELF_SIGNED_0.2.1_PACKAGING_REPORT_2026-12-11.md`；本机无独立 Windows 测试账户，D2 系统缩放待异机，历史 0.2.0 安装已恢复原状。V2/V3/V4、修复、打包与本次改动已本地提交 `47a6166`，未推送、未发布。
- 当前交付（2026-12-14）：学习帮 v0.2.2.0 已完成每日打卡、习惯养成（schema 4、主界面及组件两个可选模块，默认四模块不变）及星环图标更名。保留原 appId 和数据目录。基于 `3e4abb3` 导出干净源码并构建自签名安装包，逻辑测试 45/45、构建、验签及载荷比对通过。已从 0.2.1.1 原路径覆盖升级并验证启动及数据迁移；静默安装后首次启动修正自启动项。未做完整 UI 和本机 DPI 验收。见 `docs/WINDOWS_SELF_SIGNED_0.2.2.0_2026-12-14.md`。

## 0. 一句话

这是 Electron + Vue 3 + Vite 的“学习通作业规划助手”只读应用。当前 `source/` 已包含作业读取优化、甘特图、待办日历/管理页、自定义颜色、单一日常组件（天气/完整待办/学习任务时间线/自动轮播）、托盘与启动体验。V4 已通过 33/33 逻辑测试、构建、原生模块构建、V4 resize/吸附 fixture、V1/V2/V3 迁移和 V2 UI 回归；桌面层“Win+D 后可见”、8 方向缩放、12 DIP 边缘吸附已接入并观察到，真实物理鼠标/中文 IME/多 DPI/多显示器负坐标/Explorer 重启/安装包和真实登录启动同步仍需人工验收。

## 1. 项目边界（长期有效）

- 只读官方页面 DOM；不调用学习通内部 API。
- 不提交作业、不答题、不上传正文/图片/附件、不修改账号资料。
- 不绕过验证码、2FA、设备确认、证书固定或 `.jscx`。
- 真实登录必须由用户手动完成；agent 不处理账号密码、不读取/输出 Cookie 值。
- 不恢复已归档的 AI 答疑功能。
- 默认免费/本地数据原则不变；不要把真实课程名、作业标题、ID、URL、Cookie 值写入报告、提交或公开文档。
- 未经明确授权，不删除或覆盖 `assignment-assistant-store.json`，不做破坏性 git 操作。

## 2. 用户请求时间线（本次会话）

1. **按优化方案修改项目**：阅读 `ARCHITECTURE_HANDOFF.md`、`CONTEXT_SUMMARY.md`、`README.md` 和 `docs/OPTIMIZATION_PLAN.md`，在当前 `source/` 实施阶段 A/B 及 5.1/5.2/5.5。
2. **列出调试清单并调试**：完成语法、逻辑测试、构建、本地适配器模拟、Electron mock 集成；输出 `docs/DEBUG_REPORT_2026-11-30.md`。
3. **真实登录调试 + 清理**：用真实会话副本完成课程刷新和单课程两次同步；结束后删除真实 Cookie/缓存，保留作业 store；结果写入调试报告第 7 节。
4. **启动调试让用户真实使用 + 清理**：用真实 userData 启动开发版，用户手动登录并同步；应用关闭后后台任务自动清理 Cookie/缓存，结果写入调试报告第 8 节。
5. **整理交接与上下文**：生成 `docs/AGENT_HANDOFF_OPTIMIZATION.md`；本文件是压缩恢复入口。
6. **待办功能（2026-12-01）**：按 `docs/TODO_FEATURE_PLAN.md` 完成 schema 3、本地 CRUD、甘特页月历、日事项面板、待办管理页和测试；模拟 UI 验收通过。
7. **真实登录+待办联合会话（2026-12-01）**：用户手动登录后完成 23 次同步、32 条作业（complete 27/partial 4/empty 1，auth/page/error 0），创建 1 条待办；关闭应用后自动清理 Cookie/缓存并生成 `docs/DEBUG_REPORT_REAL_SESSION_2026-12-01.md`。监测到的 53 个 renderer exception 事件已通过异常诊断会话复现并定位为 frappe-gantt 对含冒号任务 ID 的无效 CSS 选择器；图表层改用安全 ID 后，真实数据条块全部悬停 0 异常。
8. **最终清理（2026-12-02）**：按用户要求删除当前应用 userData 整目录、旧版 `cx-web-readonly-assistant` 数据、`assignment-assistant-updater` 缓存、`%TEMP%` 下 `xxt-*` 调试文件和 `source/node_modules`/`source/dist`。现在无本地作业记录、无 Cookie/缓存、无依赖/构建产物；保留源码、测试、脚本、文档和图标资源。
9. **桌面组件开发（2026-12-02）**：按要求先建立本地 git 基线 `d94b641`，再完成 `docs/DESKTOP_WIDGETS_PLAN.md` 首版实现并提交 `3183c83`；后续修复和文档继续本地提交，不推送。验证使用隔离 fixture，结束后清理生产 userData 和 `%TEMP%` 测试数据。

## 3. 当前现场（重要）

- 代码：`source/` 已修改；工作区已初始化本地 git（`main`），基线 `d94b641`、桌面组件首版 `3183c83` 及后续提交；未添加 remote、未推送；原始仓库未同步、未覆盖。
- 测试：`node --test scripts/logic.test.mjs` 33/33 通过；`npm run build` 通过（41 modules，`dist/index.html` + `dist/widget.html`）；`npm run build:native` 通过；`source/node_modules`、`source/dist`、`source/native/desktop-host/build` 当前存在且被 `.gitignore` 忽略。
- 进程：无 Vite/Electron 运行；5181/9250-9253 已关闭。
- 数据：生产 userData `%APPDATA%\assignment-assistant` 仅保留 `assignment-assistant-store.json`（66,792 字节）以及 `Local State`、`Preferences`；Cookie、vault、Network/Partitions 与 Chromium 缓存已清理。`%TEMP%` 下 V2/V3/V4 测试 userData、截图、脚本和最终构建日志已清理。
- 登录：`auth-vault.json`、Cookies、Chromium 缓存均不存在；首次使用需用户手动重新登录（本地作业 store 保留）。
- 本地产物：源码、测试、脚本、文档、图标、`node_modules`、`dist` 和原生 `.node` 构建产物；`.node`/dist/node_modules 均被 git 忽略，未将真实数据写入仓库。
- 清理日志：无测试进程、无临时 debug fixture、无真实占位数据。

## 4. 已完成的代码改动

### 4.1 作业读取（阶段 A）

- `source/electron/adapters/auth.js`
  - 新增 `waitForJavaScript` 有界条件轮询。
  - `withHiddenPage` 支持 `timeoutMs`、`settleMs`、`label`，超时/加载失败带 `code`。
  - `checkLogin` 等待页面正文就绪，不再固定 1.5 秒。
- `source/electron/adapters/work-list.js`
  - 页签等待 12 秒；页面已就绪但无页签时 6 秒宽限。
  - iframe 等待 15 秒；列表 `.task-list` 条件等待 8 秒。
  - 返回 `stage` 和 `timings`（tab/frame/list/total），失败阶段可诊断。
- `source/electron/adapters/work-detail.js`
  - 时间字段等待 8 秒；正文容器稳定等待 6 秒；移除固定 3 秒。
  - 返回 `status`：`complete/partial/empty/auth-required/page-error`，以及 `elapsedMs`。
- `source/electron/work-time-sync.js`（新增）
  - 完整读取 24 小时刷新；失败/部分/无字段 24 小时冷却。
  - 2 路有界并发；登录失效 `stopQueue`；错误分类。
- `source/electron/main.js`
  - `works:sync` 使用冷却候选、并发、进度事件、尝试状态、`timings` 和匿名日志。
  - 新增 `works:read-time` 单条强制重试。
  - 登录窗口关闭后自动检查并加密保存 Cookie。
  - 新增仅用于调试的 `ASSIGNMENT_ASSISTANT_USER_DATA` userData 隔离入口。
- `source/electron/preload.js` / `source/src/lib/api.js`
  - 新增 `readWorkTime`、`onSyncProgress`、`onAuthChanged`。
- `source/electron/store.js`
  - 新增 `getAssignment`。
- `source/src/components/WorkListView.vue`
  - 首次无用户选择时自动全选同步范围；`syncScopeUserSet` 持久化，用户清空后不被重置。
  - 同步进度、完整/部分/未找到/失败/跳过冷却统计。
  - 每行“读取时间”按钮和时间读取失败/部分提示。
- `source/src/components/SettingsView.vue`
  - 接收登录关闭后的自动 Cookie 保存结果。
- 新增可选字段：`timeAttemptAt`、`timeAttemptStatus`、`timeAttemptError`；沿用 `timeReadAt`。
- 合并规则保持：空字段不覆盖已有时间；`answer-time > detail > list-title`。

### 4.2 甘特图（阶段 B）

- `source/src/lib/gantt-model.mjs`（新增）
  - 日期解析/格式化、周起点、半年起点、长期任务阈值、状态映射、周/半年 chart 构建、图例配置。
  - 图表任务 ID 安全化（真实 ID 的冒号会破坏 frappe 的 CSS 选择器），保留 `sourceId`；`GanttChart/GanttView` 点击回映射原始 ID。
  - `source/src/lib/assignment.js` 改为重导出，兼容原导入。
- `source/src/lib/gantt-view-config.js`（新增）
  - week/half-year 视图配置。
  - `scroll_to: "start"`、关闭 Today 按钮，规避 frappe 1.2.2 空表头崩溃。
- `source/src/components/GanttChart.vue`
  - 任务签名避免无关重建；ResizeObserver 经 rAF 合帧；保留精确条宽；移除遮挡首个日期的 sticky `current-upper`。
- `source/src/components/GanttView.vue`
  - 周/半年筛选、裁剪、状态映射全部走模型；组件只保留交互与展示。
- `source/src/styles.css`
  - 集中 `--gantt-*` tokens 并映射 frappe 上游变量。
  - 周末底色中性化；半年视图关闭日级周末高亮；任务标签对比度调整。
- `source/index.html`
  - 内联 favicon，消除开发期 404。

### 4.3 待办功能（2026-12-01）

- `electron/todo-utils.js`（新增）：严格本地日期、标题 120 / 备注 2000 Unicode 字符、完成状态布尔、`todo:` ID、稳定排序。
- `electron/store.js`：schema 2→3；`todos` 初始/读取/清空；`listTodos/addTodo/updateTodo/deleteTodo`；v2 兼容；只读高版本不写入。
- `electron/main.js` / `preload.js` / `src/lib/api.js`：`todos:list/add/update/delete` 与渲染层方法/fallback。
- `src/lib/todo.js`（新增）：日期键、35/42 格月历、过滤/分组/排序、表单校验、颜色默认值/预设/软色计算。
- `src/components/TodoEditor.vue`、`TodoDayPanel.vue`、`TodoCalendar.vue`、`TodosView.vue`（新增）：新增/编辑/完成/删除、日面板、月历、搜索/筛选/分组管理页；日期在页面头部之后、周工具栏/甘特之前；导航位于自添学习任务下方；每个待办支持 6 个预设色或自定义取色。
- `src/App.vue`：新增“待办”导航（作业甘特图、作业列表、自添学习任务、待办、设置）；`src/components/GanttView.vue`：日历挂在周工具栏/甘特之前；`src/styles.css`：日历/管理页/颜色/窄屏样式。
- 真实 store 未用于本功能测试；使用 `<TEMP>` 合成 fixture。

### 4.4 调试/测试资产

- `source/scripts/logic.test.mjs`：18 项测试（甘特边界、长期任务、状态、冷却、并发、store 合并/持久化、待办日期/月历/校验/过滤/迁移/CRUD、图表 ID 安全化）。
- `source/scripts/debug-adapters.js`：本地 HTTP 模拟课程页/iframe/列表；`npm run debug:adapters`。
- `source/scripts/debug-fixture.mjs`：固定 mock store（含待办）；`npm run debug:fixture`。
- `source/scripts/debug-electron-ui.mjs`：Electron/CDP mock 集成检查。
- `source/scripts/debug-todo-ui.mjs`：待办日历/管理页 Electron/CDP 验收。
- `source/scripts/debug-todo-color-ui.mjs`：待办排版顺序、导航顺序和自定义颜色 Electron/CDP 验收。
- `source/scripts/debug-exception-monitor.mjs`：保留异常堆栈的 CDP 诊断监测。
- `source/scripts/debug-real-login.mjs`：真实会话只读同步检查。
- `source/package.json` 脚本：`test:logic`、`debug:adapters`、`debug:fixture`。

## 5. 验证证据（摘要）

| 项目 | 结果 |
|---|---|
| 逻辑测试 | 28/28 通过（含桌面组件 settings/bounds/天气/建议/provider） |
| 构建 | 通过，40 modules；`dist/index.html` + `dist/widget.html`；vite preview 加载 0 exception |
| 条件等待 | 400ms DOM 在 515ms 返回；超时 607ms；整体超时 624ms |
| 适配器模拟列表 | 374ms；tab 4ms、frame 264ms、list 1ms；3 行取 2，truncated 1 |
| 无页签/登录页 | 无页签 6085ms 阶段 tab；登录页阶段 auth |
| Electron mock 集成 | 周图 5、半年 2、未知 1；4h/2h 条宽精确；范围 2/2 清空后持久化；0 console error |
| 真实登录 | 恢复 37 Cookie；23 门课程；刷新 906ms |
| 真实首次同步 | 6.45s；list 4.04s、detail 2.4s；complete 1/partial 2 |
| 真实二次同步 | 1.29s；候选 0、跳过冷却 3 |
| 交互会话 | 23 次同步、32 条作业；complete 27/partial 4/empty 1；auth/page/error 0 |
| 交互耗时 | 列表 1.1–6.4s；详情 0–10.9s；单次总 1.1–12.5s |
| 真实登录+待办会话 | 登录成功；23 次同步/32 条；待办 0→1；store 171875 字节 schema 3（后于 2026-12-02 删除）；53 个异常已定位修复（真实条块悬停 0 异常） |
| 待办功能 | Electron fixture：35 格月历、日面板、完成/新增/编辑/删除、搜索/筛选、跨月/相邻月、窄屏、Escape；0 console error |
| 待办排版/颜色 | 日历在周工具栏/甘特之前；导航“甘特/作业/自添/待办/设置”；6 预设 + 自定义色；日历/日面板/管理行同步；0 console error |
| 最终清理 | 2026-12-02 删除应用 userData、旧版数据、updater 缓存、临时文件；2026-12-02 桌面组件验证后再次清理 `%TEMP%\xxt-*` 与生产 userData |
| 桌面组件 fixture | 4 页面 0 exception；折叠 430→48→430；bounds 重启恢复；最小尺寸无溢出；空数据正常 |
| 桌面组件数据/天气 | 跨窗口 add todo/manual 同步；城市天气成功；合成定位成功；关闭定位清坐标与缓存；天气开关隔离 |
| Windows 生命周期 | close-to-hide 后进程存活；单实例第二进程退出并唤起主窗；`--autostart` 主窗隐藏、3 组件可见；dist preview 加载 |

详细证据和步骤见 `docs/DEBUG_REPORT_2026-11-30.md`。

## 6. 未验证/风险

- 多课程、多次同步的统计性 p50/p95。
- 大课程/弱网/站点限流下的并发压力；当前 3 条详情、2 路并发成功。
- 登录窗口关闭自动保存 Cookie 的真实链路（此前是恢复已有会话）。
- 真实页面 `empty/auth-required/page-error` 状态；真实数据完整视觉验收。
- 设置页恢复登录的网络流程。
- 工作区副本与原始仓库是否一致；同步前必须对比，不能整仓覆盖。
- 所有本地应用数据、Cookie、缓存已于 2026-12-02 清理；`node_modules`/`dist` 为当前开发验证重新生成，已被 git 忽略；首次使用仍需用户手动登录。
- 真实登录后的启动同步、安装包/卸载清理、托盘菜单视觉/键盘点击、真实弱网/限流尚未验证；开发模式不写系统开机启动项，打包后生效。
- 真实会话曾创建 1 条待办，但大量待办/长标题、真实窗口布局、跨午夜“今天/已过期”刷新仍未验收；53 个 renderer exception 已定位修复，不再作为未决风险。
- 待办功能其余范围（通知、提醒、重复规则、优先级、标签、时间段）仍属后续需求。

## 7. 文档与恢复顺序

1. **本文件**：`CONTEXT_SUMMARY.md`
2. 实施记录：`docs/OPTIMIZATION_PLAN.md`（第 9 节）
3. 待办功能方案与实施记录：`docs/TODO_FEATURE_PLAN.md`（第 10 节）
4. 调试/真实登录/清理：`docs/DEBUG_REPORT_2026-11-30.md`
5. 真实登录+待办联合会话：`docs/DEBUG_REPORT_REAL_SESSION_2026-12-01.md`
6. 桌面组件实施与调试：`docs/DESKTOP_WIDGETS_PLAN.md` 第 15 节、`docs/DESKTOP_WIDGETS_DEBUG_REPORT_2026-12-02.md`
7. 交接清单与完整提示词：`docs/AGENT_HANDOFF_OPTIMIZATION.md`
8. 项目 README：`source/README.md`
9. 历史架构说明：`docs/ARCHITECTURE_HANDOFF.md`（仅作背景；其中“当前状态/最新提交/待办”等已过时，以当前代码和上述报告为准）

## 8. 恢复命令

```bash
cd <PROJECT_PATH>
npm install --registry=https://registry.npmmirror.com
npm run test:logic
npm run build

# 本地适配器模拟
npm run debug:adapters

# Electron mock 集成
npm run debug:fixture
npm run dev:renderer
ASSIGNMENT_ASSISTANT_USER_DATA="<debug:fixture 输出的目录>" npx electron . --remote-debugging-port=9244 --disable-gpu
node scripts/debug-electron-ui.mjs

# 正常开发
npm run dev
```

真实页面验证：用户手动登录后再同步；结束后按调试报告第 7、8 节清理 Cookie/缓存。当前已无本地 store，首次运行会创建空库。

## 9. 给下一个 agent 的最短提示

```text
接手 <PROJECT_PATH>。先读 CONTEXT_SUMMARY.md、docs/TODO_FEATURE_PLAN.md、docs/OPTIMIZATION_PLAN.md、docs/DEBUG_REPORT_2026-11-30.md、docs/DEBUG_REPORT_REAL_SESSION_2026-12-01.md、docs/AGENT_HANDOFF_OPTIMIZATION.md。代码在 source/；工作区无 git、未提交；原仓库未同步。阶段 A/B、待办功能与 53 个 renderer exception 修复均已完成；2026-12-02 已删除所有本地数据、Cookie、缓存、node_modules 和 dist，只保留源码，测试 18/18（无依赖），运行前先 npm install 和 build。当前无本地 store，首次启动会新建空库并需用户手动登录。只读边界不变：不提交/答题/上传、不碰账号密码、不恢复 AI。不要重做已完成的阶段 A/B、待办功能或异常修复。完整提示词见 AGENT_HANDOFF_OPTIMIZATION.md 第 5 节。
```

## 10. 2026-12-02 桌面组件（最新）

- 方案：`docs/DESKTOP_WIDGETS_PLAN.md` 第 15 节实施记录；详细验证：`docs/DESKTOP_WIDGETS_DEBUG_REPORT_2026-12-02.md`。
- 功能：三个独立 frameless 组件（甘特/待办/日常），可启用/关闭、拖动、原生 resize、折叠、bounds 持久化、多屏修正；设置集中在“设置 → 桌面组件”。
- 主进程：单实例、托盘常驻、主窗口 close-to-hide、托盘“退出”显式退出、启动登录窗、登录后 single-flight 启动同步、首次课程范围全选。
- 天气：Open-Meteo 主进程代理 + 离线城市目录；缓存 15 分钟、6 小时过期；关闭定位清理精确位置与定位来源缓存；无需 API key。
- 建议：本地规则（天气/截止/待办）与未来 provider 审核门；首版只注册 `local-rule`，无模型 SDK/endpoint/密钥/设置。
- 关键新增：`source/electron/desktop-settings.js`、`widget-manager.js`、`startup.js`、`weather/`、`source/widget.html`、`src/widget-main.js`、`src/WidgetApp.vue`、`src/components/widgets/`、`src/widgets.css`、`src/lib/daily-suggestions.mjs`、`src/lib/suggestion-provider.js`、`components/DesktopWidgetSettings.vue`。
- 验证：`node --test scripts/logic.test.mjs` 28/28；`npm run build` 通过；隔离 fixture 验证 4 页面 0 exception、折叠 430→48→430、bounds 重启恢复、最小尺寸无溢出、空数据、跨窗口 CRUD、天气城市、合成定位、close-to-hide、单实例、autostart 隐藏主窗口、dist preview 加载。
- 未验证：真实登录后的启动同步、安装包/卸载清理、托盘菜单视觉/键盘点击、真实弱网/限流；开发模式不写系统开机启动项，打包后生效。

## 11. V2 单日常组件（2026-12-02，最新）

- 方案/记录：`docs/DESKTOP_WIDGETS_V2_PLAN.md`；证据：`docs/DESKTOP_WIDGETS_V2_DEBUG_REPORT_2026-12-02.md`。
- 三组件合并为一个 daily，内部完整待办 + 本周/30 天时间线 + 天气 + 自动轮播；独立 gantt/todo 窗口、设置卡片、托盘入口已删除。
- 设置 `settingsVersion:2`，V1 迁移 OR 合并、保留位置/折叠、启动/同步/课程、天气和轮播偏好，迁移提示一次且幂等。
- 新增 `native/desktop-host/`（Node-API Win32 桥）和 `electron/desktop-host.js`；`npm run build:native` 通过。桌面宿主挂载、坐标换算、状态/回退/重试已接入；Win+D 可见与迁移坐标 `(60,70)` 已观察。
- 验证：29/29 逻辑、构建、V2 UI fixture 2 个 renderer、跨窗口 CRUD、自动轮播、折叠、单开关设置、V1 迁移/偏好/幂等、close-to-hide、单实例、autostart 主窗隐藏。
- 未完成：真实中文输入法/候选、拖动/缩放、多 DPI/多屏、任务栏显示桌面按钮、Explorer 重启恢复、安装包/卸载、真实登录启动同步。自动化 `V` 因搜狗输入法组合态未上屏，不作为键盘失败结论。

## 12. V3→V4 缩放与吸附（2026-12-02，最新）

- 当前代码基线：`electron/desktop-settings.js` 的 `SETTINGS_VERSION=4`，daily 默认 460×720、范围 360×640–900×1200、折叠 48；`widget-manager` 已支持可变尺寸、实时 resize apply/最终 commit、display clamp/snap 和 host 恢复保留 live bounds。
- UI：单一 daily 组件，`DailyTodoPanel`/`DailyTimelinePanel` 各自内部滚动；待办常态只显示“＋新增待办”，编辑按需打开；根容器不滚动。主窗口导航“主界面”，甘特图作为模块副标题，左侧栏 sticky 固定不滚动。
- 验证：V4 逻辑测试 33/33，`npm run build` 与 `npm run build:native` 通过；隔离 fixture 验证 8 方向手柄、min/max、吸附、折叠/展开、重启恢复和内部列表滚动；生产 store 保留，Cookie/缓存清理后无测试进程。
- 已实施：`docs/DESKTOP_WIDGETS_RESIZE_SNAP_PLAN.md` 与 `docs/DESKTOP_WIDGETS_RESIZE_SNAP_DEBUG_REPORT_2026-12-02.md`。最低高度按实测调为 640（480 时列表不可操作）；真实物理鼠标、中文 IME、多 DPI/多屏、Explorer 重启、任务栏显示桌面和打包 native `.node` 尚未完成人工验收。
- 证据：`docs/DESKTOP_WIDGETS_RESIZE_SNAP_DEBUG_REPORT_2026-12-02.md`。约束：不覆盖现有 V3 修复；不碰业务数据；测试用临时 userData；真实物理鼠标/IME/多 DPI/Explorer/打包 native 尚未验收，不能写成全部通过。

## 13. 宿主误判重启与实时拖动吸附（2026-12-02，最新）

- 根因：原生挂载请求 `WorkerW`，Windows 在应用 `WS_CHILD` 后实际把父窗口变为 `Progman`；`State.hostValid` 只接受 `WorkerW`，导致每 12 秒误判宿主失效，`checkHost()` 反复 detach/attach，视觉上就是组件关闭后立即重启，并把 476×728 的窗口外框写回 store。
- 修复：直接使用 `Progman` 并在 attach 后采纳实际父窗口；原生 bounds 改为内容区 DIP 语义并处理 DPI；attach/detach 保留内容区；附加后重新应用 store 几何；daily 关闭 Electron 原生 resize，只保留渲染层手柄；恢复路径使用 store 宽高，避免尺寸漂移。
- 拖动：标题栏从 `-webkit-app-region: drag` 改为 Pointer Events 自定义拖动，新增 `widgets:move` / `moveBounds`，每帧 clamp + 12 DIP 吸附（松手统一提交），折叠高度保持 48。
- 验证：33/33 逻辑、build、native build；隔离 fixture 5 次宿主检查 0 次恢复；实时移动 2095→2100、5→0；CDP 鼠标拖动 +80/+40 生效；折叠/展开、关闭/开启桌面适配均保持 460×720；重启恢复 500×300；`debug-v4-resize.mjs` 与 `debug-v4-drag-snap.mjs` 通过。
- 未验证：真实物理鼠标手感、中文 IME、多 DPI/多屏负坐标、Explorer 重启、任务栏显示桌面、打包 native `.node`。证据：`docs/DESKTOP_WIDGETS_HOST_DRAG_FIX_2026-12-02.md`。

## 14. Windows NSIS 安装包 0.2.0（2026-12-02，最新）

- 按 `docs/WINDOWS_INSTALLER_PACKAGING_PLAN.md` 接入 electron-builder 26.18.1；`source/package.json` 增加 productName/author、`build` 配置、`pack:dir`/`dist:win`/`dist:win:selfsigned` 脚本和 `electron-builder.selfsigned.cjs`；`vue`/`frappe-gantt` 移到 devDependencies（Vite 已 bundle，主进程不 require），`app.asar` 从 17MB 降到 1.8MB。
- 版本已更新为 0.2.0。产物：`source/release/assignment-assistant-Setup-0.2.0-x64.exe`，123,018,768 字节；SHA-256 `9efb4d0596f0d3a456c2fda19119920b7061f22a1a27301a894346ed81199cc6`；`SHA256SUMS.txt` 已生成。已用本机自签名证书签名（`CN=xxtassistant-selfsigned`，仅本机信任）。
- 内容：asar 仅含 electron/**、dist/**、图标、package.json（35 文件），无 scripts/node_modules/store/vault/Cookie；native 在 `resources/native/desktop_host.node`（x64，141,824 字节），THIRD_PARTY.md 在安装根目录。
- 验收：静默安装到临时目录 exit 0；桌面/开始菜单快捷方式目标与图标正确；安装版从 app.asar 加载，native `attached`，隔离 fixture 下 resize/drag 脚本通过；`--autostart` 无可见主窗口且日常组件可见；静默卸载 exit 0，目录/快捷方式/注册表项移除，测试 userData 保留，生产 store 66,792 字节未变；签名后重新静默安装/卸载 exit 0，安装后的主程序和卸载器签名均 Valid。
- 偏差：本机 GitHub 下载 Electron 超时，使用 npm 缓存 zip 解压到 `.cache/electron-dist` 并通过 `-c.electronDist` 打包；`npm run pack:dir`/标准 `dist:win` 的在线下载路径未成功。未验证：安装向导逐页交互、取消桌面快捷方式勾选、真实登录/同步、覆盖升级、登录项注册表、多 DPI/IME、受信任 CA 签名。
- 证据：`docs/WINDOWS_INSTALLER_PACKAGING_REPORT_2026-12-02.md`、`docs/CODE_SIGNING_SELF_SIGNED_2026-12-03.md`。

## 15. 课程/作业屏蔽、字号、模块与 DPI 代码（2026-12-11，最新）

- 方案/记录：`docs/WIDGET_AND_DISPLAY_PREFERENCES_PLAN.md`、`docs/WIDGET_AND_DISPLAY_PREFERENCES_REPORT_2026-12-11.md`。
- 设置：`desktopWidgets.settingsVersion=5`；新增 `view.modules`（有序，显式 `[]` 保留）、`view.fontPercentOverride`；顶层 `settings.visibility`（隐藏课程/作业 ID）、`settings.appearance.fontPercent`（80–150，10% 档）。业务库仍 schema 3。V1–V4 迁移保留位置/尺寸/折叠/范围/桌面适配，V4 无合并通知。
- 屏蔽：`electron/visibility.js` 统一过滤；新增 `courses:list-visible`、`assignments:list-visible`、`visibility:get-catalog`、`visibility:set-item`。作业列表拆分浏览/同步课程，课程选择回退不触发同步补选；作业行与课程旁可屏蔽，作业页顶部常驻“课程屏蔽”弹层（全部课程可搜索、逐项屏蔽/恢复）；设置页新增可搜索双清单、仅看已屏蔽、逐项恢复；甘特/组件时间线/今日提示共用可见集合；原始同步、正文缓存、待办不受影响。
- 字号：设置页“外观”档位与恢复 100%；`styles.css`/`widgets.css` 字号转 rem，`App.vue`/`WidgetApp.vue` 只设一次根字号。组件标题栏 A−/A+、当前百分比、跟随；独立覆盖 80–150；连续点按串行、旧回包不覆盖；重启恢复。
- 模块：`WidgetDaily` 按 `weather/suggestions/todo/timeline` 有序渲染；工具区添加/编辑；空布局保存；添加候选、去重、拖动、Escape/取消还原、键盘上下移、移除前未保存确认；模块数据来源独立，仅留提示仍可用；`widgets:change-module` 主进程校验，`update-view` 不再接受 modules。
- 日历：`GanttView` 顺序改为周图/图例 → 长期图 → 待办日历 → 时间未知；`debug-todo-color-ui` 断言同步更新。
- DPI：原生契约 v2 读写客户区屏幕物理像素（`apiVersion=2`/`boundsUnits=screen-physical-client`），旧 `.node` 自动回退；`widget-manager` 仅在一处用 `screenToDipRect(null)/dipToScreenRect(null)` 转换，管理器/持久化全程 DIP；选屏先按保存位置最大交集，再按目标屏 workArea 限尺寸；有效最小尺寸统一创建/应用/折叠/恢复；显示变化 120ms 合并；自动修正不持久化，临时受限尺寸不覆盖偏好；标题栏/八向缩放在 `devicePixelRatio` 变化时重建指针基准。
- 验证：`npm run test:logic` 41/41；`npm run build` 45 modules；`npm run build:native` 通过并核对新导出；`debug-v2-ui`、`debug-todo-color-ui`、`debug-v5-features`、`debug-v4-resize`、`debug-v4-drag-snap`、`debug-v2-migration`（V1）通过；重启验证空布局、屏蔽、120%/130% 字号、模块顺序。全部使用 `%TEMP%\xxt-electron-debug` 隔离 userData，普通界面验证关闭桌面适配；结束清理进程/临时目录，生产 userData 未触碰。
- 未验证：D2 系统缩放全部（100/125/150/200%、混合 DPI、负坐标、热拔插、attached/fallback、折叠/重启/宿主重挂）待异机；原生 attached 路径仅静态审查；打包版需重新构建 native/安装包；真实物理鼠标、IME、Explorer 重启、任务栏显示桌面沿用未验项。
