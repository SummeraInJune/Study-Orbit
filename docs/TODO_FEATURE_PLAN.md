# 待办日历与管理页开发方案

- 日期：2026-12-01
- 状态：已实施（2026-12-01）；模拟 UI 验收通过，待真实数据人工验收
- 目标代码：`<PROJECT_PATH>`
- 依据：当前 Electron + Vue 代码副本；实施前仍需检查当时的源文件和工作树

## 1. 目标与边界

在现有作业甘特主视图下增加按月浏览的待办日历；用户可以在某天新增一条或多条待办，填写标题和可选备注，也可以从日历直接编辑或完成/删除待办。现有导航中增加“待办”独立页面，用于搜索、筛选和批量管理所有待办。

待办是用户本地创建的日期事项，与学习通作业和已有“自添学习任务”分开保存。待办不进入作业甘特图，不触发学习通同步，不自动变成有开始/结束时间的任务。

本次只做本地持久化 CRUD 和界面，不新增网络/API 调用，不提交/上传作业、不操作学习通账号，不恢复 AI 功能。不增加通知权限、系统提醒、重复规则、优先级、分类/标签、时间段或跨设备同步；如后续需要，应单独提出需求。

## 2. 交互约定

### 2.1 主界面甘特图上方的日历

将月历放在 `GanttView.vue` 的周甘特图（含周工具栏、图例和时段说明）上方；长期任务区域和时间未知列表仍保留原有位置与功能。该位置由 2026-12-01 追加调整确定，见第 11 节。

月历包含：

- 标题“待办日历”、当前年月、上一月/本月/下一月按钮。
- 星期标题按周一至周日排列，与当前周甘特按周一开始的习惯一致。
- 6 行以内的完整月格；补齐上月/下月的相邻日期，明确弱化非本月日期。
- 当天有清晰但克制的标记；选中日期另有焦点样式。
- 每格显示待办数量和有限数量的标题摘要；超过可显示数时显示“另有 N 项”，避免撑高日历行。
- “新增待办”按钮默认打开今天的日事项面板；点击任意日期则选中该日并打开同一面板。
- 点击某条待办进入编辑；编辑中可改日期，因此允许从月历把待办移到其他日期。
- 无待办日期显示轻量空状态；月历本身始终可创建第一条待办。

日事项面板推荐使用现有 modal 视觉模式，标题显示具体日期。面板内容是该日待办列表、完成切换、编辑和删除入口，以及“新增待办”命令。新增/编辑表单含必填标题、可选多行备注、日期选择器、完成状态（仅编辑时）。保存成功后关闭表单或返回日事项面板，并立即刷新月历计数与标题；删除需二次确认。

月历无需额外日历依赖。用 Vue 模板和 CSS Grid 构建日期格，避免引入大型日历库。

### 2.2 待办管理页面与导航

当前应用在 `App.vue` 使用左侧 `.rail` 导航按钮切换主视图，响应式窄屏时该 rail 横向滚动。方案将“右栏新增待办界面”按现有应用结构实现为新增导航入口“待办”，点击后在主工作区打开管理页；不另外造第二个右侧面板。如果产品意图是固定右侧抽屉，应在实现开始前调整此交互决定，因为它会改变整体布局和所有视图宽度。

建议导航顺序（2026-12-01 追加调整）：作业甘特图、作业列表、自添学习任务、待办、设置。当前导航宽度有限，缩窄视图下用短标签/tooltip 或允许横向滚动，确保“待办”入口可见、可聚焦。

待办页面提供：

- 页面标题和“新增待办”按钮。
- 关键词搜索：标题和备注，不搜索内部 ID。
- 日期范围筛选：全部、今天、未来、已过期、已完成；已过期定义为日期早于本地今天且未完成。
- 日期排序：默认日期升序，日期相同按创建时间升序；支持切换升/降序。
- 按日期分组，组头显示日期、星期和当天未完成/总数；空结果提示并提供清除筛选操作。
- 每行显示完成复选框、标题、日期、备注摘要、编辑和删除操作；备注较长时折叠/换行，不破坏列表列宽。
- 编辑/删除复用与日历一致的 TodoEditor，避免两套表单逻辑。
- 完成待办保留在本地数据中，可通过筛选查看/重新打开；不自动清理历史记录。

不要求首版批量删除。若沿用 `ManualTasksView` 的选择栏设计会增加状态和误操作风险，单条 CRUD 足以完成当前描述的管理需求。

## 3. 数据模型

待办记录建议为：

```js
{
  id: "todo:<uuid>",
  date: "YYYY-MM-DD",       // 本地日历日期，不存时区或时间
  title: "必填标题",
  note: "可选备注",
  color: "#8fb7ff",         // 可选自定义颜色，缺省为默认色
  completed: false,
  createdAt: "ISO timestamp",
  updatedAt: "ISO timestamp"
}
```

约束：

- 一个日期可以有多条待办。
- 日期以本机本地日期的 `YYYY-MM-DD` 作为日键；不要将日期先转成 UTC 再截取，以免跨时区前后移动一天。
- 标题 trim 后必填，建议上限 120 个 Unicode 字符；备注 trim 后可为空，建议上限 2000 个 Unicode 字符。字符上限可调整，但 renderer 和 main process 必须共用一致规则。
- `id` 由主进程使用 `crypto.randomUUID()` 生成，渲染层不能指定或覆盖 ID/时间戳。
- `color` 可选，接受 `#RRGGBB`（大小写均可，保存为小写）；缺省/空值使用默认色 `#8fb7ff`。旧记录没有该字段时按默认色显示，不强制迁移；编辑保存后写入。
- `completed` 必须是 boolean；不接受任意字符串或 truthy 值。
- 排序依赖 `date`、`createdAt`，更新时间仅用于显示/同步本地状态。
- 待办 ID 前缀 `todo:`，不得与 `manual:` 或课程作业 ID 混用。

### Schema 兼容

`electron/store.js` 实施前 `SCHEMA_VERSION` 为 2；本功能提升为 3，并给初始状态、读取状态和 `clearAll()` 补上 `todos: []`。`color` 是可选字段，不额外提升 schema。

- 读取 schema v2 文件时保留 courses、assignments、manualTasks、syncLogs、settings 全部原内容，只把缺失的 `todos` 视为空数组；首次正常写入时写出 schemaVersion 3。
- 对 schemaVersion 大于当前版本的保护逻辑保持原样：进入只读保护，不能将未知新版本数据降级或覆盖。
- `clearAll()` 的语义是清除全部本地业务数据，因此实现时一并清空 todos；不要把这个逻辑接到登录 Cookie 清理操作上。
- 不通过启动时自动重写数据文件来迁移，遵循当前 store 的延迟写入模式。
- 本地真实 store 含真实作业数据。开发和测试必须优先使用临时 userData/fixture；禁止用生产真实 store 做迁移实验、清空或覆盖。

## 4. 架构与代码改动清单

### 4.1 Store / 主进程

在 `electron/store.js` 为 todos 添加：

- `listTodos()`：返回拷贝，按 date、createdAt 稳定排序。
- `addTodo(input)`：生成 ID/timestamps，写入并返回纯数据对象。
- `updateTodo(id, patch)`：只更新允许字段，更新 updatedAt；不存在时返回 null。
- `deleteTodo(id)`：删除指定项，返回是否找到。
- 如页面需要轻量状态切换，允许通过 `updateTodo(id, { completed })` 完成，不另造 toggle API。

在 `electron/main.js` 注册窄权限 IPC：

- `todos:list`
- `todos:add`
- `todos:update`
- `todos:delete`

每个写 handler 都在主进程规范化并校验参数：纯对象、有效本地日期、标题长度、备注长度、完成状态类型、ID 为 `todo:` 前缀。禁止渲染层传入时间戳或任意 store patch。对不存在记录返回可辨识的失败结果；保存错误转换为 `{ ok: false, error }`，不能无声丢失。

日期验证应严格检查年月日合法且 round-trip 相同（例如拒绝 2026-02-31），不能只靠宽松 `Date.parse()`。规范化本地日期时基于本地年月日构造，确保 UI 和 store 同一语义。

### 4.2 Preload / Renderer API

在 `electron/preload.js` 只暴露必要接口：`listTodos`、`addTodo`、`updateTodo`、`deleteTodo`。在 `src/lib/api.js` 提供浏览器 fallback，和其他本地数据功能一致地返回空列表/不支持保存的错误结果。renderer 使用结构化纯对象通过 IPC，不传 Vue Proxy。

### 4.3 新 UI 文件

推荐新增：

- `src/components/TodoCalendar.vue`：月历格、月份导航、日期摘要和日期选择/新增事件；只负责展示与发事件，或通过受控 props 接收 todos。
- `src/components/TodoDayPanel.vue`：指定日期事项列表与新增入口。
- `src/components/TodoEditor.vue`：新建/编辑表单，唯一的标题/备注/日期/完成状态校验入口。
- `src/components/TodosView.vue`：待办管理页，负责加载、过滤、分组、排序和 CRUD 编排。
- `src/lib/todo.js`：纯函数，建议包含日期键生成/验证、月份格生成、过滤、分组、排序与校验规则。

如果团队希望减少组件文件，可把 TodoDayPanel 合入 TodoCalendar；但 Editor 应由日历与管理页共用，不要复制表单。

修改现有：

- `src/App.vue`：注册 `TodosView`，增加 `todo` view id 和导航入口。
- `src/components/GanttView.vue`：加载待办并在指定位置挂载 TodoCalendar；从 TodoCalendar 接收新增/编辑/删除/完成事件或刷新列表。
- `src/styles.css`：补日历网格、选中日、今天、非本月、计数、待办摘要、详情列表和响应式样式；沿用 `--bg`、`--panel`、`--line`、`--text`、`--muted`、`--accent`，保持低对比装饰、清晰聚焦态。复用已有按钮、表单和 modal 视觉，避免卡片套卡片。
- `electron/store.js`、`electron/main.js`、`electron/preload.js`、`src/lib/api.js`：数据链路与 schema。
- `scripts/logic.test.mjs`：加入纯日期/月历模型与 store CRUD/迁移测试。

## 5. 状态刷新与交互生命周期

当前 `App.vue` 根据选择销毁并重新挂载当前 view（没有 keep-alive）。首版可沿用这一生命周期：`GanttView`、`TodosView` 各自在 `onMounted` 调用 `api.listTodos()`；从管理页切回甘特页时会重新加载，不需要跨视图全局 event bus。

同一组件内完成 CRUD 后必须重新读取 list，或以 IPC 返回的规范化对象更新本地状态；不能只关闭弹窗而不刷新。日期被编辑到当前月之外时：保存后关闭日期面板，月历显示计数更新；不强制跳转月份，给出已保存反馈即可。

月历跨月单元格点击应切换到对应月份并打开该日期。月份变更仅移动日历，不影响周甘特当前周或半年视图的分页状态。点击 TodoEditor 内部不得触发底层日期格点击；modal 按 Escape/取消关闭且不保存；删除必须由明确按钮触发。

表单重复点击保存需禁用按钮，避免重复插入；IPC 调用失败保留表单输入并展示错误。组件卸载时清理事件监听（如未来添加）。

## 6. 实施阶段

### 阶段 1：数据与纯逻辑

1. 确认当前副本实际代码和 schema version。
2. 在 `todo.js` 实现日期键、严格日期验证、本月 42 格模型、过滤/分组/排序纯函数。
3. 扩展 store 至 schema 3 和 todos CRUD；新增临时文件 store 测试，覆盖 v2 文件加载、保留既有数据、增改删、无效 ID、只读 store 防护、clearAll 语义。
4. 添加 main IPC 的参数规范化/白名单校验及 preload/API/fallback。

### 阶段 2：甘特页内日历

1. 实现 TodoCalendar、TodoDayPanel、TodoEditor。
2. 在甘特周图下方挂载月历并接通新增、跨月点击、完成切换、编辑、删除。
3. 验证空月份、单日多条、长标题、长备注、6 周月份和窄窗口布局。

### 阶段 3：待办管理页

1. 新增 TodosView 并接入 App 导航。
2. 实现搜索、日期范围筛选、完成筛选、分组、排序和单条 CRUD。
3. 验证日历与管理页在来回切换后看到同一数据；完成状态和备注一致。

### 阶段 4：回归与文档

1. 运行 `npm run test:logic`、`npm run build`。
2. 用 `debug:fixture` 或专用临时 userData 做 Electron IPC/页面联调，禁止直接让调试 fixture 覆盖真实 `assignment-assistant-store.json`。
3. 做人工窗口验收：常规尺寸、窄窗口、月份切换、日事项编辑和删除确认、键盘操作。
4. 更新本方案实施记录和调试报告，只记录合成数据与汇总结果，不写真实课程名、作业标题、ID、URL 或 Cookie。

## 7. 测试与验收标准

### 纯逻辑 / Store

- 月历正确生成周一开头的 35 或 42 个有效日期格，跨年跨月边界正确。
- 本地日期键不受 UTC 偏移影响；闰年 2 月合法，非法日期被拒绝。
- 同一天可有多条待办，排序稳定；修改日期后新分组正确。
- 标题必填/trim/最大长度有效，备注可空且上限有效；completed 只接受 boolean。
- v2 JSON 打开后 courses、assignments、manualTasks、settings 等数据逐项保留，todos 为空；schema 3 写入可重新加载。
- 高版本 store 仍是只读，不因 todos 接入而被覆盖；store 写入失败时 IPC 返回错误。
- add/update/delete 和缺失 ID 的返回语义一致；`clearAll()` 会清空 todos，但登录清理不会影响 store。

### UI / 集成

- 甘特主视图中日历位置在周图下方、长期任务前；月历上日期/待办计数正确。
- 点击有待办的日期可查看列表；点击任一条可编辑标题、备注、日期、完成状态；点击空日期可以新增。
- 新增、修改、完成切换、删除立即反映在日历和管理页；跨视图来回切换不会丢失或显示旧状态。
- 管理页能搜索标题/备注，筛选今天/未来/逾期/已完成，按日期排序并按日分组；清空筛选能恢复完整列表。
- 空状态、长文本、6 周月份、日期跨月、没有作业数据、没有待办数据均可用。
- 键盘 Tab 可达导航、日期格、完成框、表单按钮；焦点样式可辨识；Escape 关闭弹窗而不误保存。
- 不触发任何学习通 IPC/网络请求；不影响作业列表、手动学习任务、同步进度、登录态或甘特图条块。

## 8. 风险与决策记录

- **待办与自添学习任务不合并**：自添任务具有 startTime/endTime/tag 并进入甘特；待办是单日 date + note + completed。合并会要求修改甘特模型和现有管理页，增加本次变更面。
- **允许同日多条**：符合日常清单使用，不把“一天只能一条”作为隐含限制。
- **首版只支持日期，不支持具体时间**：需求说“为每一天添加”，带时间提醒需另行设计。
- **完成状态纳入首版**：这是待办管理的基本闭环；完成项仍保留，不自动删除。
- **“右栏”按现有 rail 解释**：实际应用当前导航在左侧；新增待办导航路由到主工作区。若需要固定右侧抽屉，这属于另一个布局决策。
- **不加新依赖**：月历所需能力由纯日期逻辑和 CSS Grid 覆盖。

## 9. 交给实施 Agent 的启动指令

先读取本方案和 `docs/AGENT_HANDOFF_OPTIMIZATION.md`、`docs/DEBUG_REPORT_2026-11-30.md`，并检查当前 `source/` 代码。此工作区没有 `.git`；不要提交、推送、发布。不要假设 `<ORIGINAL_PROJECT_PATH>` 与此副本一致，也不要整仓覆盖原始仓库。

真实 userData 中的 `assignment-assistant-store.json` 含用户真实作业数据，未经用户明确授权不得删除、覆盖或拿来做 schema 测试。使用临时 userData 和合成 fixture。Cookie 当前已清理，不能尝试自动登录；任何真实页面验证都由用户手动登录后发起。

按阶段 1 到 4 实施；每阶段运行相应纯逻辑测试/构建。修改 Electron 主进程、preload 或 store 后重启 Electron；记录结果时不要泄露课程名、作业标题、ID、URL、Cookie 或账号信息。只实现本方案范围内的待办功能，不恢复 AI 功能。

## 10. 实施记录（2026-12-01）

阶段 1-4 已完成；未提交、未推送、未发布。

### 10.1 数据与主进程

- 新增 `electron/todo-utils.js`：严格本地日期验证、标题/备注长度（120/2000 Unicode 字符）、完成状态布尔校验、ID `todo:` 校验、稳定排序。
- `electron/store.js`：`SCHEMA_VERSION` 2→3；初始/读取/`clearAll()` 增加 `todos`；新增 `listTodos/addTodo/updateTodo/deleteTodo`；v2 文件保留 courses/assignments/manualTasks/syncLogs/settings，todos 视为空；高版本只读保护保持，todo 写入前检查只读。
- `electron/main.js`：新增 `todos:list/add/update/delete`，写操作在主进程规范化，缺失/非法 ID、非法日期、非法完成状态返回可辨识错误。
- `electron/preload.js` / `src/lib/api.js`：新增 `listTodos/addTodo/updateTodo/deleteTodo` 与浏览器 fallback。

### 10.2 UI

- 新增 `src/lib/todo.js`：本地日期键、严格日期校验、35/42 格周一开始月历、过滤/分组/排序、表单校验。
- 新增 `TodoEditor.vue`：新增/编辑共用表单，标题/备注/日期/完成状态，Escape 关闭，重复保存禁用。
- 新增 `TodoDayPanel.vue`：日期事项列表、完成切换、编辑、删除确认、新增入口。
- 新增 `TodoCalendar.vue`：月历、月份导航、今日/选中样式、每日计数与前 3 条摘要、跨月格跳转、日面板/编辑器编排。
- 新增 `TodosView.vue`：搜索标题/备注、全部/今天/未来/已过期/已完成筛选、日期升降序、按日分组、单条 CRUD。
- `App.vue`：新增“待办”导航，顺序为甘特、待办、作业列表、自添、设置；窄屏使用短标签。
- `GanttView.vue`：在周甘特图例/时段说明之后、长期任务之前挂载待办日历并加载 todos。
- `styles.css`：日历格、日面板、编辑器、管理页、窄屏样式。

### 10.3 验证结果

- `npm run test:logic`：18/18 通过；新增覆盖日期键/闰年/非法日期、35/42 格月历、渲染层与主进程校验一致性、筛选/分组/排序、v2→v3 迁移、CRUD、只读高版本、`clearAll`。
- `npm run build`：通过；30 modules，CSS 30.80 kB，JS 196.18 kB。
- Electron 合成 fixture 页面验收：12 月 35 格、今天 2 条；日面板 2 条；完成切换、新增、编辑、删除；管理页分组/搜索/已完成筛选/重置；跨视图计数一致。
- 追加排版/颜色验收：日历位于周工具栏和甘特图之前；导航为“作业甘特图、作业列表、自添学习任务、待办、设置”；日历条、日面板、管理行均显示自定义颜色；编辑器 6 个预设色 + 自定义取色器；修改 `#ff0000`/`#4ade80` 后持久化并立即刷新；0 console error / 0 exception。
- 补测：条点击进入编辑、Escape 关闭不保存、下一月 2027-01 的 35 格与 2027-01-10 待办、相邻月格跳转到 2026-11、窄屏短导航；控制台 0 error / 0 exception。
- 主进程非法参数：非法日期、空标题、非布尔完成状态、非 `todo:` ID 均返回错误；编辑器空标题在渲染层拦截。
- 真实 `assignment-assistant-store.json` 未用于本功能测试；只使用 `<TEMP>` 合成 fixture，未触发学习通网络请求。
- 2026-12-01 真实登录+待办联合会话：用户手动登录成功，创建 1 条待办；关闭后 Cookie/缓存已清理，真实 store 保留 171875 字节、schema 3。真实 store 中该待办没有 `color` 字段，会按默认色显示，编辑保存后写入自定义颜色。
- 真实会话监测到的 53 个 renderer exception 事件已定位并修复：frappe-gantt 将含冒号的真实任务 ID 拼入 `.highlight-<task-id>` CSS 选择器，悬停条块时抛 `DOMException`；图表层改用安全 ID 并保留 `sourceId`。修复后真实 store 条块全部悬停 0 异常；`test:logic` 18/18、`build` 通过。详见 `docs/DEBUG_REPORT_REAL_SESSION_2026-12-01.md` 第 6 节。

### 10.4 未验证

- 真实用户数据的标题长度、大量待办、真实窗口手工验收。
- 跨午夜长时间打开时的“今天/已过期”自动刷新（代码有 60 秒时钟，未做真实等待验收）。
- 通知、提醒、重复规则、优先级、标签、时间段等均未实现，仍属后续需求。

## 11. 追加调整（2026-12-01）

### 11.1 排版

- 主界面：`TodoCalendar` 从周甘特图下方移到页面头部之后、周工具栏和甘特图之前；日历块增加上下间距。长期任务和时间未知列表位置不变。
- 导航：顺序改为作业甘特图、作业列表、自添学习任务、待办、设置；待办管理页入口位于自添学习任务下方，窄屏短标签保持不变。
- 文件：`src/components/GanttView.vue`、`src/App.vue`、`src/styles.css`。

### 11.2 自定义颜色

- 待办记录新增可选 `color`（`#RRGGBB`，保存小写）；默认 `#8fb7ff`；缺省/空值使用默认色。
- 主进程 `todo-utils.js` 规范化并校验颜色；store/IPC/渲染层契约同步扩展；旧记录没有 color 时按默认色显示，编辑保存后写入，不强制迁移、不提升 schema。
- `TodoEditor.vue` 增加 `type=color` 取色器和 6 个预设色；`TodoCalendar` 条块、`TodoDayPanel` 日事项、`TodosView` 管理行均显示自定义颜色。
- 回归：颜色越界/非 `#RRGGBB` 被主进程和渲染层拒绝；新增/编辑颜色持久化；既有默认色回退正常。

### 11.3 验证

- `npm run test:logic`：18/18 通过（含颜色校验、默认色、持久化）。
- `npm run build`：通过；30 modules，CSS 30.80 kB，JS 196.18 kB。
- Electron fixture：日历位于周工具栏/甘特之前；导航顺序正确；编辑器 6 个预设 + 自定义取色；`#ff0000` → `#4ade80` 保存后日历条、日面板、管理行同步；0 console error / 0 exception。
- 真实 store 现有 1 条待办没有 color 字段，界面按默认色显示；下次编辑保存后才会写入自定义颜色。

