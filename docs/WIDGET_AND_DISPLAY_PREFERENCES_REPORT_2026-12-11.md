# 课程与作业屏蔽、字号、组件模块与显示缩放实施记录

- 实施日期：2026-12-11
- 依据：`docs/WIDGET_AND_DISPLAY_PREFERENCES_PLAN.md`
- 范围：`source/`；保留工作区已有改动；验证全部使用隔离 userData 与合成 fixture
- 提交/发布：已纳入本地提交；未推送、未重新打包

## 1. 结论

| 阶段 | 状态 | 说明 |
|---|---|---|
| A 配置契约、V5 迁移、IPC、预览 fallback、跨窗口广播与失败回滚 | 完成 | 老配置可读；V4 → V5 不出现三窗合并提示；写入失败恢复原值 |
| B 可见数据、作业列表/设置管理、甘特与组件接入、日历移位 | 完成 | D1、D7 本机通过；同步范围、原始记录与本地待办保留 |
| C 软件/组件字号、四模块添加/移除/拖动、共享字号样式 | 完成 | D3–D6 本机通过；字号、范围、模块、位置分别持久化 |
| D 客户区物理像素边界、选屏、有效最小尺寸、运行时事件 | 代码与静态审查完成 | D2 全部标记为“待异机验证”，本机未运行 DPI 专项 |

## 2. 设置契约与迁移

业务库仍为 schema 3，只把 `settings.desktopWidgets.settingsVersion` 升到 5。

| 字段 | 默认值 | 说明 |
|---|---|---|
| `settings.visibility.hiddenCourseIds` | `[]` | 原始课程 ID 字符串，去重、拒绝空串/非字符串 |
| `settings.visibility.hiddenAssignmentIds` | `[]` | 原始作业 ID；课程恢复后仍单独生效 |
| `settings.appearance.fontPercent` | `100` | 软件字号 80–150，10% 一档 |
| `desktopWidgets.view.fontPercentOverride` | `null` | `null` 表示跟随软件字号；否则 80–150 的绝对档位 |
| `desktopWidgets.view.modules` | `["weather","suggestions","todo","timeline"]` | 有序列表同时表达可见性与顺序；显式 `[]` 保留 |

- V1、V2、V3、V4 迁移保留既有位置、展开宽高、折叠、视图范围、桌面适配开关和 `legacyV1`；V4 不触发合并通知。
- 存储值非法时回退字段默认值；写入接口对非 10% 档位、未知模块、未知操作、非法 ID 返回错误。
- `LocalStore.setSetting()` 在 `save()` 失败时恢复原值与 `updatedAt`，避免下一次成功保存带入失败变更。
- `widgets:update-view` 只接受范围与字数覆盖字段；`modules` 必须走 `widgets:change-module`。
- 模块操作由主进程按最新列表计算：重复添加幂等；已移除模块的过期 move 不会复活；目标模块不存在时报错。

## 3. 七项需求

### 3.1 课程与作业屏蔽

- 新增 `electron/visibility.js`：每次查询用两组 ID 构建 Set；作业可见条件为 `!hiddenCourseIds.has(courseId) && !hiddenAssignmentIds.has(id)`。
- 主进程新增 `courses:list-visible`、`assignments:list-visible`、`visibility:get-catalog`、`visibility:set-item`；主窗口可管理，daily 组件可读取可见作业。
- `WorkListView.vue` 拆分“浏览课程”（可见）与“同步候选课程”（完整）；课程选择被屏蔽时程序化回退“全部课程”，不触发同步范围补选；异步作业加载带请求序号；`data:changed(visibility)` 同时刷新课程、清单和作业，缓存正文对应条目不可见时关闭弹窗。
- 作业行与课程选择器旁提供屏蔽操作；作业页顶部另有常驻“课程屏蔽”入口，弹层列出全部课程、支持搜索和逐项屏蔽/恢复；空结果提供“管理屏蔽”入口。
- 设置页新增“课程与作业屏蔽”面板：课程/作业两个可搜索清单、“仅看已屏蔽”、逐项恢复；显示“随课程屏蔽”和独立屏蔽来源；已从缓存淘汰的隐藏 ID 仍以占位行允许恢复。
- `GanttView.vue` 周图、半年图、时间未知/仅截止列表全部使用可见作业；`WidgetDaily.vue` 时间线与今日提示使用同一可见集合。
- 屏蔽只影响展示：同步、合并、容量淘汰、时间读取、缓存正文和同步日志仍按原始记录工作。

### 3.2 跟随系统缩放（仅代码与静态审查）

- 原生契约升级为 v2：`getClientScreenBounds` / `setClientScreenBounds` 读写客户区**屏幕物理像素**，移除按窗口比例重复乘除；导出 `apiVersion: 2` 与 `boundsUnits: "screen-physical-client"`。旧 `.node` 缺少契约时自动回退普通窗口。
- `desktop-host.js` 拒绝旧契约；`widget-manager.js` 在唯一边界用 `screen.screenToDipRect(null, rect)` 读取、`screen.dipToScreenRect(null, rect)` 写入，管理器、持久化与 fallback 全程使用 DIP。
- `resolveWidgetBounds()` 重写为：先按保存位置与最大交集选目标屏，再按该屏 `workArea` 限制尺寸；工作区小于最小尺寸时允许实际客户区临时缩小，保存的展开偏好不变。
- 创建、应用、恢复、折叠展开与系统变化统一使用有效最小尺寸；`display-added/removed/metrics-changed` 合并为一次修正；自动修正不持久化，`autoConstrained` 标记防止隐藏/退出把临时受限尺寸写回偏好。
- 拖动每帧按目标矩形选屏、限制、吸附，松手提交；DPI 修正期间抑制 bounds 回写；未在渲染层使用 `devicePixelRatio` 参与坐标计算。标题栏拖动与八向缩放在检测到 `devicePixelRatio` 变化（跨屏）时重建指针基准，避免 `screenX/Y` 跳变。

### 3.3 桌面组件字号

- `WidgetShell.vue` 标题栏加入 A− / A+、当前百分比与“跟随软件字号”；按钮带“减小/增大组件字号”可访问名称，80/150 时禁用。
- `WidgetApp.vue` 持有软件字号与组件覆盖，计算有效字号并只设置一次根字号；先订阅后请求，连续点按以本地目标累加、串行发送，旧回包不能覆盖新选择；失败时回读权威快照。
- 示例行为已验证：100 → A+ 110 → 150 上限；软件 120、组件 130 时软件改 110 组件仍 130；“跟随”回到 110。

### 3.4 软件字号

- 设置页新增“外观”面板：80–150 档位、当前百分比、“恢复 100%”。
- `App.vue` / `WidgetApp.vue` 在根文档应用字号；`styles.css`、`widgets.css` 的 `font-size` 全部改为 rem（16px 基数），100% 时保持原字号；甘特条块/日期标签增加 rem 覆盖。
- 布局尺寸、窗口 bounds、吸附阈值与缩放手柄仍用各自布局单位，不受字号影响。

### 3.5 模块添加、移除与拖动

- `WidgetDaily.vue` 按有序模块 ID 渲染，模块 ID 作为 key；天气/提示保持原内容与状态，待办/时间线继续用原组件并分配剩余空间滚动。
- 固定工具区提供【添加模块】与“编辑布局”；添加菜单只列未显示模块；四项全在时入口禁用并提示“已添加全部模块”；显式空布局显示中央添加入口。
- 编辑态每张卡片提供专用拖动柄、上移/下移与移除；Pointer Events 按 `clientY` 与相邻卡片中线计算插入点，拖动只改临时布局，松手提交一次；Escape、pointercancel、失焦、卸载恢复；未保存表单移除前确认放弃。
- 数据与布局解耦：仅留今日提示仍可使用可见作业/待办/天气数据；天气模块移除不清理城市/坐标，两个相关模块都不在时不发起组件天气读取；提示模块移除立即停止轮播，加回按当前设置重启。

### 3.6 主界面日历移位

- `GanttView.vue` 日历移到长期任务半年图之后、时间未知区之前：周图与图例 → 长期图 → 待办日历 → 时间未知/仅截止；数据源、月份选择、日面板与变更回调不变。
- `debug-todo-color-ui.mjs` 旧断言改为比较长期区、日历、未知区顺序，并断言日历只出现一次。

## 4. 修改文件

新增：

- `source/electron/visibility.js`
- `source/src/lib/font-scale.js`
- `source/src/components/VisibilitySettings.vue`
- `source/src/components/AppearanceSettings.vue`
- `source/scripts/debug-v5-features.mjs`
- 本文件

修改：

- 主进程/桥接：`electron/desktop-settings.js`、`electron/store.js`、`electron/widget-manager.js`、`electron/main.js`、`electron/preload.js`、`electron/desktop-host.js`
- 原生：`native/desktop-host/desktop_host.cc`
- 渲染层：`src/lib/api.js`、`src/App.vue`、`src/WidgetApp.vue`、`src/components/WorkListView.vue`、`src/components/GanttView.vue`、`src/components/SettingsView.vue`、`src/components/DesktopWidgetSettings.vue`、`src/components/widgets/WidgetShell.vue`、`src/components/widgets/WidgetDaily.vue`、`src/components/widgets/DailyTodoPanel.vue`、`src/components/widgets/DailyTimelinePanel.vue`、`src/styles.css`、`src/widgets.css`
- 测试/脚本：`scripts/logic.test.mjs`、`scripts/debug-v2-ui.mjs`、`scripts/debug-todo-color-ui.mjs`

## 5. 执行命令与结果

环境：Windows 10.0.26200 x64；Node 24.22.2；Electron 45.3.x；隔离 userData `%TEMP%\xxt-electron-debug\userdata`；启动参数包含 `ASSIGNMENT_ASSISTANT_SKIP_LOGIN=1`、`ASSIGNMENT_ASSISTANT_SKIP_LAUNCH_SYNC=1`、`ASSIGNMENT_ASSISTANT_SKIP_AUTH_CHECK=1`；普通界面验证时把 fixture 的 `desktopIntegration.enabled` 设为 false，未运行原生挂载/DPI 专项。

| 命令/操作 | 结果 |
|---|---|
| `npm run test:logic` | 41/41 通过（含 V5 迁移、空模块、字号档位、屏蔽组合、目录占位、重复添加/过期 move、保存失败回滚） |
| `npm run build` | 通过，45 modules；`dist/index.html` + `dist/widget.html` |
| `npm run build:native` | 通过；模块导出 `apiVersion=2`、`boundsUnits=screen-physical-client`、读写函数存在 |
| `node scripts/debug-v2-ui.mjs` | 通过：V4→V5、四模块、待办/学习任务、轮播、折叠 720→48→720、设置页；0 console error |
| `DEBUG_CDP_PORT=9250 node scripts/debug-todo-color-ui.mjs` | 通过：日历仅一次且位于长期区之后、未知区之前；颜色/管理页计数同步；0 异常 |
| `DEBUG_CDP_PORT=9250 node scripts/debug-v5-features.mjs` | 通过：屏蔽课程/作业与恢复、主界面/作业列表/组件一致；字号 80–150 与跟随；窄窗 360×640、150% 下工具条与保存按钮可达；拖动/取消/键盘/表单保持；空布局、重复添加、仅留提示、重新添加保留数据；0 console error |
| 重启验证 1 | 空模块、a3 屏蔽、跟随 100%、窗口 120,120/460×720 均恢复；切 120% 后两窗口根字号 19.2px；设置页屏蔽清单显示“期中测试/已屏蔽/恢复/仅看已屏蔽” |
| 重启验证 2 | 软件 120% 与组件独立 130% 同时恢复（主窗 19.2px、组件 20.8px），空布局仍为空；复位后恢复四项与 100% |
| 模块顺序重启 | 提交 `timeline,weather,suggestions,todo` 后重启，DOM 与持久化顺序一致 |
| `DEBUG_CDP_PORT=9250 node scripts/debug-v4-resize.mjs` | 通过：最小/最大、折叠展开、内部滚动 |
| `DEBUG_CDP_PORT=9250 node scripts/debug-v4-drag-snap.mjs` | 通过：实时拖动、四边吸附、折叠拖动、恢复 |
| `DEBUG_CDP_PORT=9250 node scripts/debug-v2-migration.mjs` | 通过：V1 三窗合并到 V5，位置 (60,70)、折叠、启动/天气/轮播偏好保留，通知一次 |
| 清理 | 结束隔离 Electron/Vite；删除 `%TEMP%\xxt-electron-debug` 与测试截图；生产 userData 未触碰 |

## 6. 未验证 / 待异机验证

1. **D2 系统缩放全部待异机**：100/125/150/200% 单屏改档；混合 DPI 双屏左右跨屏、负坐标、热拔插；attached 与 fallback 两种模式；展开、折叠、手动调过尺寸、重启、宿主重挂。本机未切换系统缩放、未模拟显示器/DPI 事件、未运行 attached 挂载路径。
2. 真实物理鼠标拖动、中文 IME、Explorer 重启、任务栏“显示桌面”仍未验收（沿用历史未验项）。
3. 组件原生 attached 路径只做静态审查；打包前需重新 `npm run build:native` 并生成安装包，安装包 DPI 行为待异机复核。
4. 极窄/极矮窗口与 150% 组合下，待办编辑器已改为覆盖内容区且可滚动；真实设备上的触控/IME 表现仍需人工确认。
5. 大字模式下甘特条块标签可能因 SVG 宽度不足而截断，属于现有图表行为，未做标签重排之外的新布局算法。
