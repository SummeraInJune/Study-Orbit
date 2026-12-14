# 学习通作业规划助手 v0.1.0 — 架构与开发交接

- 文档日期：2026-11-13
- 适用版本：v0.1.0 终版
- 项目位置：`<ORIGINAL_PROJECT_PATH>\`
- 交付位置：`<ORIGINAL_PROJECT_PATH>\`
- 当前定位：只读的作业规划/整理桌面应用；不提交作业、不上传作业、不修改账号信息。
- 本文给后续 agent 的用途：先读本文建立全局认识，再按第 12 节运行、第 11 节处理已知问题。

---

## 1. 当前状态与范围

### 1.1 已完成

- Electron + Vue 桌面应用骨架。
- 学习通官方登录窗口、Cookie 加密保存/恢复、可选加密账密自动填充。
- 课程刷新、作业同步、多课程同步范围、同步日志。
- 作业列表、全部课程筛选、标题/课程/状态搜索。
- 作业详情读取、起止/作答时间解析、本地内容结构化查看。
- 周甘特图（每天 08/16/24 三段）、长期任务半年图。
- 自添学习任务的新增/编辑/删除/筛选/批量操作。
- v0.1.0 便携版、NSIS 安装包、源码包和校验和。

### 1.2 已取消/归档

- AI 答疑、模型调用、Markdown/KaTeX 聊天侧栏：2026-11-13 已移除。
  - 代码、集成快照和方案：`<ORIGINAL_PROJECT_PATH>\`
  - 恢复说明：`ai-qa-archive/README.md`
- P6.1/P6.3/P6.4 模型功能：取消。
- P7 知识库、P8 后续本地资产/导入导出：不进入 v0.1.0。
- 通知、收件箱、消息功能：不在本项目范围。

### 1.3 重要边界

- 只读官方网页 DOM；不调用学习通内部 API。
- 不绕过验证码、2FA、设备确认、证书固定。
- 不提交作业、不答题、不上传作业正文或图片。
- API key（历史上 AI 测试用）曾从本地凭据文件读取，不属于本应用运行依赖；不要复制进源码、交付包、日志或 git。
- 本地数据默认保存在用户目录，不随安装包分发。

---

## 2. 架构总览

```text
┌─────────────────────────────────────────────────────────────┐
│ Renderer: Vue 3 + Vite（sandbox，无 Node）                   │
│ App.vue                                                     │
│  ├─ GanttView / GanttChart                                 │
│  ├─ WorkListView（同步/搜索/本地内容弹窗）                  │
│  ├─ ManualTasksView / ManualTaskEditor                      │
│  └─ SettingsView（登录/账密/读取限制）                      │
│         │                                                   │
│         │ src/lib/api.js（浏览器回退 + Electron API 封装）   │
│         ▼                                                   │
│ preload.js（contextBridge 暴露 assignmentApi）               │
└─────────┬───────────────────────────────────────────────────┘
          │ ipcRenderer.invoke（结构化克隆）
┌─────────▼───────────────────────────────────────────────────┐
│ Electron 主进程：electron/main.js                           │
│  ├─ BrowserWindow：主窗口、登录窗口、详情窗口               │
│  ├─ authSession = persist:assignment-assistant-auth         │
│  ├─ Adapters                                               │
│  │   ├─ auth.js / courses.js / work-list.js / work-detail.js│
│  │   └─ answer-time.js                                     │
│  ├─ LocalStore（JSON 原子写）                              │
│  └─ AuthVault（safeStorage 加密 Cookie/账密）               │
└─────────────────────────────────────────────────────────────┘
```

### 2.1 进程与窗口

- **主窗口**：Vue 应用；`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。
- **登录窗口**：加载学习通官方登录页；使用同一个 `authSession`。
- **详情窗口**：加载课程作业详情；读取正文/时间；关闭时视为取消。
- **隐藏窗口**：`withHiddenPage()` 用于登录检查、课程页、详情时间读取；不显示 UI。

### 2.2 数据流

1. 登录：登录窗口写入 `authSession` Cookie → 用户点“检查登录” → `checkAuth()` → `vault.saveCookies()`。
2. 刷新课程：隐藏页打开课程首页 → `collectCourses()` → `store.mergeCourses()`。
3. 同步作业：隐藏页打开课程 URL → 点击作业页签 → 等待 `/mooc2/work/list` iframe → 抓取列表 → `store.mergeAssignments()`。
4. 自动读时间：对需要更新的作业打开隐藏详情页 → `readWorkTime()` → `store.updateAssignment()`。
5. 打开详情：可见详情窗口 → `extractWorkContent()` → 保存正文/图片/附件元数据。
6. 本地查看：WorkListView 的“查看内容”只读 store，不访问学习通。
7. 甘特/列表/自添任务：渲染层通过 IPC 读 store，并在前端做范围/筛选/排序。

---

## 3. 目录与关键文件

```text
assignment-assistant/
  electron/
    main.js                 Electron 启动、窗口、IPC、同步编排
    preload.js              contextBridge API
    store.js                JSON 本地库、合并、保留策略、迁移
    vault.js                safeStorage 加密 Cookie/账密
    adapters/
      auth.js               登录检查、隐藏页封装
      courses.js            课程链接提取
      work-list.js          作业列表/iframe 抓取
      work-detail.js        详情正文、时间、URL 白名单
      answer-time.js        作答时间解析
  src/
    App.vue                 四视图导航；无 AI 侧栏；两列布局
    components/
      GanttView.vue         周甘特 + 长期任务半年图 + 手动任务入口
      GanttChart.vue        frappe-gantt 封装/宽度校正
      WorkListView.vue      课程/同步/搜索/作业表/本地内容
      ManualTasksView.vue   自添任务管理页
      ManualTaskEditor.vue  任务编辑弹窗（甘特/管理页共用）
      SettingsView.vue      登录/账密/Cookie/读取限制
    lib/
      api.js                Electron API + 浏览器回退
      assignment.js         日期、长期任务、半年区间
      manual-task.js        手动任务时间格式/表单
      work-content.js       本地正文结构化解析
    styles.css              全局样式
    frappe-gantt.css        上游甘特 CSS 副本
  build/
    icon.png                图标源文件（1024×1024）
    icon.ico                Windows 图标（16/32/48/256）
  docs/                     方案、验证、许可、本文件
  dist/                     Vite 构建产物（不提交）
  index.html
  vite.config.mjs           base: "./"，端口 5181
  package.json
```

---

## 4. 登录、Cookie 与账号

### 4.1 登录

- `electron/main.js:153` `openLoginWindow()`：
  - 创建 `登录窗口`，`session: authSession`。
  - 加载 `LOGIN_URL = https://passport2.chaoxing.com/login?fid=12&space=2`。
  - 当前设置 `setWindowOpenHandler(() => ({ action: "deny" }))`，拒绝所有弹出窗口。
- `SettingsView.vue:71` 打开登录；`:77` 手动“检查登录”。
- `checkLogin()`（`adapters/auth.js`）打开隐藏首页，判断标题/正文/密码框；不是以某个固定 URL 成功为准。

### 4.2 Cookie 保存/恢复

- 加密仓：`AuthVault`（`electron/vault.js`）。
- 文件：`%APPDATA%\assignment-assistant\auth-vault.json`。
- 只保存 chaoxing.com/cn 域 Cookie；用 `safeStorage` 加密。
- `checkAuth()` 只有被调用时才 `vault.saveCookies()`。
- 启动时 `restoreCookies()` 恢复 Cookie，再 `checkAuth()`。
- 清除会话：`authSession.clearStorageData()` + `clearCache()`；账密仓另删。

### 4.3 当前已知风险

**用户登录后如果不点“检查登录”，Cookie 不会写入加密仓。** 当前这次运行可能还能用，但重启后可能提示“登录已失效”。见第 11 节 P0 修复建议。

---

## 5. 课程与作业同步

### 5.1 刷新课程

`electron/adapters/courses.js`：

- 打开 `https://mooc2-ans.chaoxing.com/visit/interaction`。
- 等待 `a[href*="/visit/stucoursemiddle"]`，最多约 10 秒。
- 通过课程链接、卡片文本、标题、进度提取课程。
- `strip` 课程 ID：优先 `courseid:clazzid`。

`main.js:281` `courses:refresh`：

- `collectCourses(authSession)` → `store.mergeCourses()`。
- 登录失效返回 `loginRequired`；未找到链接返回 warning。

### 5.2 同步作业

`electron/adapters/work-list.js`：

- 打开课程 URL。
- 找 `a[data-url]` 中包含 `/mooc2/work/list` 的入口并点击。
- 等待 `/mooc2/work/list` iframe（最多 15 秒）。
- 在 iframe 中读 `.main.task-list / .task-list`，行选择器 `.right-content / .overHidden2`。
- 从行 `data` 属性解析 `detailUrl`、`workId`。
- 标题中可解析 `Deadline/Dealine YYYY-MM-DD` 作为兜底截止时间。

`main.js:303` `works:sync`：

- 校验课程 URL 只允许 `mooc1.chaoxing.com` / `mooc2-ans.chaoxing.com`，路径必须匹配 `/visit/stucoursemiddle` 或 `/mooc2-ans/mycourse/stu`。
- `store.mergeAssignments()` 去重、合并、保留日志。
- 若自动读时间为开，对新增/缺时间/超过 24h 的作业调用 `readWorkTime()`。
- 返回 `added/updated/skipped/evicted/timeRead/timeWarnings`。

### 5.3 详情读取

`electron/adapters/work-detail.js`：

- URL 白名单：`mooc1.chaoxing.com` / `mooc2-ans.chaoxing.com`，路径必须匹配 `/mooc-ans/mooc2/work/` 或 `/mooc2/work/`。
- `readWorkTime`：隐藏页等待 3 秒，读取开始/截止/作答时间。
- `extractWorkContent`：可见详情页 `did-finish-load` 后等待 3 秒，从多个正文容器取最长文本；同时收集图片/附件元数据。
- 关闭详情窗口视为取消，不保存；竞态已处理（局部 win、closed、isDestroyed）。

### 5.4 时间来源优先级

`store.js` `timeSourceRank`：

```text
answer-time (3) > detail (2) > list-title (1) > 0
```

合并时高优先级时间不会被后续列表标题覆盖。

---

## 6. 本地数据模型与存储

### 6.1 路径

- 主数据：`%APPDATA%\assignment-assistant\assignment-assistant-store.json`
- 登录仓：`%APPDATA%\assignment-assistant\auth-vault.json`
- 会话分区：`persist:assignment-assistant-auth`
- 安装包/便携版不会携带这些数据。

### 6.2 Schema（当前 `SCHEMA_VERSION = 4`）

```text
{
  schemaVersion: 4,
  courses: [{
    id, title, summary, progress, url, collectedAt, lastSyncAt
  }],
  assignments: [{
    id, title, status, statusKind, time, startTime, deadline,
    timeSource, timeReadAt, detailUrl,
    courseId, courseName, kind, source, collectedAt, syncedAt,
    contentText, contentSource, contentReadAt, images[], attachments[]
  }],
  manualTasks: [{
    id, title, tag, note, startTime, endTime, color, createdAt, updatedAt
  }],
  habits: [{
    id, title, note, createdAt, updatedAt, archivedFromDate, archivePeriods[],
    scheduleVersions: [{ effectiveFrom, frequency, weekdays[] }]
  }],
  habitCheckins: [{
    id, habitId, date, completedAt
  }],
  syncLogs: [{
    at, courseId, courseName, added, updated, skipped, evicted,
    retentionWarning
  }],
  settings: { maxWorksPerCourse, maxWorksTotal, autoReadWorkTime, ... },
  updatedAt
}
```

### 6.3 合并/保留

- 原子写：临时文件 + rename/fallback copy。
- `mergeCourses`：按 id 合并；标题/URL/进度变化计更新。
- `mergeAssignments`：按作业 id 合并；新增/变更/跳过；保留高优先级时间。
- `applyRetention`：默认全局 300；未完成全部保留，超出时淘汰最旧已完成；未完成超限时保留全部并提示。
- 同步日志最多 100 条。

---

## 7. IPC / API 面

`electron/preload.js` 暴露 `window.assignmentApi`：

| 分组 | 方法 |
|---|---|
| 元信息 | `getMeta` |
| 登录 | `openLogin`, `checkLogin`, `restoreAuth`, `getAuthStatus`, `saveCredentials`, `clearCredentials`, `clearSession`, `deleteVault` |
| 课程 | `listCourses`, `refreshCourses` |
| 作业 | `syncWorks`, `listAssignments`, `getSyncLogs`, `openWorkDetail` |
| 手动任务 | `listManualTasks`, `addManualTask`, `updateManualTask`, `deleteManualTask`, `deleteManualTasks`, `bulkTagManualTasks` |
| 设置 | `getSetting`, `setSetting` |

主进程对应 IPC 在 `electron/main.js` `registerIpc()`。渲染层不直接访问 Node、文件系统、Cookie 或网络。

---

## 8. 前端结构与关键算法

### 8.1 App 与布局

`src/App.vue`：

- 四视图：作业甘特图、作业列表、自添学习任务、设置。
- 两列网格：左侧 218px 导航 + 主内容；1180px 以下 190px；980px 以下单列。
- 无 AI 侧栏、无拖动条、无模型状态。

### 8.2 甘特

`GanttView.vue`：

- 周视图：`weekStart` 起 7 天；`weekAssignments` 排除长期任务。
- 21 段：每天 0/8/16 点三段；`GanttChart.vue` 用 `step: "8h"`。
- `applyExactWidths()` 修正 frappe 的“按整天计算宽度”问题。
- 长期任务：`isLongTermAssignment()` = 实际起止严格超过一个自然月；只在半年图显示。
- 半年图：自然半年，`step: "1m"`；上一/本/下一半年。
- 手动任务与作业共用 `ManualTaskEditor`。
- 完成/待批阅/未完成/手动任务分色；时间未知单列。

### 8.3 作业列表

`WorkListView.vue`：

- `ALL_COURSES="__all__"`；默认全部课程。
- 搜索：标题/课程/状态，空格分词 AND，实时过滤。
- 同步范围：多选课程；顺序同步，聚合新增/更新/跳过/淘汰/读取时间。
- “查看内容”：只读本地 `contentText`，打开结构化/原文弹窗，不访问学习通。
- “打开官方详情”：打开详情窗口并重新读取；读取成功后只保存，不自动弹内容。
- `work-content.js` 解析题组/题目/代码/答案/解析；失败回退原文。

### 8.4 自添任务

- `ManualTasksView.vue`：关键词、标签、时间状态筛选；开始时间/排序；全选、批量删除、批量改标签。
- `ManualTaskEditor.vue`：新增/编辑共用的时间选择器 + 文本时间双模式；保存/删除。
- 数据 id 以 `manual:` 开头；主进程校验。

---

## 9. 依赖库与工具

### 9.1 运行依赖（package.json）

| 依赖 | 实际版本 | 用途 | 许可 |
|---|---:|---|---|
| Electron | 45.3.1 | 桌面壳、Chromium、Node | MIT |
| Vue | 3.5.45 | 渲染层 | MIT |
| frappe-gantt | 1.2.2 | 甘特图 | MIT |
| Vite | 8.3.8（dev） | 开发/构建 | MIT |
| @vitejs/plugin-vue | 6.0.10（dev） | Vue SFC 编译 | MIT |
| concurrently | 10.0.7（dev） | 同时启动 Vite/Electron | MIT |
| wait-on | 9.5.1（dev） | 等待 5181 端口 | MIT |

### 9.2 已移除的 AI 依赖（不在当前应用）

- `marked` 18.2.0、`dompurify` 3.4.17、`katex` 0.19.1。
- 只在 `ai-qa-archive/code/integration/package.json` 和历史方案中保留。

### 9.3 开发/打包工具

- Node.js 24.22.2；npm 11.19.0。
- Git Bash（Windows 10.0.26200 x64）；PowerShell 用于窗口/安装包/进程操作。
- Chromium DevTools Protocol：开发时 Electron 加 `--remote-debugging-port=9242`，用 CDP 做 DOM/交互验证；不要与 9222 等其他调试端口混用。
- 打包：手动复制 Electron `dist` + `resources/app`；NSIS 安装包用 `electron-builder 26.18.0 --prepackaged`。
- 图标：`png-to-ico`（PNG→ICO）、`rcedit`（EXE 图标/版本信息）。
- 压缩：PowerShell `Compress-Archive`；校验 `sha256sum`。
- npm 使用 `https://registry.npmmirror.com`；直连 npm 常很慢。

---

## 10. 开发进程

| 阶段 | 内容 | 状态 |
|---|---|---|
| P0 | 项目骨架、Electron/Vue/Vite、基础布局 | 完成 |
| P1 | 登录、Cookie、课程/作业同步、列表/详情 | 完成 |
| P2/P3/P4 | 手动任务、周甘特、读取限制、时间兜底 | 完成 |
| P5.1-P5.13 | 甘特细分/宽度、手动任务页、IPC 修复、作答时间、多课程、搜索、内容排版 | 完成 |
| P6.2T/P6.2U | AI 预选项/上下文/Markdown/KaTeX/题号工具 | 曾完成，2026-11-13 移除并归档 |
| P6.1/P6.3/P6.4 | 模型管理/下拉/双模型 | 取消 |
| P7 | 知识库 | 取消 |
| P8 | 本地资产/导入导出等扩展 | 取消 |
| v0.1.0 | 便携版 + NSIS 安装包 + 源码包 | 已交付 |

git：最新提交仍是 `c9fed24`；P5.1 之后大量改动和新增文件未提交。交付包是当前工作树快照，不是 git 提交产物。

---

## 11. 已解决问题与踩坑记录

| 问题 | 根因 | 处理 |
|---|---|---|
| 点击“查看详情”报 `An object could not be cloned.` | Vue Proxy 不能通过 Electron IPC 结构化克隆 | `api.openWorkDetail` 只发送 `{id, detailUrl}` 纯对象 |
| 甘特条上方黑条 | frappe-gantt 即使 `popup:false` 也创建 popup-wrapper | CSS 隐藏 `.popup-wrapper` |
| 1 小时任务显示成整天宽 | frappe `compute_duration()` 按整天计 | `applyExactWidths()` 按真实起止重算宽度 |
| 午夜结束任务被加 24h | frappe 对 end 在 00:00 的处理 | 保留隐藏引导任务在周日 00:00，避免跨天 |
| 自定义 gantt class 报错 | class 不能含空格 | 创建后 `bar.group.classList.add()` |
| 详情窗口关闭时报 destroyed/竞态 | 异步读取中窗口已销毁 | 局部 `win`、`closed`、`isDestroyed()`、cancel 结果 |
| 天文学作业没有起止时间 | 旧数据只读列表标题，没有作答时间 | 重新同步 + `answer-time` 解析 |
| 结构化正文 0 个题组 | 解析循环过早 `continue`，题组头未先识别 | 重排题组/题目/导语判断顺序 |
| Vite 构建被弯引号打断 | JS 中出现中文弯引号 | 改为直引号 |
| 修改甘特标签后页面仍旧 | Vite 模块缓存 | 重启 Vite |
| 多课程同步/长期任务 | 全部课程/半年图/保留策略 | `syncCourseIds`、`isLongTermAssignment`、`applyRetention` |
| Electron 主进程改动不生效 | 只热更新了渲染层 | 改 main/preload/store 后重启 Electron |
| Git Bash 中 `taskkill /PID` 路径被改写 | Git Bash 参数转换 | 用 PowerShell `Stop-Process` |
| Python 不可用 | 环境没有 Python | 改用 Node 脚本 / `node --input-type=module` |
| AI 免费模型 429 | 智谱免费档间歇限流 | 备用模型切换；该功能已归档 |
| Markdown 公式原样显示 | 未接 LaTeX 渲染 | AI 版本曾接 KaTeX；当前已移除 |
| 安装包体积大 | Electron/Chromium 运行时 | 仅保留 zh-CN/en-US 语言包；运行时去掉 icon.png；portable zip 约 140 MB |
| 安装包无签名 SmartScreen | 未购代码签名 | 交付说明提示；未伪造签名 |

---

## 12. 当前未解决问题（优先看）

### P0：新用户登录后容易“读不到作业”

代码位置：

- `src/components/WorkListView.vue:10`：`syncCourseIds` 默认空。
- `:57-67`：首次加载时 `syncSelectionReady` 已置 true；刷新课程后空范围仍是空。
- `:95-101`：范围为空时 `syncWorks()` 直接拒绝。
- `:276`：范围为 0 时同步按钮禁用。
- `SettingsView.vue:71-95`：登录后没有自动刷新课程，也没有自动保存 Cookie。

可能表现：

- 登录成功，但作业列表 0 条；
- “同步范围 · 0 门”，同步按钮灰色；
- 用户没有意识到要先“刷新课程”再“同步范围”；
- 重启后提示登录失效（如果从未点“检查登录”）。

建议修复：

1. `loadCourses()` 后如果 `syncCourseIds` 为空，自动选中全部课程（或当前课程）。
2. 登录成功后自动 `refreshCourses()`，并提示用户去同步。
3. 登录窗口关闭或检测到登录成功时自动 `checkAuth()` 保存 Cookie。
4. 无课程/无范围时显示可操作的空状态，而不是只禁用按钮。

### P1：作业页适配器依赖固定页面结构

- `courses.js:15-19` 找 `/visit/stucoursemiddle` 链接。
- `work-list.js:100` 找 `a[data-url]`，`:111` 找 `/mooc2/work/list` iframe，`:124-128` 找 `.task-list`。
- 新版课程页或 iframe 结构变化时，会返回“未找到课程链接/没有作业页签/列表未加载”。

建议：多 frame 搜索、更多选择器、按 courseId/clazzId 构造备用作业列表 URL、保留失败阶段信息。

### P1：登录弹窗全部拒绝

`main.js:174` 拒绝登录窗口所有新窗口；如果官方登录依赖弹窗，可能登录流程不完整。建议只允许同源认证弹窗。

### P2：P5.5b 甘特冒号 ID 警告

开发版控制台可能出现 frappe-gantt 对 `manual:<uuid>` 的选择器警告；不影响时间写入。若后续处理，使用安全的 DOM 查询/转义，不要用冒号 ID 直接拼选择器。

---

## 13. 开发、运行与打包

### 13.1 开发

```bash
cd <ORIGINAL_PROJECT_PATH>
npm install --registry=https://registry.npmmirror.com
npm run dev
```

- Vite：`http://localhost:5181`
- Electron 调试：`npx electron . --remote-debugging-port=9242`
- 改 `electron/main.js`、`preload.js`、`store.js`、adapters 后必须重启 Electron。
- 浏览器预览 `http://localhost:5181` 没有 Electron API，功能会回退/提示。

### 13.2 构建

```bash
npm run build
```

输出：`dist/`（`base: "./"`，可直接被 Electron `loadFile` 加载）。

### 13.3 手动便携打包

1. `npm run build`。
2. 复制 `node_modules/electron/dist/*` 到便携目录。
3. 创建 `resources/app/`，放入：
   - `electron/`
   - `dist/`
   - `package.json`
   - `build/icon.ico`（运行时只需 ico，不需要 icon.png）
4. 重命名 `electron.exe` → `AssignmentAssistant.exe`。
5. 用 `rcedit` 设置 icon/版本信息。
6. 运行时只保留 `locales/zh-CN.pak`、`locales/en-US.pak`。

### 13.4 NSIS 安装包

- 使用裁剪后的便携目录作为 `--prepackaged`。
- 安装目录中的 exe 名必须与 `productName` 一致（安装器当前用 `学习通作业规划助手.exe`）。
- 配置：`electron-builder --win nsis --prepackaged <stage>`；`nsis.oneClick=false`、`allowToChangeInstallationDirectory=true`、桌面/开始菜单快捷方式。
- 产物约 109 MB；未签名，Windows 可能 SmartScreen 提示。

### 13.5 图标

```bash
# 从 1024×1024 PNG 生成 ICO（16/32/48/256）
node --input-type=module -e "import pngToIco from 'png-to-ico'; ..."
```

- 源文件：`build/icon.png`（源码包保留）
- 运行时：`build/icon.ico`（安装包/便携版）
- `rcedit` 设置 exe 图标和 `FileDescription/ProductName`。

### 13.6 数据路径与清理

- `%APPDATA%\assignment-assistant\assignment-assistant-store.json`
- `%APPDATA%\assignment-assistant\auth-vault.json`
- `%APPDATA%\assignment-assistant\Network\Cookies`
- 清理：退出应用后删除整个 `assignment-assistant` 用户数据目录即可（会同时清课程/作业/Cookie/设置）。
- 交付前当前数据已清空；作业数据备份在 `cxstudy/backups/`，不包含 Cookie。

---

## 14. 接触代码时的检查清单

1. 先看 `README.md`、`CONTEXT_SUMMARY.md`、本文；不要从历史 AI 文档直接恢复功能。
2. 修改前确认是否影响只读边界、真实用户数据或交付包。
3. 改主进程后重启 Electron；改渲染层可 HMR。
4. 构建至少跑 `npm run build`。
5. 真实页面验证优先：登录 → 刷新课程 → 选择范围 → 同步 → 列表/详情/甘特。
6. 测试产生的课程/作业/Cookie 数据要明确是否保留；不要复制真实数据到交付物。
7. 提交/推送/发布分别需要授权；当前工作树有大量未提交改动。

---

## 15. 相关文档索引

- `README.md`：项目定位与运行入口
- `docs/DEV_PLAN.md`：分阶段开发方案（P6/P7/P8 已标记取消）
- `docs/VERIFICATION.md`：历史验证 + v0.1.0 交付验证
- `docs/THIRD_PARTY.md`：当前依赖许可
- `docs/P5_*_PLAN.md`：甘特、手动任务、详情、时间、搜索、内容排版方案
- `docs/P6_*_PLAN.md`：AI 历史方案（已移除，仅历史参考）
- `../ai-qa-archive/README.md`：AI 代码和方案归档/恢复说明
- `../CONTEXT_SUMMARY.md`：跨会话上下文入口
- `../deliveries/assignment-assistant-v0.1.0/RELEASE_NOTES.md`：交付说明与校验和

---

## 16. 给下一个 agent 的一句话

这是“只读抓取 + 本地整理 + 甘特/任务规划”的 Electron 应用；核心风险不在 UI，而在学习通登录会话和页面结构适配。先修复登录后的自动刷新/同步范围和 Cookie 自动保存，再处理作业页选择器兼容性；不要在没有明确要求时恢复已归档的 AI 功能。
