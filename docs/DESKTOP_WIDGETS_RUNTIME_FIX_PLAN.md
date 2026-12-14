# 日常组件启动、固定尺寸与内部滚动修复方案

- 编制日期：2026-12-02
- 状态：已审核通过并实施；实施记录见文末。
- 目标代码：`source/`
- 工作区：`<PROJECT_PATH>`
- 前置方案：`docs/DESKTOP_WIDGETS_V2_PLAN.md`
- 适用现场：V2 已将待办和任务时间线合并至单一日常组件；具体实现状态以当前源码/调试报告为准。

## 1. 用户报告与预期结果

本次修复覆盖以下问题和要求：

1. 日常组件应用初次启动时应自动显示，不需要先在设置中关闭再开启。
2. 组件不能因周期检查、桌面宿主恢复、显示器事件或其他后台流程跳回旧位置/尺寸。
3. 组件采用一个固定外部宽高，不再支持鼠标边缘 resize，也不在设置中提供尺寸调节。移动位置仍可用，且应持久化。
4. 展开状态下天气、今日提示、待办模块和作业/学习任务时间线的标题与必要操作入口都同时可见。大量待办/任务由对应模块内部滚动区查看；整体组件和组件根内容不出现纵向滚动条。
5. 新建待办表单在通常状态隐藏。待办模块通常只显示“＋新增待办”按钮；点击才打开新增编辑界面。取消、保存或提交失败后的行为清楚，不能把待办面板或整个组件撑开。

原有功能继续保留：一个日常组件；待办完整 CRUD；作业/学习任务完整时间线范围与学习任务新增；天气与城市/定位；本地规则提示自动轮播；折叠/展开；组件拖动定位；记住位置；系统托盘与显示桌面行为；启动、同步、登录偏好。不接入模型。

## 2. 当前代码与故障线索

本方案编制时读取到的代码有其他 V2 修改在进行中；实现 agent 开始工作时须再检查 `git status` 和关键文件，避免覆盖后来变更。

当前代码中与报告直接相关的线索：

- `electron/widget-manager.js` 的 `create()` 在 `ready-to-show` 中执行挂载并立即 `showInactive()`。创建窗口、renderer 完成加载、native attach 和显示不是一个显式可观察的启动状态机，日志不足以区分“未 ready”“attach 失败”“show 被宿主行为隐藏”或设置实际为 disabled。
- `main.js` 在启动时调用 `widgetManager.syncEnabled()`，再启动 `startHostWatch()`。后者每 12 秒检查宿主，必要时 `detach()` 后重新挂载。
- `native/desktop-host/desktop_host.cc` 的 attach 保存 `GetWindowRect()` 得到的矩形；detach 使用该保存矩形恢复窗口；attach 后子窗口 bounds 处于宿主坐标系。若检测误判触发恢复，且保存的矩形仍是初始值/坐标语义不一致，就可能发生位置回退。这个链条是优先验证的假设，需通过日志及等待周期复现确认，不能只改 CSS 后判定修复。
- manager 还存在 `suppressBoundsUntil` 时间窗、`queueBoundsSave()`、`persistWindowBounds()`、`clampToDisplays()`、`restoreVisible()` 等可能改变或持久化 bounds 的路径。必须将每条路径纳入排查，避免定时 clamp 或 attach 生命周期把旧 bounds 再写回 store。
- 当前组件初始 size 来自 `desktop-settings.js` 的 default bounds，并受 `normalizeWidgetBounds()`、`resolveWidgetBounds()` 处理；BrowserWindow 是可 resize 的。折叠会保留展开尺寸。
- `WidgetDaily.vue` 顶层 `.daily-panel` 使用 `overflow-y:auto`，因此待办/任务内容过多时滚动的是整个日常组件内容。它包含 `DailyTodoPanel` 和 `DailyTimelinePanel`，应将滚动下沉到这两个面板的列表主体。
- `DailyTodoPanel.vue` 当前包含快速输入控件。需确认 V2 实际文件版本后，将快速新建改成按钮入口和按需呈现的编辑界面。

### 初始不显示：应采集的证据

不可把“开关后能显示”直接归因到 renderer 或 native host。重现前后应记录不含用户数据的生命周期字段：

`app ready`、是否调度 create、读取后的 enabled 值、BrowserWindow id/是否 destroyed、renderer load success/fail、`ready-to-show`、native attach 结果/宿主状态、调用 showInactive 的时间、show/hide/minimize/closed 事件、最终 `isVisible()`、bounds、恢复次数与失败错误码。

优先验证并修正：

- 设置加载/规范化和 `syncEnabled()` 的时序，确保初次启动使用已迁移并持久化的 enabled 值。
- `ready-to-show` 事件是否只绑定一次，监听是否早于 load；create 是否被重复调用；`show()`/`showInactive()` 是否遗漏或被后续 hide 覆盖。
- 桌面 attach 成功后宿主是否需要显式设置子窗口可见；任何自动显示不得 focus、抢前台或触发主窗口。
- 主进程在启动自动登录/同步等待过程中是否发生未预期的窗口 hide/destroy。
- app 启动来源（登录自启动与用户主动启动）不能让 daily visibility 和主窗口 visibility 共用一个判断。用户要求 daily 默认启动显示，主窗口仍遵循原设置。

不得以“先关再开设置”作为恢复措施。修复应令冷启动路径自然收敛到“已 enabled 且显示”状态，失败时在主窗口设置中显示原因和重试入口。

### 延时复位：应采集的证据

在 bounds 写入加结构化调试日志，字段限于：事件名、组件类型、来源/reason、window generation、宿主 generation/状态、bounds 坐标与尺寸、settings 中最后持久化值、用户拖动/系统恢复标志、时间戳。不可记录窗口内容、任务/课程名称、定位坐标、Cookie 或账号。

必须分别测试并比较：

- 普通 Electron 窗口模式、native attached 模式；
- native host watch 单次检查正常、宿主判定无效并恢复；
- 组件拖动后立即、超过 1.5 秒和超过多次 12 秒 watch 周期；
- `display-added/removed/metrics-changed`、托盘恢复可见、折叠/展开、组件 enable/disable；
- 退出重开和启动迁移。

日志确认故障源后，保留最小必要诊断测试。生产日志不得每 12 秒产生噪声；详细 bounds trace 使用仅限本地 debug flag 的开关，正式运行只记录恢复失败/异常且去敏。

## 3. 固定尺寸与位置记忆

### 3.1 产品尺寸

采用一个固定外部尺寸，建议设计基准 `460 × 720 DIP`（含标题栏），仅折叠态为 `460 × 48 DIP`。实现前先用目标字体和高 DPI 截图校验固定尺寸内模块标题、按钮和日期输入不互相遮挡；若需调整，选定另一个常量并在本方案实施记录中说明。禁止按内容或当前显示器自动选择不同大小，禁止运行期间自动扩窗。

优先级是全部模块区域和必要控件可见，列表内容不足时内部滚动。小屏若可用工作区不足，应保持固定尺寸并将位置夹到屏幕可见区域；若目标环境不能合理容纳该固定窗口，实施 agent 在实现前报告尺寸冲突和实测，而不能暗中引入自适应缩放/可 resize 行为。

### 3.2 Electron 与原生窗口约束

- BrowserWindow 对 daily 设置 `resizable:false`，固定 `width/height`，`minWidth=maxWidth`、`minHeight=maxHeight`（或等效且经 Electron 版本验证的固定尺寸约束）。折叠时只切换到固定的折叠高度，展开时恢复固定展开高度。
- Win32 child style 不能响应边缘/角落 resize。若当前 native 桥或宿主本身加有 `WS_THICKFRAME`/resize 命中区，需移除组件自身该能力；不得改 Explorer 或父宿主全局样式。验证任务管理器/Alt+Space 等窗口菜单也不能 resize。
- 移除或禁用 renderer bounds IPC 的宽高写能力。若 `widgets:update-bounds` 仍需供拖动坐标桥使用，payload 只接受 `x/y`；宽高始终从固定常量导出。更合适时改为独立 `widgets:update-position`，不再暴露尺寸修改 API。
- `move` 和 native drag 结束时仅保存全局虚拟桌面 DIP 的 `x/y`；bounds restore 与 host reattach 都使用同一来源。尺寸常量不从用户 store 回读，旧字段只在迁移期忽略/归档。
- `resolveWidgetBounds()` 负责显示器变化后将位置夹回实际可见范围，但不得改固定宽高，不得周期性调用并把 stale settings 中的 x/y 覆盖正在使用的坐标。
- 折叠与展开保留原样，但折叠状态只改变 height。折叠前位置和展开尺寸不得被固定值复位逻辑覆盖；对于本功能，展开尺寸就是常量，折叠高度也是常量。

### 3.3 防止位置复位的规则

1. 坐标只有一个规范表示：设置保存和产品逻辑使用全局 DIP；桌面 host 的屏幕像素/父客户区转换只能在 native adapter 边缘完成。
2. 区分 `configuredBounds`、`liveBounds`、`hostBounds`；attach/detach 不得把 parent-local `GetWindowRect()` 直接当全局坐标保存。
3. 用户完成拖动后先取得 adapter 转换后的实际全局位置，再持久化；收到回声 move 事件时不能用较旧 store 值反向 `setBounds()`。
4. host 恢复顺序：先快照当前 live 全局位置 → detach/重建 host → attach → 应用快照位置与固定尺寸 → 确认最终 bounds → 再写入 store。历史 attach 初始矩形不能覆盖较新的用户位置。
5. 增加 bounds 操作来源枚举，例如 `startup`, `user-drag`, `screen-clamp`, `host-reattach`, `tray-restore`, `fold`, `settings-restore`。只有显式 startup/失屏校正可应用设置中的 x/y；事件只写回当前 live position。
6. 对 host generation 加锁或 single-flight；旧 generation 的延迟事件/计时器不得写入新 generation。attach/detach 的临时位置事件暂停持久化，完成后只做一次确认并保存。
7. display metrics 变化只按当前 live position clamp；不要每次 host check 都执行默认定位计算。窗口处于用户隐藏时，位置校正也不能顺便显示窗口。
8. 加一条证明持久化不会复位的测试：拖到非默认坐标，运行至少 5 次宿主健康检查（覆盖超过一分钟），允许一次模拟重挂，再读 store 和 native live bounds，坐标应一致且 BrowserWindow size 仍为常量。

## 4. 首次启动显示状态机

所有创建/重建入口走同一个幂等启动函数，不在设置页、托盘和 ready-to-show 回调各自发明“显示组件”逻辑：

```text
load settings
  → migrate/validate settings
  → if disabled: remain closed
  → create exactly one hidden BrowserWindow
  → load widget renderer
  → renderer ready + native attach resolved (or explicit fallback)
  → apply fixed size + resolved saved position
  → if enabled && !userHidden && !quitting: showInactive once
```

- “初次启动”包括新安装默认设置和旧设置迁移后的首次运行。enabled 默认 true；冷启动必须展示一次且仅一次。
- 区分 `created`, `rendererReady`, `attachPending/attached/fallback`, `initialShowDone`, `userHidden`, `quitting`。事件按 generation 关联，避免旧窗口的 `ready-to-show` 让新窗口显示/改变状态。
- `ready-to-show` 处理必须监听安装早于 `loadFile/loadURL`，并处理 load error/renderer crash；成功后 attach 有限时，不等待无限网络/宿主流程。
- attach 返回成功和失败都走 `showInactive()`（若 enabled 且用户没主动隐藏），以保证失败回退模式仍能显示普通窗口；attached 模式需先确认 native child visible style，再做 show。
- `showInactive()` 是启动显示，禁止 `focus()`，不得显示主窗口或登录窗口。托盘用户主动选择“显示日常组件”则可使用既有主动显示语义。
- 如果用户启动过程中在显示前主动 hide/关闭组件，`userHidden` 必须阻止随后 ready/attach 回调复活窗口；但应用下一次启动应依 enabled 决定再次显示。
- `setEnabled(true)` 的职责是创建并请求显示；若正在创建只注册待显示意图，不重复新建窗口。`setEnabled(false)` 取消 pending show，释放窗口和 host 状态。
- 对启动显示失败的最终态，要在设置页有可操作的错误说明与“显示/重试”入口；重复开关组件不是恢复步骤。

自动同步、认证恢复与 weather load 不得阻塞窗口显示。打开/隐藏 daily 与显示主窗口是互相独立状态。

## 5. 固定窗口下的布局和模块内滚动

### 5.1 容器层级

布局建议：

```text
BrowserWindow 460 × 720 DIP（折叠 460 × 48）
└─ widget-root: width/height 100%; overflow:hidden; flex column
   ├─ WidgetShell 标题栏（固定 48px）
   └─ widget-content（固定可用高度；overflow:hidden; min-height:0）
      └─ daily-layout（grid/flex；overflow:hidden; min-height:0）
         ├─ weather + today suggestion（非滚动、固定自然高度）
         ├─ Todo panel（固定分配区；overflow:hidden）
         │  ├─ 标题/今天近期切换/+新增（不滚动）
         │  └─ Todo list（唯一待办纵向 scroll container）
         └─ Timeline panel（固定分配区；overflow:hidden）
            ├─ 标题/本周30天/上一段下一段/+学习任务（不滚动）
            └─ Timeline list（唯一时间线纵向 scroll container）
```

根节点、`widget-content`、`daily-layout`、两块模块外框都设 `overflow:hidden`。可以仅在待办 `todo-list` 与时间线 `timeline-list` 设 `overflow-y:auto; overflow-x:hidden`。两个列表的 flex/grid 子项须 `min-height:0`，否则内容会撑高祖先并重新出现整窗滚动。

天气城市选择/无定位提示和本地建议不得撑破固定根布局；确需多行状态时在天气区内部排版，不要改窗口宽高。自动轮播继续使用此前决定：默认自动切换，不显示上一条、暂停/继续、下一条等按钮。

### 5.2 面板高度分配

- 天气和今日提示完整可见，不给它们添加滚动区。
- 待办和时间线面板的标题、筛选/范围、全部必需按钮保持固定可见；列表分配剩余高度，内容不足时自然显示，超出仅滚动该列表。
- 待办与时间线列表都很长时各自在自己的容器滚动，滚动待办不会带动时间线/天气/标题栏，反之亦然。
- 列表短或为空时不显示无意义的大块可滚动空白/滚动条，使用紧凑空状态。
- 长标题/备注用省略或面板内换行，不能把行高推到不可预期；编辑中完整内容可在待办编辑对话层显示。
- 日历/日期控件弹出层、城市选择下拉应以窗口内可见的方式展示；弹出层不改变固定窗口尺寸，检查 native host 子窗口约束及 z-order。
- 最少使用真实 CSS overflow 验收：读取 `document.documentElement.scrollHeight/clientHeight`、各容器 scrollHeight/clientHeight、scrollTop；检查根节点无滚动，列表节点溢出时可滚动。

## 6. 新增待办按钮与编辑界面

待办模块默认只渲染模块标题、筛选切换（今天/近期）和“＋新增待办”按钮，不在常态显示标题输入、日期输入、颜色输入等新建表单字段。

点击“＋新增待办”后打开组件内编辑界面，优先使用不改变窗口尺寸的轻量 dialog/popover。遵循现有程序样式，不添加重型 dialog 依赖。

编辑界面字段：

- 必填标题，最多 120 Unicode 字符；
- 日期，默认为用户本地今天；
- 可选备注，最多 2000 Unicode 字符；
- 颜色采用现有默认/预设或 color input（以当前 todo panel 为准）。

交互：

- 默认不预留一条可输入的空表单占位；按钮有明确 accessible name；点击后聚焦标题。
- 保存复用现有 `validateTodoInput()`、`api.addTodo()` 与主进程校验。成功后关闭编辑界面、清空草稿、刷新待办及建议文本，并显示简短成功反馈。
- 校验或保存失败时保留输入并在表单内显示错误，不关窗、不新增半成品。
- 取消按钮与 Escape 关闭；取消不写入数据。打开/取消/成功保存均不改变窗口 bounds/位置，不重置待办滚动位置（成功新增后可明确将对应日期组滚动到视口）。
- 弹层打开时遮罩仅覆盖日常组件内容区，标题栏和关闭/折叠控件行为明确；避免本地宿主 child window 下 Electron 原生 `window.confirm` 跑到其他层。焦点在关闭后返回新增按钮。
- 窄宽度下表单垂直布局，按钮不溢出；仍保持固定外部尺寸。
- 只新增待办表单按需显示；编辑既有待办可复用同一编辑组件并传已有数据，不能另做逻辑不一致的保存路径。

## 7. 设置、持久化与旧偏好

- 日常组件继续只有一个启用开关；取消所有宽高滑杆、尺寸数字输入、可拖边框说明和 resize 控件。
- 新版配置将 `width/height` 作为程序常量。可以从 V2 store 读取旧字段供诊断/迁移记录，但其值不影响创建、resize、恢复或 bounds save；不为固定尺寸改写 `startup/weather/dailySuggestions`。
- `state.daily` 只需稳定保存 `x/y/collapsed`。若为兼容暂时保留 width/height 字段，每次 normalize 输出常量值，任何 renderer 输入尺寸都不能覆盖常量。
- 保持 V1→V2 三组件设置迁移；本修复可使用 `settingsVersion:3` 表示 V2→V3 的组件几何变更。迁移不改业务数据，不清理 store/Cookie/vault，不覆盖只读/高版本 store。
- V3 初次读取保留 V2 日常组件的当前位置与折叠状态，忽略 V2 width/height 并套固定尺寸。若日常组件坐标无效才按可见区域重定位；有效坐标不得仅因固定尺寸调整被丢弃。
- 设置迁移幂等；第一次保存 V3 成功后重启不再迁移，不再拿 legacy 尺寸复位。迁移失败 UI 明确提示；不在每次启动时重置 defaults。

## 8. 文件级修改范围

| 文件 | 方案中的修改方向 |
|---|---|
| `source/electron/widget-manager.js` | 单一 start/show 生命周期；固定宽高；禁 resize；位置专用持久化；host restore 保留 live position；取消按 stale bounds 定期 reset |
| `source/electron/desktop-settings.js` | 固定尺寸常量、V3 设置规范化与 V2→V3 迁移；只保存/校验位置与折叠状态 |
| `source/electron/main.js` | 确保加载配置后初始化 enabled daily；窗口显示独立于 auth/sync；trace 受控 debug flag；不让异步流程重复隐藏/创建 |
| `source/electron/desktop-host.js`、`source/native/desktop-host/desktop_host.cc` | host generation、attach/detach 坐标同步、保存 live DIP bounds、移除 resize style/interaction；避免重挂恢复陈旧 rectangle |
| `source/src/components/widgets/WidgetShell.vue` | 标题栏保留拖动/折叠/隐藏；外缘不可 resize，不绘制 resize 手柄 |
| `source/src/components/widgets/WidgetDaily.vue` | 根布局固定高、禁整体滚动；天气与提示保持全显示；清理根部 overflow |
| `source/src/components/widgets/DailyTodoPanel.vue` | 新建按钮触发编辑 dialog；列表独立 scroll；常态不显示新建字段 |
| `source/src/components/widgets/DailyTimelinePanel.vue` | 时间线列表独立 scroll；固定显示标题/日期范围/操作 toolbar |
| `source/src/widgets.css` | root/content/panel overflow:hidden；两个 list scroller；固定尺寸下 flex/grid min-height:0；dialog 在窗口内 |
| `source/electron/preload.js`、`source/src/lib/api.js` | 若改位置 IPC 名称则同步白名单/fallback；不再暴露无用的 size mutation API |
| `source/scripts/logic.test.mjs` | 固定尺寸归一化、V2→V3 保位迁移、host reattach bounds、可见状态机单元覆盖 |
| `source/scripts/debug-v2-ui.mjs` 或新增 debug script | 首次冷启动显示、超过一分钟复位监测、模块滚动、待办 dialog、固定尺寸操作级测试 |
| `docs/DESKTOP_WIDGETS_V2_DEBUG_REPORT_2026-12-02.md`、`docs/AGENT_HANDOFF_OPTIMIZATION.md` | 新增修复及真实验证证据，不覆盖 V2 原始历史结果 |

实施 agent 应先检查实际命名和调用点；此表是边界不是要求机械改名。native 事件、renderer UI、持久化之间的跨层修复需要重启 Electron，不能只用 Vite HMR 验收。

## 9. 实施阶段

### 阶段 0：复现与基线

- 保留当前脏工作区，不 reset/checkout、不删除真实 store；如需要数据只用合成 fixture 和临时 userData。
- 运行 `npm run test:logic`、`npm run build`，另按现有 package script 构建 native module，记录结果。
- 新增生命周期 trace 后复现“冷启动不显示”和“拖动/缩放后等待复位”；准确计时并记录 host 状态、bounds 写路径。
- 至少强制走一遍受控 host recovery 分支，但不杀用户真实 Explorer；通过 mock host 或独立测试窗口驱动。

### 阶段 1：修复生命周期与坐标

- 统一 cold start show 状态机；确保 ready/load/attach 无论成功还是 fallback 最终有一次 showInactive。
- 修复 reattach 保留用户 live DIP position；固定窗口宽高；禁 native/Electron resize。
- 覆盖用户拖动、store 保存、重挂、系统恢复位置校正、show/hide 意图；先验证一分钟以上不回退。

### 阶段 2：固定尺寸布局

- 根据实际 CSS 计算容器预算并确认固定常量；root 不滚动，待办和时间线各自拥有 list scroller。
- 将待办列表与 timeline 列表分别设 `min-height:0`；检查 flex/grid 不被内容撑开。
- 新建待办字段移入按需打开的组件内 dialog/popover，初始只显示新增按钮。

### 阶段 3：回归与记录

- 跑逻辑测试、构建、Electron fixture 和完整 OS 验收；按实际结果逐项更新状态。
- 同时验收桌面宿主 attached 与失败回退的普通窗口模式。
- 在 V2 调试报告追加本修复章节；报告不包含真实业务标题、ID、URL、Cookie 或精确坐标。精确 synthetic bounds 可用于测试，但采用固定虚构坐标。

## 10. 验收矩阵

### 启动

- 全新空 fixture + `enabled.daily=true`：应用启动后组件自动出现一次，无设置开关操作；主窗口仍按启动配置隐藏/显示。
- V2 已有组件设置首次迁移到 V3：daily 开启时初次显示；daily 明确关闭时不创建显示；迁移消息不挡住组件模块。
- native attach 成功、超时、失败回退三种状态都能显示日常组件并正确呈现 integration status。
- ready-to-show 延迟/renderer load failure/自动登录和启动同步延迟不造成多窗口、漏显示或主窗口抢焦点。
- 关闭组件后再托盘显示能显示；仅重启应用开机时 enabled 组件正确显示。用户当次主动隐藏后，不被 host timer 偷偷显示。

### bounds 与固定尺寸

- 启动、拖动后、折叠、展开、host check、故障重挂、display metrics 变更、托盘恢复、应用重启分别记录位置和尺寸。
- 固定展开尺寸全程相同；折叠尺寸固定；手柄/边缘无法 resize；任何 `update-bounds` renderer 调用不能改变宽高。
- 拖动至合成位置，跨过 1.5 秒 suppress 窗口和至少 5 次 12 秒 host checks，并人工/模拟触发一次 host detach/reattach：屏幕 live x/y 与 settings x/y 不发生回退，且 bounds 操作日志能解释每一次位置更新。
- 冷启动位置、重挂位置、store 位置相同；多显示器移除时仅在原屏位置失效后移入可见区域，不定时回默认右上角。
- 重复事件/快速 hide-show/disable-enable 不创建多计时器或多个 daily 窗口，退出后不遗留 host watcher。

### 布局与滚动

- 100% / 125% / 150% 缩放下固定组件外框完整显示在目标环境；标题栏、天气、提示、待办头部/新增按钮、时间线头部/范围按钮均完整可见且不重叠。
- 根页面、根 `widget-content`、daily root 无可滚动 overflow；滚轮作用在待办列表时只有待办 list `scrollTop` 改变，作用在 timeline 时只有 timeline list 改变。
- 产生大量合成待办与任务：两块列表各自可完整滚动到末尾，另一模块不跟随移动；短列表和空列表没有多余滚动条。
- 天气状态多行、长待办备注/标题、30 天任务列表较长、窗口折叠展开均不使 bounds 变化，不遮挡其它模块标题或控制。
- 输入法、日期 picker、city selector、键盘焦点在固定尺寸和 host attached 下可操作。

### 待办新建表单

- 初始 DOM/截图中只有“＋新增待办”按钮，没有展示空标题/日期/备注/颜色字段。
- 点击后显示完整可操作编辑界面并聚焦标题；取消/Escape 返回按钮常态，数据不写入。
- 合法保存后只新增一条记录，关闭编辑界面，当前适用待办列表/本地建议及时刷新。
- 标题空白/超长/非法日期/备注过长/store 只读/保存失败时显示错误并保留草稿，不新增记录、不改变外框尺寸。
- 编辑既有待办、删除确认与完成恢复不受此次新增表单隐藏影响。
- 快速连击新增/保存不产生两条重复待办；跨窗口更新不清空正在编辑草稿。

### 回归/安全

- 现有待办日历、主待办管理、甘特视图、本地建议自动轮播、天气定位/城市、托盘、登录/启动同步单独回归。
- 不改变启动自动同步默认值、已选课程、不接入模型、不启用任何学习通写入。
- 原生模块仅对 daily 窗口生效；不修改或隐藏 Explorer/桌面图标，不影响主窗口、登录窗口和作业详情窗口。
- 测试仅操作临时 fixture/userData。不得覆盖、迁移测试或清理用户真实 `assignment-assistant-store.json`、Cookie 或 vault。

## 11. 测试命令和待办列表

```powershell
Set-Location <PROJECT_PATH>
npm run test:logic
npm run build
npm run build:native
```

安装依赖时使用当前 lockfile，不升级 Electron 或重写 package-lock。`build:native` 若仅当前 Windows 工具链可用，记录所需 Visual Studio/MSVC 组件。实际 electron/native 运行和 host recovery 验收不能被上述 renderer build 代替。

实现前必须先报告：基线 test/build 结果；冷启动漏显示具体丢失事件；窗口 bounds 回退具体调用者；固定 DIP 尺寸是否适配目标显示器；拟改文件。用户审核本方案前不要修改产品代码。

## 12. 方案决定

- 外部尺寸固定，保留拖动和记忆位置，移除 resize。
- 根窗口及组件容器不可上下滑；只有待办列表和作业/学习时间线列表可内部上下滑。
- 常态仅显示“＋新增待办”，点击后打开新增/编辑界面。
- 首次自动显示使用统一幂等启动状态机；延时 bounds 复位先验证 12 秒 host watch → detach/attach 的故障链，并按真实 live 全局位置恢复。
- 仍只维护单一日常组件；设置/天气/启动/本地提示和显示桌面行为沿用 V2 已确认需求。
- 本方案已通过并按上述决定完成首轮实施；新增需求另行更新方案。

## 13. 实施记录（2026-12-02）

- 设置版本升级为 V3。V2 迁移保留 daily 的有效 `x/y`、折叠状态、视图范围和桌面适配偏好，忽略旧尺寸并写入固定 `460×720`；折叠高度固定 `48`。
- Electron daily 窗口禁用 resize，bounds 更新入口仅接受位置；展开/折叠、显示器校正和 bounds 保存使用固定尺寸。ready-to-show 监听先于页面加载注册，同一窗口幂等执行 attach/show；ready 前用户关闭会记录隐藏意图。
- Win32 detach 前刷新 live rect，再恢复原 parent；child style 清除 thick frame。host recovery 快照当前实时 bounds，重挂后保留位置并保存。
- 日常组件根部禁止纵向滚动；待办与任务时间线各自使用内部滚动容器。待办新增与编辑共用一个按需打开的表单，常态只显示“＋新增待办”，支持 Escape 取消。
- 逻辑测试新增固定几何和 V2→V3 迁移覆盖；UI debug script 更新为验证尺寸、滚动边界和待办表单状态。
- 验证：`npm run test:logic` 30/30、`npm run build` 与 fallback 模式隔离 Electron UI fixture 通过。`npm run build:native` 未能开始编译，node-gyp 找不到本机 Python。真实 Electron/Win32 host recovery、DPI 与 native attach 下手动拖动验收尚未完成，不记作通过。
