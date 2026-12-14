# 真实登录与待办联合调试报告

- 生成时间：2026-12-01T12:45:02.751Z
- 会话开始：2026-12-01T12:40:46.684Z
- 会话结束：2026-12-01T12:44:53.490Z
- 会话时长：247 秒
- 数据边界：真实 userData；真实登录由用户手动完成；未提交、答题或上传；报告只记录计数、耗时和状态，不记录课程名、作业标题、ID、URL 或 Cookie 值。

## 1. 登录与使用概况

- 登录状态：已检测到登录（Cookie 保存于 2026-12-01T12:42:07.169Z）
- 访问视图：作业甘特图、作业列表、自添学习任务、设置、待办
- 作业数量（首次/最后/最大）：39 / 39 / 39
- 待办数量（首次/最后/最大）：0 / 1 / 1（会话中新增 1 条）
- 自添任务数量（首次/最后/最大）：1 / 0 / 1（会话中数量发生变化，未记录具体操作）
- 监测快照：98 条

## 2. 同步监测

- 同步次数：23
- 处理行数/候选/尝试/跳过冷却：32 / 32 / 32 / 0
- 时间读取状态：完整 27、部分 4、未找到 1、需登录 0、页面失败 0、错误 0
- 列表耗时：887–6273ms；详情耗时：0–8215ms；单次总耗时：889–9152ms

## 3. 待办与界面监测

- 待办数量发生变化：0 → 1
- 日历待办条数（最后一次快照）：0；管理页行数：1
- 渲染层 console error：0；exception 事件：53；log error：0
- 后续诊断已定位并修复：frappe-gantt 把含冒号的任务 ID 拼入 CSS 选择器，悬停条块时抛 DOMException；修复后真实数据悬停 0 异常。详见第 6 节。
- 主进程 error/failed 文本行：0

## 4. 清理结果

```text
﻿2026-12-01T20:40:24.8231162+08:00 session watcher started
2026-12-01T20:44:59.5950632+08:00 Electron exited; starting cleanup
2026-12-01T20:45:01.5342976+08:00 stopped Vite pid 79804
2026-12-01T20:45:02.3613891+08:00 removed auth-vault.json
2026-12-01T20:45:02.3668143+08:00 removed Network
2026-12-01T20:45:02.5359220+08:00 removed Partitions\assignment-assistant-auth
2026-12-01T20:45:02.5469306+08:00 removed Cache
2026-12-01T20:45:02.5598088+08:00 removed Code Cache
2026-12-01T20:45:02.5648437+08:00 removed GPUCache
2026-12-01T20:45:02.5728441+08:00 removed GPUPersistentCache
2026-12-01T20:45:02.5778451+08:00 removed DawnGraphiteCache
2026-12-01T20:45:02.5818463+08:00 removed DawnWebGPUCache
2026-12-01T20:45:02.5858445+08:00 removed GrShaderCache
2026-12-01T20:45:02.5908434+08:00 removed ShaderCache
2026-12-01T20:45:02.5948454+08:00 removed Session Storage
2026-12-01T20:45:02.5988446+08:00 removed Local Storage
2026-12-01T20:45:02.6038470+08:00 removed blob_storage
2026-12-01T20:45:02.6108510+08:00 removed Shared Dictionary
2026-12-01T20:45:02.6158509+08:00 removed Extension State
2026-12-01T20:45:02.6198504+08:00 removed DIPS
2026-12-01T20:45:02.6218516+08:00 removed declarative_performance_observer.db
2026-12-01T20:45:02.6253648+08:00 removed declarative_performance_observer.db-journal
2026-12-01T20:45:02.6273750+08:00 removed DevToolsActivePort
2026-12-01T20:45:02.6343730+08:00 removed empty Partitions
2026-12-01T20:45:02.6383732+08:00 removed node_modules/.vite cache
2026-12-01T20:45:02.6438914+08:00 remaining cookie files: 0
2026-12-01T20:45:02.6538989+08:00 store preserved size=160657 mtime=2026-12-01T20:44:49.7737265+08:00
```
- 真实作业 store：本次会话结束时 160657 字节，mtime 2026-12-01T12:44:49.774Z，schemaVersion 3（后续异常诊断会话更新为 171875 字节，见第 6 节）

## 5. 结论与未验证

- 真实登录与至少一次同步已完成；没有登录失效、同步读取状态错误或 console error。
- 53 个 renderer exception 事件已定位：frappe-gantt 的 `.highlight-<task-id>` 选择器不接受真实任务 ID 中的冒号；悬停条块时触发 `SyntaxError: Failed to execute 'querySelector'`。已通过图表内部安全 ID 修复，详见第 6 节。
- 报告为自动汇总，未包含真实课程名、作业标题、ID、URL 或 Cookie 值。
- 仍需人工验收：大量待办/长标题、真实窗口布局、跨午夜“今天/已过期”刷新，以及失败冷却在真实课程上的覆盖。

## 6. 异常定位与修复（后续诊断会话）

- 2026-12-01 再次启动真实应用，使用保留堆栈的异常诊断监测；用户登录后复现同类事件：修复前捕获 4 个 CDP exception + 4 个 window error，堆栈全部指向 `frappe-gantt.js:538` 的 `querySelector`，错误选择器形如 `.highlight-<course:class:work:id>`。
- 根因：frappe-gantt 把任务 ID 拼进 CSS 类选择器；真实作业 ID 含冒号、手动任务 ID 含 `manual:`，均不是合法 CSS 选择器，悬停/交互时抛 `DOMException`。此前的 53 个事件与该签名一致。
- 修复：
  - `src/lib/gantt-model.mjs` 为图表生成仅含 `[A-Za-z0-9_-]` 的安全 ID，并保留 `sourceId` 对应原作业/手动任务 ID。
  - `src/components/GanttChart.vue` 点击时把安全 ID 映射回原始 ID；`GanttView.vue` 增加 `sourceId` 兜底。
  - 新增回归测试，覆盖含冒号 ID、清洗后碰撞和原始 ID 保留。
- 验证：
  - 诊断会话修复后未再出现同类异常；真实 store 副本的全部甘特条块逐个触发 hover，0 CDP exception、0 window error。
  - Electron fixture 的甘特点击、条宽、resize、作业列表范围测试通过；`npm run test:logic` 18/18；`npm run build` 通过（30 modules，CSS 29.87 kB，JS 194.65 kB）。
- 清理：真实 Cookie/缓存再次删除，无 Cookie 残留；真实 store 保留 171875 字节、schema 3；Vite/Electron 已停止，端口关闭。

