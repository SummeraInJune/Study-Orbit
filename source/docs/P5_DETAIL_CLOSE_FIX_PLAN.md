# P5.9 关闭详情窗口触发 Object has been destroyed 修复记录

- 文档版本：v1.0
- 日期：2026-11-13
- 当前阶段：P5.9（仍留在 P5，未进入 P6）
- 决策：C1:A、C2:A
- 状态：**已实施并验证通过；待用户验收**

---

## 1. 复现结果

操作路径：

1. 作业列表点击“打开官方详情”；
2. 详情窗口出现后立即关闭；
3. 作业列表显示：

```text
Object has been destroyed
```

正常等待读取完成再关闭时，不会出现这个错误。

---

## 2. 根因定位

相关代码在 `electron/main.js` 的 `openWorkDetailWindow()`：

```text
创建/复用 workWindow
  -> 注册 did-finish-load / did-fail-load
  -> 页面加载完成后 finish("finished")
  -> extractWorkContent(workWindow.webContents)
  -> 内部等待 3 秒
  -> 执行页面读取
  -> store.updateAssignment(...)
```

`electron/adapters/work-detail.js` 的 `extractWorkContent()` 会先等待 3 秒：

```js
async function extractWorkContent(webContents) {
  await delay(3000);
  const data = await webContents.executeJavaScript(...);
  ...
}
```

如果用户在这 3 秒内关闭详情窗口：

- BrowserWindow 被销毁；
- `webContents` 已失效；
- `executeJavaScript()` 或后续 `webContents.getURL()` 抛出 `Object has been destroyed`；
- `finish()` 的 `catch` 把它当成失败结果返回；
- `WorkListView.openDetail()` 显示 `result.error`，于是页面出现该提示。

### 另外两个相关风险

1. **加载完成前关闭**
   - 如果 `did-finish-load` 还没触发，当前 Promise 没有 `closed` 处理；
   - IPC 可能一直 pending，页面“打开详情”按钮保持忙碌状态。

2. **关闭后立刻重新打开**
   - 当前 `finish()` 使用全局 `workWindow`；
   - 旧窗口的异步读取可能访问新窗口或已被置空的全局变量；
   - 现有 `closed` 回调无条件把 `workWindow = null`，也可能把新窗口引用清掉。

---

## 3. 修复目标

- 用户关闭详情窗口时，视为**取消读取**，而不是错误。
- 不写入未完成的内容。
- 不显示 `Object has been destroyed`。
- 清理 IPC Promise，按钮恢复可用。
- 支持关闭后重新打开，不串窗口。
- 正常打开、读取、保存的流程不变。

---

## 4. 修改方案

### 4.1 使用局部窗口引用

在 `openWorkDetailWindow()` 内保存：

```js
const win = workWindow;
```

后续所有回调和读取都使用 `win`，不再在异步回调里使用全局 `workWindow`。

这样即使全局 `workWindow` 被清空或换成新窗口，旧 Promise 仍只操作自己的窗口。

### 4.2 增加 closed 处理

为本次窗口注册：

```js
let closed = false;
win.once("closed", () => {
  closed = true;
  if (workWindow === win) workWindow = null;
  finish("closed");
});
```

`finish("closed")` 直接返回取消结果，不执行内容读取。

### 4.3 区分取消与失败

约定返回值：

```text
正常：{ ok: true, item, warnings, error: null }
取消：{ ok: false, canceled: true, tag: "closed", error: null }
失败：{ ok: false, canceled: false, tag, error: "真实错误" }
```

`WorkListView.openDetail()` 增加：

```js
if (result?.canceled) {
  message.value = "已关闭详情窗口，未保存内容。";
  return;
}
```

甘特页等复用详情 API 的调用点也应忽略 `canceled`，不显示错误。

### 4.4 读取前后检查窗口状态

在 `finish()` 中：

- 调用 `extractWorkContent` 前检查 `win.isDestroyed()`；
- 读取完成、写入 store 前再次检查；
- 如果窗口已销毁，返回取消结果，不写入内容；
- `catch` 中根据 `closed || win.isDestroyed()` 判断是否属于取消，而不是把所有错误直接显示。

### 4.5 避免旧窗口清空新窗口

现有：

```js
workWindow.on("closed", () => {
  workWindow = null;
});
```

改为：

```js
win.once("closed", () => {
  if (workWindow === win) workWindow = null;
});
```

并移除重复的全局 closed 处理，避免关闭旧窗口时把新窗口引用清空。

### 4.6 事件监听去重

- `did-finish-load` / `did-fail-load` 使用 `once`；
- `loadURL().catch()` 仍保留，但由 `settled` 和 `closed` 双重保护；
- 关闭后不再触发第二次 finish。

---

## 5. 验证计划

| 场景 | 预期 |
|---|---|
| 正常打开，等待读取完成 | 读取成功，内容保存 |
| 打开后立即关闭（加载完成前） | 返回取消，不显示错误，按钮恢复 |
| 加载完成后 3 秒内关闭 | 返回取消，不显示 `Object has been destroyed` |
| 读取完成后立即关闭 | 已完成的内容可保存；不报错 |
| 关闭后马上重新打开 | 新窗口正常读取，不复用旧 Promise |
| 连续打开/关闭多次 | 无 pending、无串窗口、无未捕获异常 |
| 作业列表、甘特页详情入口 | 均能正确忽略取消结果 |

不提交作业、不答题、不上传；测试后不保留未完成内容。

---

## 6. 代码改动范围

| 文件 | 改动 |
|---|---|
| `electron/main.js` | 局部 win、closed 处理、取消结果、销毁检查、避免清空新窗口 |
| `electron/adapters/work-detail.js` | 可选：读取前增加 `webContents` 状态检查；主要分类仍在 main |
| `src/components/WorkListView.vue` | 处理 `canceled`，不显示错误 |
| `src/components/GanttView.vue` | 如复用详情入口，忽略 `canceled` |

---

## 7. 决策记录与实施结果

| 编号 | 决策 | 结果 |
|---|---|---|
| C1 | 关闭窗口的行为 | 视为取消，不保存、不报错 |
| C2 | 取消提示 | “已关闭详情窗口，未保存内容。” |

### 7.1 实现

- `electron/main.js` 的 `openWorkDetailWindow()` 使用局部 `win` 引用，不再在异步回调中使用全局 `workWindow`。
- 注册 `win.once("closed")`：设置 `closed`、必要时清空全局引用、立即返回 `{ok:false,canceled:true,tag:"closed",error:null}`。
- `finish()` 在读取前后检查 `win.isDestroyed()`；关闭期间抛出的异常归类为取消，不显示真实错误。
- 只有 `workWindow === win` 时才清空全局引用，避免旧窗口关闭时清掉新窗口。
- `WorkListView.openDetail()` 和 `GanttView` 详情入口处理 `canceled`，显示中性提示。
- 未改学习通详情解析、登录、同步或 store 结构。

### 7.2 验证

| 检查 | 结果 |
|---|---|
| 详情窗口出现后立即关闭 | 显示“已关闭详情窗口，未保存内容。”；无 `Object has been destroyed` |
| 取消后页面状态 | 无详情弹窗；按钮恢复可用；没有写入内容 |
| 关闭后重新打开 | 新窗口正常读取 |
| 正常等待读取完成 | “作业详情已读取”；正文 5,327 字；流程不变 |
| 构建 | Vite 8.3.8；23 modules；CSS 20.96 kB；JS 164.77 kB |
| 数据安全 | 未提交作业、未修改账号、未上传 |

### 7.3 未做与说明

- 未增加关闭后的后台继续读取。
- 取消时不会保存未完成正文；需要时重新打开即可。
- 当前仍停留 P5，未进入 P6；本次改动未提交本地 git。
