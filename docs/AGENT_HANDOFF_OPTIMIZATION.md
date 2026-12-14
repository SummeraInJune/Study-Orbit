# 优化改动交接（2026-11-30，2026-12-01 更新）

- 整理日期：2026-12-01
- 用途：给接手 agent 的进度快照、变更清单、验证证据和可直接粘贴的提示词
- 工作区：`<PROJECT_PATH>`
- 代码副本：`source/`
- 压缩恢复入口：`../CONTEXT_SUMMARY.md`
- 原始仓库：`<ORIGINAL_PROJECT_PATH>`（本次未修改；两边是否一致需另行核对）
- 版本状态：工作区没有 `.git`；未提交、未推送、未发布

## 1. 当前现场

- 代码已完成优化方案阶段 A、阶段 B、5.1/5.2/5.5 配套改动，以及待办日历/管理页功能（schema 3）。
- `npm run test:logic`：清理后无依赖运行 18/18 通过；清理前 `npm run build` 通过（30 modules，CSS 30.80 kB，JS 196.18 kB）。当前 `node_modules`/`dist` 已删除，重建前需 `npm install`。
- 无头 Chrome + 模拟数据、Electron 隔离集成、真实登录只读同步、一次交互使用、待办 fixture 页面验收均通过；待办日历已在甘特上方，管理页导航在自添任务下方，每条待办支持自定义颜色。
- 2026-12-01 真实登录+待办联合会话：登录成功，23 次同步/32 条作业，待办 0→1；监测到的 53 个 renderer exception 事件已定位为 frappe-gantt 对含冒号任务 ID 的无效 CSS 选择器，并已改用安全图表 ID 修复；真实数据条块悬停 0 异常。
- 2026-12-02 最终清理：当前应用 userData、旧版 `cx-web-readonly-assistant` 数据、`assignment-assistant-updater` 缓存、`%TEMP%` 调试文件、`source/node_modules` 与 `source/dist` 全部删除。现在无本地作业记录、无 Cookie/缓存、无依赖/构建产物，仅保留源码、测试、脚本、文档和图标。

## 2. 关键变更

### 2.1 作业读取（阶段 A）

- `electron/adapters/auth.js`：新增 `waitForJavaScript`；`withHiddenPage` 支持整体超时、`settleMs`、失败分类（`timeout`/`load-failed`）；`checkLogin` 等待页面正文就绪。
- `electron/adapters/work-list.js`：页签等待 12s（已就绪无页签 6s 宽限）、iframe 15s、列表 8s 条件轮询；返回 `stage` 和 `timings`（tab/frame/list/total）。
- `electron/adapters/work-detail.js`：时间字段条件等待 8s、正文容器稳定等待 6s；返回 `status`（complete/partial/empty/auth-required/page-error）和 `elapsedMs`，不再固定 3 秒。
- `electron/work-time-sync.js`（新增）：24h 刷新/冷却、`shouldReadWorkTime`、`classifyTimeError`、2 路 `runWithConcurrency`（登录失效 `stopQueue`）。
- `electron/main.js`：`works:sync` 使用冷却候选、并发、进度事件、尝试状态字段和 `timings` 日志；新增 `works:read-time` 单条强制重试；登录窗口关闭自动检查并保存 Cookie；新增仅用于调试的 `ASSIGNMENT_ASSISTANT_USER_DATA` 隔离入口。
- `electron/preload.js` / `src/lib/api.js`：新增 `readWorkTime`、`onSyncProgress`、`onAuthChanged`。
- `electron/store.js`：新增 `getAssignment`。
- `src/components/WorkListView.vue`：首次无用户选择时自动全选同步范围并持久化 `syncScopeUserSet`；同步进度、完整/部分/未找到/失败/跳过冷却统计；每行“读取时间”和时间失败提示。
- `src/components/SettingsView.vue`：接收登录关闭后的自动 Cookie 保存结果。
- 新增可选字段：`timeAttemptAt`、`timeAttemptStatus`、`timeAttemptError`；沿用 `timeReadAt`。

### 2.2 甘特图（阶段 B）

- `src/lib/gantt-model.mjs`（新增）：日期、长期任务、状态映射、周/半年构建、图例配置；`src/lib/assignment.js` 改为重导出。
- `src/lib/gantt-view-config.js`（新增）：week/half-year 视图配置；`scroll_to: "start"`、关闭 Today 按钮，规避 frappe 空表头崩溃。
- `src/components/GanttChart.vue`：任务签名避免无关重建；ResizeObserver 经 rAF 合帧；保留精确条宽；移除遮挡首个日期的 sticky `current-upper`。
- `src/components/GanttView.vue`：筛选/裁剪/映射全部走模型，组件只保留交互与展示。
- `src/styles.css`：集中 `--gantt-*` tokens 并映射 frappe 上游变量；周末底色中性化，半年视图关闭日级周末高亮；任务标签对比度调整。
- `index.html`：内联 favicon，消除开发期 404。

### 2.3 待办功能（2026-12-01）

- `electron/todo-utils.js`（新增）：严格本地日期、标题 120 / 备注 2000 Unicode 字符、完成状态布尔、`todo:` ID、稳定排序。
- `electron/store.js`：schema 2→3；todos 初始/读取/`clearAll`；`listTodos/addTodo/updateTodo/deleteTodo`；v2 兼容；只读高版本不写入。
- `electron/main.js` / `preload.js` / `src/lib/api.js`：`todos:list/add/update/delete` 与渲染层方法/fallback。
- `src/lib/todo.js`（新增）：日期键、35/42 格月历、过滤/分组/排序、表单校验、颜色默认/预设/软色。
- `src/components/TodoEditor.vue`、`TodoDayPanel.vue`、`TodoCalendar.vue`、`TodosView.vue`（新增）；`App.vue` 导航顺序为甘特、作业列表、自添、待办、设置；`GanttView.vue` 日历在周工具栏/甘特之前；`styles.css` 增加日历/管理页/颜色/窄屏样式。
- 每条待办支持 `color`（`#RRGGBB`，默认 `#8fb7ff`）；旧记录无 color 时按默认色显示，编辑保存后写入。
- 数据测试只使用临时 fixture；真实 store 未用于本功能测试。

### 2.4 调试/测试资产

- `scripts/logic.test.mjs`：17 项逻辑测试（甘特边界、长期任务、状态、冷却、并发、store 合并/持久化、待办日期/月历/校验/过滤/迁移/CRUD）。
- `scripts/debug-adapters.js`：本地 HTTP 模拟课程页/iframe/列表，驱动真实适配器；`npm run debug:adapters`。
- `scripts/debug-fixture.mjs`：生成固定 mock store（含待办）；`npm run debug:fixture`。
- `scripts/debug-electron-ui.mjs`：Electron/CDP mock 集成检查。
- `scripts/debug-todo-ui.mjs`：待办日历/日面板/管理页 Electron/CDP 验收。
- `scripts/debug-todo-color-ui.mjs`：待办排版/导航顺序/自定义颜色验收。
- `scripts/debug-exception-monitor.mjs`：保留异常堆栈的 CDP 诊断监测。
- `scripts/debug-real-login.mjs`：真实会话只读同步检查（不含凭据；需有效登录态）。
- 报告：`docs/DEBUG_REPORT_2026-11-30.md`（含真实登录、交互会话、待办验收和清理记录）。

## 3. 验证与实测

| 项目 | 结果 |
|---|---|
| 逻辑测试 | 18/18 通过（清理后无依赖验证） |
| 生产构建 | 清理前通过，30 modules（CSS 30.80 kB / JS 196.18 kB）；当前需 `npm install` 后重建 |
| 适配器本地模拟 | 列表 374ms；tab 4ms、frame 264ms、list 1ms；3 行取 2，truncated 1 |
| 条件等待 | 400ms DOM 在 515ms 返回；超时 607ms；整体超时 624ms |
| 无页签/登录页 | 无页签 6085ms 阶段 tab；登录页阶段 auth |
| Electron mock 集成 | 周图 5、半年 2、未知 1；4h/2h 条宽精确；范围 2/2 → 清空持久化；0 console error |
| 真实登录 | 37 Cookie、23 门课程、刷新 906ms |
| 真实首次同步 | 6.45s；list 4.04s、detail 2.4s；complete 1/partial 2 |
| 真实二次同步 | 1.29s；候选 0、跳过冷却 3 |
| 交互会话 | 23 次同步、32 条作业；complete 27/partial 4/empty 1；auth/page/error 0 |
| 真实登录+待办会话 | 登录成功；23 次同步/32 条；待办 0→1；store 171875 字节 schema 3（后于 2026-12-02 删除）；53 个异常已定位修复 |
| 待办功能 | Electron fixture：35 格月历、日面板、CRUD、搜索/筛选、跨月/相邻月、窄屏、Escape；0 console error |
| 待办排版/颜色 | 日历在周工具栏/甘特之前；导航顺序正确；6 预设 + 自定义色；三处 UI 同步；0 console error |
| 最终清理 | 2026-12-02 删除应用 userData、旧版数据、updater 缓存、临时文件、node_modules、dist；仅源码 |

## 4. 未验证/风险

- 多课程、多次同步的统计性 p50/p95；大规模并发/弱网/站点限流。
- 登录窗口关闭自动保存 Cookie 的触发方式未单独确认（真实会话仅观测到 vault 保存成功）。
- 真实页面的 empty/auth-required/page-error 状态；完整真实数据视觉验收。
- 设置页恢复登录/网络流程。
- 所有本地数据、Cookie、缓存、依赖和构建产物已于 2026-12-02 删除；任何真实页面验证都需先 `npm install`、用户手动登录并重新同步。
- 工作区副本与原始仓库是否同步未验证；不要整仓覆盖，先比较版本。
- 53 个 renderer exception 已定位并修复（frappe-gantt 无效选择器）；修复后真实 store 条块悬停 0 异常。

## 5. 可直接粘贴给另一 agent 的提示词

```text
你是接手“学习通作业规划助手”优化改动的 coding agent。

工作区：<PROJECT_PATH>
代码副本：<PROJECT_PATH>
原始仓库：<ORIGINAL_PROJECT_PATH>（本次未修改，不要假设两份代码一致）
工作区没有 .git；不要提交、推送、发布，除非用户明确授权。

先阅读：
1. CONTEXT_SUMMARY.md（压缩恢复入口）
2. docs/OPTIMIZATION_PLAN.md（方案、实施记录、未验证项）
3. docs/TODO_FEATURE_PLAN.md（待办功能方案与实施记录）
4. docs/DEBUG_REPORT_2026-11-30.md（模拟调试、真实登录、交互会话、待办验收、清理结果）
5. docs/DEBUG_REPORT_REAL_SESSION_2026-12-01.md（真实登录+待办联合会话与异常定位）
6. source/README.md
7. docs/ARCHITECTURE_HANDOFF.md 仅作历史背景；“当前状态/待办/最新提交”等内容已过时，以当前代码和调试报告为准。

关键变更文件：
- source/electron/main.js、preload.js、store.js、work-time-sync.js、todo-utils.js
- source/electron/adapters/auth.js、work-list.js、work-detail.js
- source/src/lib/api.js、assignment.js、gantt-model.mjs、gantt-view-config.js、todo.js
- source/src/components/GanttChart.vue、GanttView.vue、WorkListView.vue、SettingsView.vue、TodoCalendar.vue、TodoDayPanel.vue、TodoEditor.vue、TodosView.vue
- source/src/styles.css、source/index.html、source/package.json
- source/scripts/logic.test.mjs 与 debug-*.js/mjs

当前进度：
- 阶段 A 已完成：条件等待、24h 冷却、2 路并发、同步进度、单条强制重试、首次同步范围自动全选、登录关闭自动保存 Cookie。
- 阶段 B 已完成：甘特模型/视图配置拆分、签名重建 + rAF resize、主题 tokens、frappe scroll/sticky/周末高亮修复。
- 待办功能已完成：schema 3、本地 CRUD、甘特上方月历、日事项面板、待办管理页（导航在自添任务下方）、搜索/筛选/分组、每条待办自定义颜色、模拟 UI 验收。
- 真实登录+待办联合会话：登录成功、23 次同步/32 条作业（complete 27/partial 4/empty 1，auth/page/error 0），创建 1 条待办；关闭后自动清理并生成真实会话报告。53 个异常已定位为 frappe-gantt 无效选择器并修复。
- 验证：逻辑测试 18/18（清理后无依赖验证）；清理前 npm run build 通过（30 modules，JS 196.18 kB）；无头 Chrome、Electron mock、真实登录单课程首次 6.45s/二次 1.29s（3 条跳过冷却）；待办 fixture 页面验收 0 console error；真实 store 条块悬停 0 异常。
- 数据现场：2026-12-02 已删除所有本地应用数据、Cookie、缓存、node_modules 和 dist；当前无 assignment-assistant-store.json，首次运行会新建空库；重建/运行前先 npm install。Vite/Electron 已停止，5181/9242 关闭。

硬边界：
- 只读官方页面 DOM；不调用内部 API、不提交/答题/上传、不绕过验证码/2FA、不处理用户账号密码、不恢复 AI 功能。
- 未经用户明确授权，不删除/覆盖 assignment-assistant-store.json，不做破坏性 git 操作。
- 真实登录必须由用户手动完成；当前没有 Cookie，需要用户重新登录。
- 输出和报告不要包含课程名、作业标题、ID、URL 或 Cookie 值。

请你先做（不要立即改代码）：
1. 对照上述文件核对当前代码与文档，运行：
   cd source
   npm install --registry=https://registry.npmmirror.com
   npm run test:logic
   npm run build
2. 检查工作区副本与原始仓库的差异（如果用户要求同步）；不要整仓覆盖。
3. 汇报你确认的现状、发现的文档/代码差异，以及下一步计划，再开始改动。

后续可选任务（按优先级）：
A. 用户手动登录后做多课程、两次同步的真实统计（p50/p95、冷却、失败分类）；结束后按用户要求清理 Cookie/缓存。
B. 补测真实 empty/auth-required/page-error、登录关闭自动保存 Cookie、设置页恢复流程。
C. 真实数据界面验收：作业/待办标题长度、窄窗口、点击/编辑；截图不入库。
D. 若发现代码与文档冲突，以当前代码和可复现证据为准，更新文档并说明。

可用命令：
cd source
npm run test:logic
npm run build
npm run debug:adapters
npm run debug:fixture
npm run dev   # Vite 5181 + Electron；真实使用需用户手动登录

注意：
- 修改 electron/main.js、preload.js、store.js、adapters 后必须重启 Electron；渲染层可 HMR。
- 真实使用后清理 Cookie 时保留 assignment-assistant-store.json；清理脚本/步骤见调试报告第 7、8 节。
- 不要把真实调试数据、Cookie、账号信息写入报告或提交。
```

## 5.1 桌面组件实施（2026-12-02）

按 `docs/DESKTOP_WIDGETS_PLAN.md` 完成首版桌面组件：

- 新增 `source/widget.html`、`src/widget-main.js`、`src/WidgetApp.vue`、`src/components/widgets/`、`src/widgets.css`；Vite 多页构建 `index.html` + `widget.html`。
- 新增 `electron/widget-manager.js`（窗口生命周期、bounds 持久化、多屏修正、sender 归属）、`electron/desktop-settings.js`（设置默认值/校验/课程范围/bounds）、`electron/startup.js`（`--autostart` 与 Windows/macOS 登录项）、`electron/weather/`（Open-Meteo、离线城市、缓存）。
- 主进程生命周期改为单实例、托盘常驻、主窗口 close-to-hide、托盘“退出”显式退出；启动恢复 Cookie、未登录打开官方登录窗、成功登录后只触发一次启动同步；启动同步 single-flight、首次课程范围全选并持久化、用户显式空选保留。
- 主窗口和三个组件共享 `LocalStore`；`data:changed` 仅广播变更类型，各窗口重新调用 list API。组件 IPC 按 sender 类型限制；天气只允许主窗口+日常组件，manual 写只主窗口+甘特，todo 写只主窗口+待办/日常。
- 设置页新增“桌面组件”分区：组件开关、开机自启动、启动显示主窗口、启动自动同步/课程范围、天气开关/定位/城市、轮播开关/间隔。
- 本轮新增 28/28 逻辑测试；隔离 Electron fixture 验证折叠、bounds 重启恢复、最小尺寸、空数据、跨窗口 CRUD、天气城市、合成定位、close-to-hide、单实例、autostart 隐藏主窗口和 dist preview 加载。详细证据见 `docs/DESKTOP_WIDGETS_DEBUG_REPORT_2026-12-02.md`。
- 未验证：真实登录后的启动同步（需要用户手动登录）、安装包/卸载清理、托盘菜单视觉/键盘点击、真实弱网/限流；开发模式不写系统开机启动项，打包后生效。
- Git：基线 `d94b641`；桌面组件首版实施提交 `3183c83`（本地 `main`，未推送）。后续文档/修复提交见 `git log --oneline`。


## 5.2 V2 单日常组件与桌面适配（2026-12-02）

- 以 `docs/DESKTOP_WIDGETS_V2_PLAN.md` 为准，三组件合并为一个 daily 窗口；独立 gantt/todo 窗口、设置卡片、托盘入口已移除。
- 新增 `src/components/widgets/DailyTodoPanel.vue`、`DailyTimelinePanel.vue`；`WidgetDaily.vue` 统一数据/天气/轮播。提示区无手动轮播按钮；设置保留轮播开关/间隔。
- `electron/desktop-settings.js` 为 V2 结构 + `migrateDesktopWidgets`；`source/electron/widget-manager.js` 单窗口、宿主状态/恢复；`native/desktop-host/` + `electron/desktop-host.js` 为 Win32 Node-API 桥；`npm run build:native`。
- 验证：逻辑 29/29、构建、V2 UI fixture、V1 迁移/偏好保留/幂等、close-to-hide、单实例、autostart。桌面 P0：Win+D 可见与迁移后坐标已观察；中文 IME、拖动/缩放、多 DPI、Explorer 重启、安装包、真实登录启动同步未完成，详见 `docs/DESKTOP_WIDGETS_V2_DEBUG_REPORT_2026-12-02.md`。
- 自动化 V 键失败是搜狗中文输入法组合态，不是已证明的焦点缺陷；不要把它写成输入功能通过或失败结论。


## 5.3 V4 缩放与边缘吸附（2026-12-02）

- `SETTINGS_VERSION=4`；daily 默认 460×720，范围 360×640–900×1200，折叠 48；最低高度按实测从 480 调至 640。
- 8 个 renderer resize 手柄（n/s/e/w/ne/nw/se/sw），实时 `widgets:resize` apply，pointerup/cancel 最终 commit；主进程 clamp，只有 daily 自身可调用。
- 12 DIP 释放后吸附使用 `display.bounds`；流程 display clamp → snap → display clamp → apply → persist。V1/V2/V3 迁移幂等，保留业务外偏好。
- 验证：33/33 逻辑测试、build/native build、隔离 fixture 8 方向、min/max、吸附、折叠/展开、重启恢复、根无滚动、两个列表内部滚动。真实物理鼠标/中文 IME、多 DPI/多屏、Explorer 重启、任务栏显示桌面、打包 native 加载未完成。详见 `docs/DESKTOP_WIDGETS_RESIZE_SNAP_DEBUG_REPORT_2026-12-02.md`。

## 5.4 宿主误判重启与拖动实时吸附（2026-12-02）

- 根因：`Attach()` 请求 `WorkerW`，Windows 应用 `WS_CHILD` 后实际父窗口为 `Progman`，`State.hostValid` 只接受 `WorkerW`，每 12 秒误判失效并 detach/attach；表现为组件关闭后立即重启，同时把 476×728 外框写回 store。
- 修复：直接使用 `Progman` 并采纳实际父窗口；原生 bounds 改为内容区 DIP 语义并处理 DPI；attach/detach 保留内容区；附加后重新应用 store 几何；daily 只用渲染层 resize 手柄；恢复使用 store 宽高。
- 拖动：标题栏使用 Pointer Events 自定义拖动 + 新增 `widgets:move`/`moveBounds`，每帧 clamp + 12 DIP 吸附，松手提交；折叠高度 48。
- 验证：宿主检查 65 秒 0 次恢复，重启恢复 500×300 且无尺寸漂移，CDP 鼠标拖动 +80/+40、折叠/展开和桌面适配开关均通过；`debug-v4-resize.mjs`/`debug-v4-drag-snap.mjs` 通过。真实物理鼠标、IME、多 DPI、Explorer 重启、打包 native 未验收。详见 `docs/DESKTOP_WIDGETS_HOST_DRAG_FIX_2026-12-02.md`。

## 5.5 Windows NSIS 安装包（2026-12-02）

- 配置：electron-builder 26.18.1；`package.json` 增加 productName、build（asar + files 白名单 + extraResources native + extraFiles THIRD_PARTY.md）、`pack:dir`/`dist:win`/`dist:win:selfsigned`。`vue`/`frappe-gantt` 移到 devDependencies，app.asar 从 17MB 降到 1.8MB。
- 版本 0.2.0。产物：`source/release/assignment-assistant-Setup-0.2.0-x64.exe`，123,018,768 字节，SHA-256 `9efb4d0596f0d3a456c2fda19119920b7061f22a1a27301a894346ed81199cc6`；已用本机自签名证书签名（仅本机信任，不能对外）。
- 验收：隔离静默安装/卸载 exit 0；桌面/开始菜单快捷方式正确；安装版从 app.asar 加载、native attached、resize/drag 脚本通过；卸载移除程序/快捷方式/注册表，保留测试 userData，生产 store 未变；`--autostart` 无可见主窗口。签名后重新静默安装/卸载 exit 0，安装后的主程序和卸载器签名均 Valid。
- 偏差：GitHub 下载 Electron 超时，使用本地缓存 zip 解压到 `.cache/electron-dist` 后以 `-c.electronDist` 打包。未验证安装向导逐页交互、取消桌面快捷方式勾选、真实登录/同步、覆盖升级、登录项注册表、多 DPI/IME、受信任 CA 签名。详见 `docs/WINDOWS_INSTALLER_PACKAGING_REPORT_2026-12-02.md`。

## 6. 接手建议

1. 先跑测试和构建，确认当前基线。
2. 需要真实页面验证时，请用户手动登录；不要在 agent 侧接触账号密码。
3. 按第 5 节提示词开始，不要重做已完成的阶段 A/B 或待办功能。

## 7. 日常组件运行时修复（2026-12-02）

- `docs/DESKTOP_WIDGETS_RUNTIME_FIX_PLAN.md` 已审核并实施；当前 desktop widget settings 为 V3。
- daily 外框固定 `460×720 DIP`，折叠高度 `48 DIP`，不可 resize；V2 迁移保留有效位置和折叠状态，忽略旧尺寸。
- daily 根部不可滚动，待办列表和学习任务时间线分别滚动；待办新增/编辑表单按需显示。
- 启动 show 入口为每个 BrowserWindow 实例幂等；close 意图阻止迟到 ready 回调复活窗口。native detach 刷新当前 Win32 rect，host recovery 保留 live bounds。
- 验证：逻辑 30/30、`npm run build`、fallback 模式下隔离 Electron UI fixture 通过；原生构建因 node-gyp 找不到 Python 未能启动。
- 下一步：准备 Python/MSVC 后运行 `npm run build:native`；使用临时 userData 验证 native host attach/recovery、多 DPI、拖动和 IME。不要使用真实 userData。
