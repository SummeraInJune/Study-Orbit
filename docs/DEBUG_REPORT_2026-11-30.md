# 优化改动调试报告

- 日期：2026-11-30
- 范围：`source/` 中阶段 A（作业读取提速）与阶段 B（甘特封装/主题）改动，以及 5.1/5.2/5.5 配套改动
- 环境：Windows 10.0.26200 x64；Node 24.22.2；npm 11.19.0；Electron 45.3.1；Chrome 158（无头，仅用于渲染对照）
- 边界：本轮不提交/上传作业；真实登录调试使用复制到临时 userData 的会话与作业库，不写真实作业 store；结束后已清理真实 Cookie/缓存

## 1. 结论

本地确定性范围内全部通过：构建、12 项逻辑测试、适配器本地模拟页、Electron 隔离集成、甘特渲染/resize/错误路径均无异常。

补充完成了一次真实登录只读调试：恢复 37 条 Cookie，课程刷新 23 门；单课程首次同步 6.45 秒，第二次 1.29 秒且 3 条时间读取全部命中冷却；未出现登录失效、页面加载失败或并发 session 异常。调试结束后已删除真实 `auth-vault.json`、auth 分区 Cookie 和浏览器缓存，保留 `assignment-assistant-store.json`；下次使用需要重新登录。

随后完成了一次交互使用会话：共 23 次同步、处理 32 条作业，状态为完整 27 / 部分 4 / 未找到 1，登录失效、页面失败、读取错误均为 0；关闭应用后自动清理成功，无 Cookie 残留。

## 2. 调试清单与结果

| # | 调试项 | 方法 | 结果 |
|---:|---|---|---|
| 1 | 主进程/适配器语法 | `node --check` 全部改动文件 | 通过 |
| 2 | 纯逻辑回归 | `npm run test:logic` | 18/18 通过 |
| 3 | 生产构建 | `npm run build` | 通过，30 modules，CSS 30.80 kB，JS 196.18 kB |
| 4 | 条件等待提前返回 | 本地延迟 400ms 页面 | 515ms 接受，未等满 3s |
| 5 | 条件等待超时 | 本地永不满足条件 | 607ms 返回 null，符合 500ms 上限 |
| 6 | 隐藏页整体超时 | 回调故意挂起 | 624ms 抛 `timeout`，未无限等待 |
| 7 | 作业列表抓取 | 本地课程页 + `data-url` 页签 + iframe + 3 行列表 | 374ms；tab 4ms、frame 264ms、list 1ms |
| 8 | 列表排序/截断 | `maxWorks=2` | 3 行取 2，`truncated=1`；待批阅在前、已完成被截断 |
| 9 | 列表状态与截止时间 | 行状态/标题 `Deadline` | `pendingReview`、`unfinished` 正确；`2026-12-05` 解析成功 |
| 10 | 登录页识别 | 本地“用户登录”+密码框 | `loginRequired=true`，阶段 `auth` |
| 11 | 无作业页签 | 本地已加载但无页签 | 6085ms 后阶段 `tab`，警告“没有作业页签” |
| 12 | store 合并优先级 | 临时 JSON store | answer-time 不被 list-title 覆盖 |
| 13 | store 部分更新 | 只更新 startTime | deadline 保留；尝试状态持久化，重载后仍在 |
| 14 | Electron preload/IPC | 隔离 userData 启动 | API 完整；`onSyncProgress` 返回可执行取消函数 |
| 15 | 隔离数据路径 | `getMeta.storePath` | 指向 `<TEMP>\xxt-electron-debug\userdata` |
| 16 | 甘特真实渲染 | 5 作业 + 1 手动任务 | 周图 5 条（含隐藏引导）、半年图 2 条、时间未知 1 条 |
| 17 | 精确条宽 | host 941px | 4h 条 22.4048px；2h 手动条 11.2024px，均为预期 1/2、1/4 列宽 |
| 18 | 状态颜色 | 计算样式 | 未完成橙、待批阅黄、已完成绿、手动紫、未知灰，与图例一致 |
| 19 | 甘特点击（缺详情链接） | 点击 `mock:a1` | 显示“这条作业缺少详情链接，请先同步。”，未打开网络 |
| 20 | 作业列表首次同步范围 | 无用户选择时加载 2 门课程 | 自动勾选 2/2，按钮“同步 2 门课程”可用 |
| 21 | 清空同步范围 | 清空并应用 | 按钮禁用，显示 0 门提示，`syncScopeUserSet=true` |
| 22 | 范围持久化 | 刷新页面后重进作业列表 | 仍为 0 门、按钮禁用 |
| 23 | 时间读取状态提示 | `timeAttemptStatus=empty` 且缺时间 | 显示“时间读取：未找到时间” |
| 24 | 单条读取参数校验 | `readWorkTime("missing")` | 返回“作业不存在”，未开窗口 |
| 25 | 非法详情地址 | `readWorkTime("mock:a2")`（example.com） | 返回“缺少可读取的详情地址”，未发网络请求 |
| 26 | 非法同步地址 | `syncWorks` + example.com | 返回“只允许读取课程页地址” |
| 27 | 非法详情窗口地址 | `openWorkDetail` + example.com | 返回“只允许打开课程作业详情地址” |
| 28 | resize 980/600 | CDP 设备宽度模拟 | 两次均保留 5 条周图；无异常 |
| 29 | resize 恢复 | 清除模拟后轮询 | host 941，4h 条恢复到 22.4048px |
| 30 | 控制台错误 | Runtime/Log 监听 | 0 error、0 exception |
| 31 | 真实数据未被写入 | 对比修改时间 | store 与 auth-vault 仍为 2026-11-19 |
| 32 | 真实会话恢复 | 复制 auth 分区 + `Local State` 后 `restoreAuth` | 37 条 Cookie，`loggedIn=true`，保存 37 条 |
| 33 | 真实课程刷新 | `refreshCourses` | 906ms，23 门课程 |
| 34 | 首次真实同步 | 单课程，`maxWorksPerCourse=3` | 6452ms；list 4044ms、detail 2398ms；3 候选/3 尝试；complete 1、partial 2 |
| 35 | 第二次真实同步 | 同课程立即重跑 | 1285ms；候选 0、跳过冷却 3；未重复打开详情 |
| 36 | 隔离副本数据完整性 | 同步后 `listAssignments(course)` | 18 条；start 18/18、deadline 18/18、完整时间 18 |
| 37 | 真实登录清理 | 删除 vault/auth 分区/Network/缓存 | 完成；作业 store 保留且未改动 |

## 3. 调试过程中发现的问题与处理

### 3.1 产品代码

本轮没有发现新的产品缺陷；以下既有问题在实现阶段已修复，并在本轮回归中确认：

- frappe 1.2.2 `scroll_to: "today"` 在 8 小时自定义周视图下查找空表头失败，导致 `new Gantt` 中断、精确条宽未应用。改为 `scroll_to: "start"` 并关闭冗余 Today 按钮。
- `current-upper` sticky 类可能落在不可见表头上，遮挡首个日期（窄窗口更明显）。构造后移除该类。
- 半年视图按日生成周末高亮，映射主题后形成竖条纹；半年视图关闭日级周末底色，周视图改用中性低透明度底色。

### 3.2 调试环境/脚本

- Electron 在本机拒绝 `file://` 与 `127.0.0.1` 页面（ERR_FAILED），但 `localhost` 可用；适配器模拟调试改用本地 HTTP + `localhost`。
- 带 `persist:` 自定义 session 的本地 HTTP 页面同样出现 ERR_FAILED；调试脚本改用 `defaultSession`。本轮未据此推断真实 HTTPS 学习通页面的行为。
- 调试脚本只有隐藏窗口时，最后一个窗口销毁会让 Electron 自动退出；增加 `window-all-closed` 空监听，让脚本跑完。
- Electron 窗口在自动化环境中处于 `hidden`，`requestAnimationFrame` 被节流，resize 后图表不重建；通过 CDP `Page.setWebLifecycleState("active")` + focus 模拟恢复。真实用户可见窗口不受此限制；无头 Chrome 已独立验证 resize 重建。
- 第一次 Electron 联调时 `APPDATA` 覆盖未生效，应用读取了真实 store；仅执行读取，事后确认 store/auth-vault 修改时间未变。随后增加仅用于调试的 `ASSIGNMENT_ASSISTANT_USER_DATA` 隔离入口，后续集成测试均使用临时路径；真实 auth-vault 已在最终清理中删除。
- 单独复制 `auth-vault.json` 到临时 userData 时 `restoreAuth` 恢复 0 条 Cookie；补齐真实 `Partitions/assignment-assistant-auth` 与 `Local State` 后恢复 37 条。原因是 Chromium Cookie 解密依赖 profile 密钥；属于隔离复制方式问题，不是应用缺陷。

## 4. 数据安全核对

- 本地集成调试的 `getMeta.storePath`：`<TEMP>\xxt-electron-debug\userdata\assignment-assistant-store.json`。
- 真实登录调试使用 `<TEMP>\xxt-real-login-debug\userdata` 中的副本（复制 `auth-vault.json`、真实 auth 分区、`Local State` 和作业 store）；真实作业 store 未被写入。
- 真实登录调试只执行课程刷新、列表同步和 3 条作业详情 GET；没有提交、答题、上传或账号资料修改。
- 调试结束后已删除真实 `%APPDATA%\assignment-assistant\auth-vault.json`、`Partitions/assignment-assistant-auth`、默认/分区 `Network` Cookie 和缓存目录；复检未发现残留 Cookie 文件。
- 真实 `assignment-assistant-store.json` 保留，大小 33550 字节，修改时间仍为 2026-11-19；保留的是作业数据，不是登录凭据。
- 临时副本、截图和结果文件已删除；报告未记录课程名、作业标题、ID、URL 或 Cookie 值。

## 5. 未验证项与建议

1. **统计性 p50/p95**：真实调试只有一门课程、3 条详情的单次样本（首次 6.45s、二次 1.29s），未做多课程多次统计。
2. **大规模并发压力**：3 条详情、2 路并发成功；未覆盖大课程、弱网或站点限流场景。若出现登录失效，可先将 `TIME_READ_CONCURRENCY` 调回 1。
3. **登录关闭自动保存 Cookie**：本轮使用已有会话恢复，没有通过关闭登录窗口触发 `checkAuthAfterLogin`。
4. **更多详情状态**：真实样本只出现 complete 1、partial 2；未覆盖 empty/auth-required/page-error。
5. **完整界面验收**：真实数据未截图；周/半年/窄窗口/点击验收仍基于模拟数据。
6. **清理后的重新登录**：真实 Cookie 已删除，需要重新登录后才能再次验证真实同步。

## 6. 复现命令

```bash
cd source
npm run test:logic          # 12 项逻辑 + store 测试
npm run debug:adapters      # 本地模拟页驱动真实适配器
npm run build               # 生产构建

# Electron 集成调试（两个终端）
npm run debug:fixture       # 生成/重置临时 store，输出 userData 路径
npm run dev:renderer        # 终端 1：Vite 5181
ASSIGNMENT_ASSISTANT_USER_DATA="<上一步输出的路径>" npx electron . --remote-debugging-port=9244 --disable-gpu
node scripts/debug-electron-ui.mjs   # 终端 2：CDP 集成检查
```

PowerShell 里设置环境变量用 `$env:ASSIGNMENT_ASSISTANT_USER_DATA = "<路径>"`。`debug-electron-ui.mjs` 依赖 `debug:fixture` 生成的固定 mock ID 和 2 门课程；每次重跑前先重新生成 fixture。

真实登录调试（需先有有效登录态）：

```bash
# 将真实 userData 的 auth-vault.json、assignment-assistant-store.json、
# Local State、Partitions/assignment-assistant-auth 复制到临时 userData
ASSIGNMENT_ASSISTANT_USER_DATA="<临时 userData>" npx electron . --remote-debugging-port=9245 --disable-gpu
node scripts/debug-real-login.mjs
```

## 7. 真实登录调试与清理记录（2026-11-30 补充）

### 7.1 隔离方式与边界

- 使用真实账号已有会话：把真实 `auth-vault.json`、`assignment-assistant-store.json`、`Local State`、`Partitions/assignment-assistant-auth` 复制到 `<TEMP>\xxt-real-login-debug\userdata`，应用通过 `ASSIGNMENT_ASSISTANT_USER_DATA` 指向副本。
- 真实作业 store 全程未写入；真实登录调试结束后才删除真实 Cookie。
- 真实网络操作只有：课程刷新、单课程列表同步、3 条作业详情 GET。没有提交、答题、上传或账号资料修改。

### 7.2 实测结果

| 项目 | 结果 |
|---|---|
| 会话恢复 | 37 条 Cookie；`loggedIn=true`；加密保存 37 条 |
| 课程刷新 | 906ms；23 门课程 |
| 首次同步 | 6.45s；列表 4044ms、详情 2398ms；3 条候选、3 次尝试 |
| 首次时间读取 | complete 1、partial 2；同步新增 3 条 |
| 第二次同步 | 1.29s；候选 0、跳过冷却 3；详情读取 0 |
| 同步后副本数据 | 课程内 18 条；start 18/18、deadline 18/18、完整时间 18 |
| 登录状态 | 两次同步均 `loginRequired=false` |

解释：

- 列表 4044ms 包含课程页加载；其中 tab 2ms、iframe 254ms、列表 514ms，剩余主要是页面加载。
- 3 条详情在 2 路并发下总计约 2.4s，没有出现登录失效或 session 冲突。
- 第二次同步的 3 条均有近期读取记录，候选为 0，直接跳过冷却；`updated=3` 是列表字段合并计数，没有重新打开详情页。
- 2 条 partial 详情最终仍与其他来源字段合并为完整起止时间；没有逐条核对来源，因此不把 partial 等同于最终缺时间。
- 15 条旧数据没有新的 `timeAttemptStatus`，因为本次每课程只读取 3 条（`maxWorksPerCourse=3`），其余保留原有完整时间。

### 7.3 清理结果

已删除：

- `%APPDATA%\assignment-assistant\auth-vault.json`（仅含 Cookie，无保存账密）
- `Partitions\assignment-assistant-auth`（分区 Cookie、Session Storage、缓存）
- 默认 `Network`（Cookie 20480 字节）及 Cache、Code Cache、GPUCache、GPUPersistentCache、Dawn/WebGPU 缓存、Shader 缓存、Session Storage、Local Storage、blob_storage、Shared Dictionary、DIPS、Extension State 等浏览器缓存
- `<TEMP>\xxt-real-login-debug` 临时副本和结果文件

保留：

- `%APPDATA%\assignment-assistant\assignment-assistant-store.json`：真实登录调试结束时为 33550 字节（2026-11-19）；后续交互使用更新为 150292 字节（2026-11-30 19:36）。这是作业数据，不是登录凭据。

清理后复检：真实 userData 下没有 `*Cookie*`/`Network` 文件，`auth-vault.json` 与 `Partitions` 均不存在。下次启动需要重新登录。

### 7.4 隐私

报告只记录 Cookie 数量、登录状态、课程数、同步计数和耗时；没有记录课程名、作业标题、ID、URL 或 Cookie 值。真实作业数据未复制进报告。

## 8. 交互使用会话与最终清理（2026-11-30 19:28–19:41）

- 启动方式：真实 userData、Vite 开发模式、Electron 本地 CDP 9242；窗口置前供手动登录和使用。
- 用户手动登录并同步多门课程，应用于 19:41 正常退出。
- 同步日志统计：23 次同步，累计 32 行/32 候选/32 次尝试；完整 27、部分 4、未找到 1；登录失效 0、页面失败 0、读取错误 0。
- 耗时：列表 1.1–6.4 秒；详情 0–10.9 秒；单次总耗时 1.1–12.5 秒（无作业课程只有列表耗时）。
- 非同步错误/异常日志：0。
- 作业 store 保留并更新为 150292 字节（2026-11-30 19:36），未删除。
- 关闭后自动清理：删除 `auth-vault.json`、`Network`、auth 分区、Chromium 缓存和 `node_modules/.vite`；停止 Vite；剩余 Cookie 文件 0；端口 5181/9242 已关闭。
- 清理日志：`%TEMP%\xxt-auto-cleanup.log`。
- 隐私：未记录课程名、作业标题、ID、URL 或 Cookie 值。

## 9. 待办功能开发调试（2026-12-01）

- 范围：`docs/TODO_FEATURE_PLAN.md` 的待办日历、日事项面板、管理页、schema 3、IPC 与测试。
- 数据：只使用 `<TEMP>` 合成 fixture；真实 `assignment-assistant-store.json` 未用于本功能测试；未触发学习通网络请求。
- 纯逻辑：`npm run test:logic` 18/18 通过；覆盖本地日期键、闰年/非法日期、35/42 格月历、渲染层与主进程校验一致、筛选/分组/排序、v2→v3 迁移、CRUD、只读高版本、`clearAll`。
- 构建：`npm run build` 通过；30 modules，CSS 30.80 kB，JS 196.18 kB。
- Electron 页面验收：
  - 12 月日历 35 格、7 个星期列；今天 2 条待办，日面板显示 2 条。
  - 完成切换立即写入并刷新；新增“调试新增待办”后日历计数 2→3；管理页出现新分组/行。
  - 管理页搜索命中 1 条；已完成筛选只显示完成项；编辑标题、完成切换、删除均成功；跨视图返回甘特后今天计数恢复为 2。
  - 补测：点击日历条进入编辑、Escape 关闭不保存；下一月 2027-01 为 35 格且 2027-01-10 待办可编辑；点击相邻月格可切换到 2026-11；窄屏显示短导航“甘特/作业/自添/待办/设置”。
  - 主进程非法参数（非法日期、空标题、非布尔完成、非 `todo:` ID）均返回错误；编辑器空标题被渲染层拦截。
  - 控制台 0 error、0 exception。
- 已知视觉调整：窄屏导航改用 `short` 标签；待办工具栏 select 最小宽度收紧；品牌区不参与压缩。
- 未验证：真实用户数据标题长度/大量待办、人工窗口节奏验收、跨午夜“今天/已过期”在真实等待下的刷新。

## 11. 待办排版与颜色追加（2026-12-01）

- 主界面：待办日历移到页面头部之后、周工具栏和甘特图之前；长期任务和时间未知列表位置不变。
- 导航：作业甘特图、作业列表、自添学习任务、待办、设置；待办管理入口位于自添学习任务下方。
- 颜色：待办新增可选 `color`（`#RRGGBB`，保存小写，默认 `#8fb7ff`）；编辑器提供 6 个预设和自定义取色器；日历条、日面板、管理行均显示自定义颜色。
- 验证：`test:logic` 18/18；build 30 modules（CSS 30.80 kB / JS 196.18 kB）；Electron fixture 验证 DOM 顺序、导航顺序、颜色预设/自定义、`#ff0000`→`#4ade80` 持久化和三处 UI 同步；0 console error / 0 exception。
- 真实 store 现有待办没有 color 字段，按默认色显示，编辑保存后写入；schema 不变。

## 10. 真实登录+待办联合会话（2026-12-01）

- 使用真实 userData 和用户手动登录；监测到登录成功（Cookie 写入 vault）。
- 访问了甘特、待办、作业列表、自添、设置；同步 23 次、32 条作业，时间读取完整 27 / 部分 4 / 未找到 1，需登录/页面失败/错误均为 0；待办 0→1。
- 关闭应用后自动清理真实 Cookie、auth 分区、Network Cookie、浏览器缓存和 Vite 缓存；无 Cookie 残留；真实 store 保留 171875 字节、schema 3。
- **已定位并修复**：53 个 renderer exception 事件来自 frappe-gantt 把含冒号的任务 ID 拼进 `.highlight-<task-id>` CSS 选择器，悬停甘特条时抛 `DOMException/SyntaxError`。已在 `gantt-model.mjs` 生成安全图表 ID 并保留 `sourceId`，`GanttChart/GanttView` 回映射原始 ID。诊断会话修复前捕获 4 个 CDP exception + 4 个 window error，修复后真实 store 条块全部悬停 0 异常；当次 `test:logic` 18/18、`build` 通过（30 modules，JS 194.65 kB）。
- 完整报告：`docs/DEBUG_REPORT_REAL_SESSION_2026-12-01.md` 第 6 节。

