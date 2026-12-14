# P5.5 作业详情 IPC 克隆错误修复记录

- 文档版本：v1.0
- 日期：2026-11-12
- 当前阶段：P5.5（仍留在 P5，未进入 P6）
- 决策：D1:A、D2:A、D3:A（D3 本次不修）
- 状态：**已实施并验证通过；待用户验收**

---

## 1. 问题结论

### 1.1 直接原因

调用链：

```text
WorkListView.vue:112
  openDetail(item)
  -> api.openWorkDetail(item)
  -> preload.js:18
      ipcRenderer.invoke("work:open-detail", item)
  -> Electron 结构化克隆失败
```

`item` 来自 Vue 的 `assignments` 响应式数组（`ref([])`），实际是 **Proxy**。Electron 的 IPC 使用结构化克隆，不能克隆 Proxy，因此抛出 `DataCloneError`，最终被 `run()` 捕获并显示为：

```text
An object could not be cloned.
```

这不是学习通接口报错，也不是登录问题；请求在到达主进程之前就已经失败。

### 1.2 为什么只有“查看详情”容易触发

- 同步作业时传的是新构造的普通对象：`{ id, title, url }`；
- 手动任务保存时传的是普通表单对象；
- 只有“查看详情”把响应式 `item` 原样传给了 IPC；
- `GanttView.vue:204` 的 `api.openWorkDetail(assignment)` 也有同样隐患，只是当前没有可点击的真实作业条块。

### 1.3 复现证据

- 点击“打开详情”后页面消息为 `An object could not be cloned.`；
- 详情弹窗没有打开；
- 该操作没有发送学习通请求，也没有提交/修改作业。

---

## 2. 修复目标与边界

### 2.1 本次要修

- 让“作业列表 → 打开详情”正常打开内置浏览器并读取详情。
- 让甘特页将来的作业条块点击也走同一条安全路径。
- 保持只读、不提交、不修改账号、不上传。

### 2.2 本次不改

- 不修改详情页解析逻辑；
- 不修改登录、Cookie、同步、store 结构；
- 不修改手动任务功能；
- 不打开/提交任何作业。

---

## 3. 修复方案

### 方案 A（推荐）：在 API 层生成纯对象

修改 `src/lib/api.js`，只对 `openWorkDetail` 做一层包装：

```js
function toWorkDetailPayload(item) {
  return {
    id: String(item?.id || ""),
    detailUrl: String(item?.detailUrl || ""),
  };
}

const api = native
  ? {
      ...native,
      openWorkDetail: (item) => native.openWorkDetail(toWorkDetailPayload(item)),
    }
  : browserFallback;
```

主进程的 `openWorkDetailWindow()` 实际只使用：

- `item.id`
- `item.detailUrl`

因此只传两个字段足够；不要把 `images`、`attachments` 或其他响应式数组跨进程传递。

优点：

- 两个调用点（作业列表、甘特页）同时被覆盖；
- 未来新增调用点只要走 `api.openWorkDetail` 就安全；
- 不需要改主进程和 preload，改动集中、可验证；
- 不会把无关字段发送到主进程。

代价：

- `api.js` 从直接导出原生对象变成包装对象，需要确认所有调用仍正常。

### 方案 B：只改两个调用点

在 `WorkListView.vue:112` 和 `GanttView.vue:204` 分别传：

```js
api.openWorkDetail({ id: item.id, detailUrl: item.detailUrl })
```

优点：改动最小。  
缺点：以后新增调用点容易再次传入 Proxy；两处需要同步维护。

### 方案 C：在 preload 层清洗

在 `preload.js` 的 `openWorkDetail` 内先构造纯对象，再调用 IPC：

```js
openWorkDetail: (item) => ipcRenderer.invoke("work:open-detail", {
  id: item?.id,
  detailUrl: item?.detailUrl,
})
```

优点：传输层兜底，任何调用都无法绕过。  
缺点：preload 需要了解业务字段；字段变化时要同步修改；不推荐作为唯一方案。

**推荐 A。** 如果希望更强兜底，可以在 A 的基础上再加 C，但本期不需要双层重复。

---

## 4. 实施步骤

### P5.5.1 修改 API

- 在 `src/lib/api.js` 增加 `toWorkDetailPayload()`；
- 用包装对象覆盖 `openWorkDetail`；
- 保留 `browserFallback` 不变；
- 不改 `preload.js`、`main.js`、store。

### P5.5.2 验证

1. `npm run build`；
2. 刷新 Electron 页面（renderer 改动，不需要重启主进程）；
3. 打开“作业列表”，点击“查看详情”；
4. 预期：
   - 不再出现 `An object could not be cloned.`；
   - 内置详情窗口正常打开；
   - 页面显示“作业详情已读取”；
   - 不自动答题、不提交；
5. 如果当前有可点击的作业甘特条，点击后同样验证；
6. 检查控制台无 clone 相关异常。

### P5.5.3 文档

- 更新 `docs/VERIFICATION.md`；
- 更新 `DEV_PLAN.md` 执行记录；
- 更新 `CONTEXT_SUMMARY.md`。

---

## 5. 风险与回归

| 风险 | 处理 |
|---|---|
| 包装对象后 API 方法丢失 | 用 `...native` 保留其他方法，构建后逐一检查主要页面 |
| 主进程需要额外字段 | 当前 `openWorkDetailWindow` 只读 `id/detailUrl`；已核对 |
| 详情窗口打开后读取失败 | 保持现有错误处理，不吞掉主进程返回的 warning/error |
| 误操作提交作业 | 本次不改详情窗口逻辑，仍只读；不点击答题/提交按钮 |
| 甘特页仍无法点击作业条 | 当前无真实作业条，是数据缺失；API 包装已覆盖未来场景 |

---

## 6. 附带发现的独立问题

复现时还看到甘特图控制台异常：

```text
SyntaxError: Failed to execute 'querySelector' on 'Element':
'.highlight-manual:<uuid>' is not a valid selector.
```

原因：frappe-gantt 用任务 ID 拼 CSS 类名，手动任务 ID `manual:<uuid>` 含冒号，冒号在 CSS 选择器中非法。

这个问题与 `An object could not be cloned.` 无关，不影响本次详情修复。建议单独列为 **P5.5b**，方案是给甘特图使用安全 `chartId`（去除冒号）并通过映射回原始任务 ID；本次默认不混入，避免扩大改动。

---

## 7. 决策记录

| 编号 | 决策 | 结果 |
|---|---|---|
| D1 | 修复层 | A：API 层纯对象包装 |
| D2 | 传递字段 | A：只传 `id`/`detailUrl` |
| D3 | 甘特选择器问题 | A：本次不修，另列 P5.5b |

---

## 8. 实施结果

- `src/lib/api.js` 新增 `toWorkDetailPayload()`，只保留 `id` 和 `detailUrl`。
- Electron 环境下 `api.openWorkDetail` 使用纯对象调用原生 API；其他 API 通过对象展开保留。
- 未修改 `preload.js`、`main.js`、store 或详情页解析逻辑。
- `WorkListView.vue:112` 与 `GanttView.vue:204` 无需各自修改，都会经过同一包装。

## 9. 验证结果

| 检查 | 结果 |
|---|---|
| 构建 | Vite 8.3.8；22 modules；CSS 19.37 kB；JS 158.14 kB |
| 作业列表点击“查看详情” | 不再出现 `An object could not be cloned.` |
| 详情窗口 | 正常打开已登录的官方作业详情（只读） |
| 详情读取 | 页面显示“作业详情已读取；不会提交、不会答题”；正文 5,327 字 |
| 克隆异常 | 未再出现相关 console 异常 |
| 其他页面 | 自添学习任务页面可正常加载，API 方法未丢失 |
| 数据安全 | 未提交作业、未修改账号、未上传；测试后关闭详情窗口 |

### 未做项

- D3 甘特图 `manual:<uuid>` 无效选择器问题未修，另列 P5.5b。
- 未提交本地 git。
- 未进入 P6。
