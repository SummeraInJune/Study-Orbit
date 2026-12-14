# 日常组件缩放与桌面边缘吸附开发方案

- 编制日期：2026-12-02
- 目标代码：`source/`
- 当前基线：单一日常组件 V3；组件默认 `460 × 720 DIP`，折叠高度 `48 DIP`；当前 Electron 和 Win32 host 均禁用窗口 resize。
- 目标：用户可拖动日常组件边框改变大小，组件内容按比例/可用空间重新排布；拖动组件靠近当前显示器边界时，释放后自动对齐边界。
- 状态：已实施 V4；验证记录见文末及 `docs/DESKTOP_WIDGETS_RESIZE_SNAP_DEBUG_REPORT_2026-12-02.md`。
- 本方案只描述开发，不授权修改真实用户数据、登录数据、发布或打包。

## 1. 当前实现与改动范围

实现前应以当前代码为准，并检查 `git status`，不得覆盖工作区已有修改。关键实现位置：

- `source/electron/desktop-settings.js`：`SETTINGS_VERSION=3`；daily 的宽高最小值、最大值和默认值均固定为 `460×720`；`normalizeWidgetBounds()` 因此会把传入尺寸归一为常量。
- `source/electron/widget-manager.js`：`BrowserWindow` 设置 `resizable:false`，min/max 尺寸锁定；`applyWindowBounds()` 强制写入常量；`updateBounds()` 只接受 x/y；`setCollapsed()` 切换固定尺寸；move/resize 事件共享 bounds 保存逻辑；host 恢复按固定尺寸重挂。
- `source/native/desktop-host/desktop_host.cc`：attach 时将 Electron 窗口变为 `WS_CHILD`，并清掉 `WS_THICKFRAME`；native `SetGlobalBounds` 是 attached 模式最终应用窗口大小的位置。
- `source/electron/main.js` / `preload.js`：`widgets:update-bounds` 现有 IPC 暴露给组件窗口，主进程按 sender 权限校验后调用 `WidgetManager.updateBounds()`。
- `source/src/WidgetApp.vue`、`source/src/components/widgets/WidgetShell.vue`、`source/src/widgets.css`：组件标题栏拖动、折叠与内容视图。根容器固定 `height:100vh` 且隐藏溢出；待办与时间线各有独立滚动区。
- `source/electron/desktop-host.js`：native bridge 的 JS 封装。实现前阅读 `setGlobalBounds()`、`getGlobalBounds()` 和 detach/attach 边界语义。

本次不得重写桌面组件、待办、时间线、天气或桌面宿主。主要工作是在 V3 固定尺寸逻辑上有控制地恢复尺寸状态、实现组件内边缘 resize 手柄，并增加显示器边界吸附。

## 2. 产品行为

### 2.1 缩放

- 展开状态允许从四边和四角拖动边框缩放，共 8 个 resize 手柄；鼠标指针分别显示 `n/s/e/w/ne/nw/se/sw-resize`。
- 推荐用 renderer 自绘透明边缘手柄 + 受控 bounds IPC，实现 Electron fallback 与 native attached 两种窗口模式一致。不要只依赖操作系统非客户区边框：组件是 frameless 窗口，挂到桌面后又被改为 child HWND，系统边框命中测试未必可靠。
- 默认尺寸仍为 `460×720 DIP`。第一版尺寸约束建议 `minWidth=360`、`minHeight=480`、`maxWidth=900`、`maxHeight=1200`。进入实现前以实际内容布局做一次最小尺寸视觉验收；若必要可调边界，但必须将最终常量和理由写入实施记录。
- 拖动过程中窗口尺寸实时变化，renderer 内容随容器可用宽高重排。结束缩放后保存尺寸和位置，退出重启后恢复。
- 展开状态尺寸与位置分别持久化。折叠仍采用 `48 DIP` 内容高度；折叠时不开放 resize 手柄，组件宽度保留用户最近一次展开宽度。展开后恢复最近一次展开高度和宽度。
- 不提供单独的设置页尺寸表单；边框拖动是唯一尺寸调整入口。

### 2.2 内容适配

- 窗口改变宽高不能引起根节点滚动、窗口反复增长或模块遮挡。
- 天气和今日提示、待办与时间线标题/操作区随空间排布；大量待办和任务继续只在 `.todo-list` 与 `.timeline-list` 内滚动。
- 中等及以上宽度优先维持纵向模块布局；窄宽度可在经过验收的断点下收紧间距、隐藏非必要装饰或将天气信息紧凑排布。不要无条件把待办和时间线改为并排，因为高度较小时会严重挤压列表。
- 窗口低于可读布局的最小尺寸时由 resize clamp 阻止，不允许 CSS 内容被压至不可操作。
- 新增待办、编辑待办、天气城市选择和任务新增表单仍在有限内容区内工作；打开表单不自动扩大窗口。
- 长标题使用已有省略/换行策略；操作按钮保持可访问，不得被压缩到不可点击。

### 2.3 吸附

- 组件拖动结束时，若矩形边缘距当前目标显示器桌面边界不超过 `12 DIP`，将最近的对应边吸附到该边。
- 组件 resize 结束时执行相同吸附，便于通过拖边改变尺寸并贴齐显示器边缘。
- 吸附四边：显示器左、上、右、下边界。组件贴右/下边时使用 `display.bounds` 的右/下坐标减去组件宽/高；不能把宽高当成坐标。
- 用 `display.bounds` 作为“桌面边框”的基准，吸附到物理显示区域边缘（包括任务栏占用区域），不使用 `workArea`。显示器识别、坐标和尺寸必须处于同一 DIP 坐标系。若设计者确认“桌面边框”实际想指非任务栏工作区，则再改用 `workArea`，不可混用两者。
- 用组件窗口中心点所在显示器作为目标；若中心点在显示器外或显示器布局重叠，通过与各 `display.bounds` 最大相交面积选显示器。支持负 x/y 的副屏。
- 对同一显示器的横纵方向分别比较最近边缘；在吸附阈值内时吸附，距离不满足时维持原位置。吸附后通过统一 bounds apply 路径更新窗口，随后保存最终 global DIP bounds。
- 不将窗口强制吸附到边缘；只在阈值内吸附。正常拖放在屏幕中间不应移动。
- 默认不新增开关。阈值先固定为 `12 DIP`，常量集中管理，后续可在设置中开放。

## 3. 技术设计

### 3.1 统一尺寸模型及迁移

1. 将 `WIDGET_META.daily` 从固定尺寸元数据改为有界可变尺寸：保留默认值 `460×720`，设定 min/max；collapsed height 仍为 `48`。
2. 升级 settings version 至 V4。V3 的 `state.daily.width/height` 因历史实现固定为 `460×720`，可直接作为 V4 初始展开尺寸；不可从 `legacyV1` 覆盖 V3 用户当前 x/y、展开/折叠状态或业务设置。
3. V1/V2 老配置仍沿已有迁移链走到 V3，再由 V3→V4 执行一次迁移。迁移必须幂等，保留 enabled、位置、collapsed、视图、桌面适配和业务域设置。
4. V4 `normalizeWidgetBounds()` 按 min/max clamp `x/y/width/height`，而不是把尺寸强制为常量；x/y 保持整数 global DIP。无效/缺失尺寸使用默认值。
5. 折叠时的当前窗口高度不是展开尺寸。规范状态中的 `height` 永远存最近的展开高度；设置 collapsed 只切换当前显示高度，不能把 `48` 覆盖到展开 height。
6. 尺寸更新只接受有限数字并由主进程重新 clamp；renderer 不得直接写 store。更新 payload 的 x/y/width/height 均为候选值，最终合法值由 `WidgetManager` 计算。
7. 不碰 `assignment-assistant-store.json` 中的课程、作业、待办、认证或 Cookie 数据。只通过现有设置域持久化 `desktopWidgets`。

建议验证的纯逻辑测试：

- V3→V4 将 `460×720` 保留为初始可缩放尺寸，设置 version 升至 4。
- 迁移后再次启动不重复迁移。
- 尺寸低于最小、高于最大、非数字、NaN/Infinity 输入均归一到安全边界/默认值。
- 折叠不覆盖保存的展开宽高；展开恢复最后的宽高。
- 窗口和显示器坐标有负值时 clamp / snap 计算正确。

### 3.2 resize 输入与 IPC

采用“renderer resize 手柄 + 主进程 bounds IPC”路径，以同时覆盖 fallback 和桌面 host child HWND：

1. 在 `WidgetShell.vue` 或 `WidgetApp.vue` 的根级添加 8 个绝对定位的透明 resize 手柄。手柄只在展开状态展示，位于组件最外边缘，z-index 高于内容；按钮、表单、标题栏交互区不得被手柄遮挡。每个 handle 设置方向和 accessible label。
2. pointerdown 记录指针屏幕坐标和窗口起始 bounds；pointermove 基于拖动方向计算新 x/y/width/height，并按 min/max 限制；pointerup/pointercancel 结束本轮操作。按住 `Alt` 不作为首版必要功能。
3. Pointer Events 期间捕获指针，确保离开窗口边界后仍持续调整；处理窗口失焦、pointercancel、组件关闭和折叠时的清理，避免卡在 resizing 状态。
4. 将 resize 初始 bounds 从主进程快照提供给窗口，或基于 `screenX/screenY` 和安全 IPC 的当前窗口 bounds；禁止 renderer 猜测 host local coordinates。首先检查当前 `getWidgetState` 是否已回传窗口 bounds；如果没有，增加只读字段。
5. 主进程增加或扩展安全的 resize IPC。继续验证 sender 属于 daily widget；尺寸只能给自己的组件更新。优先拆分 `widgets:resize` 与 `widgets:update-position`，避免 renderer 通过任意 IPC payload 越权控制其他窗口。
6. 频繁 pointermove 不应每次写磁盘。resize 期间由 renderer 用 `requestAnimationFrame` 节流 IPC（每帧最多一次）以达到视觉实时响应；主进程只 apply live bounds，不立即 persist。resize 结束提交一次最终 bounds 持久化；另保留现有 debounce 与 `flushBounds()` 用于意外关闭/隐藏兜底。
7. `BrowserWindow` 从 `resizable:false` 改为可由 renderer 手柄驱动尺寸变化。Electron 的 min/max native constraint 可设为对应合法边界，但 attached child mode 的保证仍由主进程尺寸校验和 native `SetWindowPos` 负责。不要重新启用厚系统边框作为唯一交互入口。
8. 检查 collapsed 的单一高度行为：resize 手柄隐藏，切换折叠/展开时保留当前用户宽度及展开高度。

Pointer 计算：

- east: `width = start.width + dx`；
- west: `width = start.width - dx; x = start.x + dx`；
- south: `height = start.height + dy`；
- north: `height = start.height - dy; y = start.y + dy`；
- 四角同时套用对应横向和纵向规则。

达到 min/max 时，调整窗口边界时需修正对应 x/y，使拖动的反向边保持不动（例如从西边拖到最小宽度，右边不移动）。

### 3.3 Attached host 与 bounds

1. `WidgetManager.applyWindowBounds()` 不得再强制写固定 `defaultWidth/defaultHeight`。普通窗口和 attached 模式都应用经过 clamp 的完整尺寸；attached 模式必须调用 `desktopHost.setGlobalBounds({x,y,width,height})`。
2. 修订 `updateBounds()`、`persistWindowBounds()`、`setCollapsed()`、`clampToDisplays()`、`checkHost()` recovery、`maybeAttach()` 和 `restoreVisible()` 中所有固定宽高写入，确保使用 V4 可变展开尺寸。对 collapsed 当前高度单独派生，不能写回展开高度。
3. 检查 native `SetGlobalBounds`。须以目标 host 客户区为 SetWindowPos parent-local 坐标，同时确保传入 global DIP 经一致转换；不得把 screen pixel、Electron DIP、parent client pixel 混为一谈。当前 native 层还在屏幕像素与 host origin 之间换算；带尺寸一起验证后再复用。
4. host detach/recovery 前读取 live global bounds，含真实 width/height；re-attach 后恢复完整 live bounds，而非固定常量或 stale store。generation 与 bounds save debounce 需避免旧 resize 事件覆盖最新值。
5. native attach 目前清掉 `WS_THICKFRAME`。保持移除系统 resize frame，因为实际缩放由 renderer 手柄驱动；不要为了缩放盲目保留它，避免和自绘边框产生双重 resize 命中区。
6. attached 模式下对 `BrowserWindow.setBounds()` 与 `desktopHost.setGlobalBounds()` 的调用行为做实际 native fixture 验证，尤其确认 resize 期间不会 detach、改变坐标系或复位位置。

### 3.4 响应式组件布局

1. 外层 `.widget-root`、`.widget-content` 与 `.daily-panel` 继续 `box-sizing:border-box; min-width:0; min-height:0; overflow:hidden`；根视口尺寸使用容器 100%，不要基于窗口默认像素值写死高度。
2. 使用 `flex`/`grid` 分配天气/提示、待办和时间线空间；列表主体保持 `min-height:0; overflow-y:auto`。窗口较小时通过既定 minHeight 避免列表高度归零。
3. `.daily-panel` 可按高度使用 CSS container query（如果目标 Vite/CSS 支持及 WebView Chromium 版本确认）或由窗口 class/data 属性提供 `compact` 状态。优先 CSS 自适应，避免每一像素 resize 都有 Vue 状态 IPC。
4. 缩放改变时需适配标题、控制项、按钮换行和内容区；已有 `@media(max-width:355px)` 与固定展开宽度假设需要逐条检查并更新。
5. Resize handle 对主内容使用 `pointer-events:none`，只有 8 个手柄 `pointer-events:auto`；编辑弹层、select 下拉和其他交互不可被隐藏手柄挡住。
6. 动态天气、提示轮播、表单展开和列表变多不能改变窗口 bounds；只有用户边框 resize 操作能改变宽高。

### 3.5 显示器边缘吸附

1. 新增纯函数，例如 `snapBoundsToDisplay(bounds, displays, threshold=12)`，放在 `desktop-settings.js` 或独立纯模块；不引入新依赖。
2. 先选择目标显示器：优先 bounds 中心点所在 display；否则选择矩形交集面积最大的 display；如果没有交集，交由 display clamp 按现有默认显示器规则处理。
3. 对目标 `display.bounds` 计算四条候选距离：
   - `abs(bounds.x - display.x)`
   - `abs(bounds.y - display.y)`
   - `abs(display.x + display.width - (bounds.x + bounds.width))`
   - `abs(display.y + display.height - (bounds.y + bounds.height))`
4. 水平轴和垂直轴分别选择阈值内最近的一条边；可同时对齐一个竖边和一个横边形成角吸附。若同一轴出现等距候选，用窗口中心所在边或不移动当前值作为稳定 tie-break，避免跳动。
5. 完成拖动或 resize 后统一调用 `clamp -> snap -> clamp -> apply -> persist`。第二次 clamp 防止宽高变化或尺寸上限令另一侧越出屏幕。只允许对最终 bounds 做一次 apply，避免反复抖动。
6. 输入时不连续执行吸附；采用 `move/resize` 安静窗口或明确 `pointerup` 提交后吸附。Electron `move` 事件可能在拖动中多次触发，使用短 debounce（约 100–160 ms）并在事件继续发生时重置 timer。renderer resize 由明确 pointerup 触发提交。
7. 标题栏当前依赖 Chromium `-webkit-app-region: drag`，renderer 未接收标题栏 pointer lifecycle。为了让标题栏移动也可靠触发 snap，优先在 main process 为 `move` 事件加 debounce；这一路同时适用于鼠标拖动标题栏和 renderer resize。resize 提交 IPC 可立即 snap，并取消 move timer。
8. display-added/removed/metrics-changed 仍按现有 clamp 处理，同时应用吸附只应是当前位置本来就在阈值内的可预测结果；不得显示隐藏中的窗口或把窗口移到主屏默认位置。
9. 限定目标是当前显示器屏幕边界。若组件跨显示器，拖动结束按中心点所属屏幕确定 snap target；多屏相邻边界也是各自 display 边界，不能误把两屏接缝解释为整个虚拟桌面外边界。

可选增强不列入首版：拖动期间实时显示吸附预览线/实时吸附。它需要捕捉 native child HWND 的 `WM_MOVING`/`WM_WINDOWPOSCHANGING` 或 renderer 标题栏 pointer 生命周期，Win32 child host 与 Electron frameless 标题栏的消息行为尚无可靠证据，实施成本和回归面明显更高。先完成释放后吸附，若手动操作反馈不自然，再单独评审实时吸附。

## 4. 开发步骤与文件责任

### 阶段 A：规则和设置

- `desktop-settings.js`：settings V4、可变尺寸约束、V3→V4 migration、尺寸 clamp、snap 纯函数。
- `scripts/logic.test.mjs`：加入迁移、尺寸边界、折叠保留展开尺寸、多屏负坐标、四向/角落吸附、超阈值不吸附等逻辑覆盖。
- 此阶段完成后先跑 `npm run test:logic`。

### 阶段 B：窗口与持久化

- `widget-manager.js`：恢复 resize 能力；移除固定尺寸强制值；支持 live apply、提交 persist、折叠尺寸保持、display clamp、resize/move debounce、host recovery 完整 bounds。
- `main.js`、`preload.js`：安全 resize/commit bridge，sender/type 校验；读状态只暴露必要的当前 bounds。
- `desktop-host.js`、`desktop_host.cc`：验证 global bounds 的尺寸变更语义；保留 `WS_THICKFRAME` 移除，不让 native 边框和 renderer 手柄冲突。
- 更新 fake BrowserWindow/DesktopHost fixture，保证 fallback 和 attached 模式都覆盖。

### 阶段 C：边框交互和内容适配

- `WidgetShell.vue` 或 `WidgetApp.vue`：8 个 resize handles、Pointer Events lifecycle、方向约束、ESC/pointercancel/失焦清理、提交尺寸。
- `widgets.css`：边缘 hit area、焦点与指针样式、层级、compact layout、响应式文本和面板间距；保证根节点无滚动。
- 真实合成数据 UI fixture：极窄/默认/最大宽度与高度、长标题、空列表/长列表、表单打开、天气状态。

### 阶段 D：桌面手动验收

- native addon 构建后分别验证 fallback 和 attached。
- attached 模式需从 8 个方向缩放、拖动靠近四边/角、运行多个 host watch 周期、隐藏/显示、折叠/展开、重启应用，确认 bounds 持久化稳定。
- 验收当前显示器和带负坐标的副屏；确认任务栏是否被遮挡与产品选择一致。
- 更新调试报告和 handoff 中的未验证项，不能把逻辑 fixture 通过写成真实 Win32 验收通过。

## 5. 验收标准

### 缩放与布局

- 8 个 resize 方向均能以鼠标按住边缘连续缩放；min/max 生效，不出现尺寸跳变或边界漂移。
- 窗口实时改变大小；待办/时间线列表按可用高度伸缩；超出仅在各自列表滚动；根窗口和整个 daily 面板没有意外滚动条。
- 天气、今日提示、模块标题与关键按钮不重叠、不被 resize handle 遮挡；窄窗口下文字可读，输入及城市选择可操作。
- 折叠态高度保持 48 DIP；缩放后的宽度与展开高度在折叠/展开后正确保留。
- resize 后立即读回 bounds、等待 1.5 秒、超过 5 次 host watch、重启应用，x/y/width/height 仍与最终提交状态一致。

### 吸附

- 组件边缘距离任意显示器边缘 `<=12 DIP` 时释放，组件对应边与显示器边界误差不超过 1 DIP。
- 距离 `>12 DIP` 时保持释放位置，不发生可见跳动。
- 角落近边同时水平/垂直吸附；边界阈值临界值前后结果稳定。
- 对负坐标副屏、顶部/左侧副屏、不同尺寸显示器正确；不会被误吸附到主屏边缘。
- 拖动与 resize 后的位置和尺寸保存一致，重启不回弹。

### 稳定性与安全

- renderer 不能通过 bounds IPC 操作主窗口或其它窗口；宽高受主进程 min/max 校验。
- resize 高频操作期间无磁盘写入风暴；结束时只提交最终状态。
- host recovery、Explorer 重启、display metrics change 不复位用户尺寸或位置。
- 自动测试不使用真实账户、Cookie、真实课程或真实作业数据。

## 6. 复杂度与决策

推荐范围为“renderer 8 边缘手柄 + 主进程实时 bounds apply/最终提交 + 释放后显示器边缘吸附”。它沿用现有 BrowserWindow、IPC、bounds 持久化和 native `SetGlobalBounds`，不需增加依赖，也不要求重新实现 Win32 resize 消息循环。主要风险集中在 attached child HWND 尺寸更新和 Electron DIP/native host 坐标转换，可通过现有隔离 fixture 和手动 Windows 验收收敛。

不建议首版实现拖动过程中对 WorkerW 子窗口做实时吸附，也不建议同时支持系统厚边框与 renderer resize 手柄。这会增加原生消息钩子、双重命中处理和多 DPI 回归成本，对“靠近边框自动对齐”的释放后行为没有必要。

## 7. 运行与验证命令

从 `source/` 目录执行：

```text
npm run test:logic
npm run build
npm run debug:fixture
```

Native host 验收另需本机 Python 与 Windows C++ Build Tools 可用：

```text
npm run build:native
```

测试启动必须使用临时 `ASSIGNMENT_ASSISTANT_USER_DATA`，跳过真实认证与启动同步；禁止清理或覆盖生产 `%APPDATA%` 数据。逻辑测试和 renderer fallback fixture 不能代替 native attached、人手操作、混合 DPI 或 Explorer 恢复验收。

## 8. 交接给实现 Agent

1. 开始前核对当前源代码和工作区变更，尤其确认 V3 固定尺寸修复后是否又有新改动。
2. 先完成 V4 几何规则和纯逻辑测试，再做窗口与 IPC，最后添加 resize handles 与 CSS。
3. 每完成一阶段运行对应测试；开发 renderer 时启动应用必须使用隔离临时 userData。
4. 不提交、不推送、不发布；不执行破坏性 git 操作。
5. 不在日志、截图或报告中写入课程名、作业标题、ID、URL、Cookie 或账号信息。
6. 实施完成后在调试报告逐项标记：逻辑测试、build、fallback UI、native attached resize、snap、多屏/负坐标、长期 host recovery、重启恢复；未实际验证的项目明确留作待验。

## 9. 实施记录（2026-12-02）

- 已完成 V4：`SETTINGS_VERSION=4`，默认 `460×720`，范围 `360×640` 至 `900×1200`，折叠高度 48。最低高度由建议的 480 调整为 640：实测 480 时两个内部列表被压缩到不可操作；640 时两端标题/操作与列表均可达，根面板不滚动。
- V1/V2/V3 迁移到 V4，保留位置、折叠、视图、桌面适配及启动/天气/轮播偏好；迁移幂等。
- `widget-manager` 已恢复可变尺寸、实时 apply、最终 commit、折叠保留展开宽高、display clamp、12 DIP 吸附、host 恢复保留 live bounds；`widgets:resize` 只允许 daily 自身。
- `WidgetResizeHandles` 提供 8 个 renderer 边缘手柄；CSS 使用透明 no-drag 命中区，展开时可见，折叠时隐藏。
- 隔离 fixture 验证：33/33 逻辑测试、构建/native 构建、8 方向手柄、min/max、四边吸附、阈值外不吸附、折叠/展开、重启恢复、根面板无滚动、两个列表内部滚动。详见 `docs/DESKTOP_WIDGETS_RESIZE_SNAP_DEBUG_REPORT_2026-12-02.md`。
- 未完成：真实物理鼠标/中文 IME/日期城市下拉人工验收、多 DPI/多屏负坐标、Explorer 重启、任务栏显示桌面、打包 native `.node` 加载。脚本通过不等于真实 Win32 交互全部通过。
