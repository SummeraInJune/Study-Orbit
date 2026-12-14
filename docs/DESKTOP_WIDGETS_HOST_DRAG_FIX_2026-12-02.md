# 桌面组件宿主误判重启与实时边缘吸附修复记录

- 日期：2026-12-02
- 状态：已实施并通过隔离 fixture；真实物理鼠标和多 DPI 仍需人工验收。
- 关联：`docs/DESKTOP_WIDGETS_RESIZE_SNAP_PLAN.md`、`docs/DESKTOP_WIDGETS_RESIZE_SNAP_DEBUG_REPORT_2026-12-02.md`
- 数据边界：验证仅使用 `%TEMP%` 隔离 userData 和合成 fixture，未触碰生产 store/Cookie；报告只记录合成坐标和状态，不含真实课程、作业或账号数据。

## 1. 用户报告

1. 桌面组件隔一段时间会“关闭后立刻重启”，怀疑与“存储位置并恢复”有关。
2. 桌面组件拖到桌面边缘时应实时对齐边缘，而不是松手后才吸附。

## 2. 问题 1 根因

不是 store 写入或恢复本身导致重启，而是 `checkHost()` 的宿主健康判定持续误报：

- 原生 `Attach()` 请求挂到桌面图标所在的 `WorkerW`，`SetParent` 返回成功。
- 当前 Windows 构建在应用 `WS_CHILD` 后，实际父窗口变成 `Progman`；`GetParent(hwnd)` 返回 `Progman`，而 `g_host` 仍保存 `WorkerW`。
- `State()` 的 `hostValid` 要求 `GetParent(hwnd) === g_host`，因此从首次显示起就是 `false`。
- `startHostWatch()` 每 12 秒执行一次 `checkHost()`；每次看到 `hostValid=false` 就 `detach()` → `attach()`，窗口在视觉上消失后立即重新出现。
- 每次恢复还调用 `persistWindowBounds()`，把原生读回的 `476×728`（含窗口非客户区）写入 store；用户看到的现象容易误归因于“存储位置并恢复”。

复现 trace（隔离 fixture，合成坐标）：

```text
attach-result {"hostClass":"WorkerW","parentAfterAttach":"Progman","hostAlive":true}
post-show-1000 {"hostClass":"WorkerW","parentClass":"Progman","parentIsHost":false,"hostValid":false,"clientWidth":462,"clientHeight":721}
host-check {"managerMode":"attached","hostValid":false,"parentClass":"Progman"}
host-recover {"liveBounds":{"x":2076,"y":55,"width":476,"height":728}}
attach-result {"hostClass":"WorkerW"}
```

修复后：

```text
host-check {"hostClass":"Progman","parentClass":"Progman","parentIsHost":true,"hostValid":true,"clientWidth":460,"clientHeight":720}
65 秒内 host-checks=5，host-recoveries=0
```

## 3. 问题 1 修复

- 原生 `FindDesktopHost()` 在找到 `Progman` 时直接使用 `Progman`，不再先挂到会被系统重定向的图标 `WorkerW`。
- `Attach()` 在应用子窗口样式后重新读取实际父窗口；若与请求宿主不同，更新 `g_host`、宿主类和进程号，健康检查以实际父窗口为准。
- 原生 bounds 统一为“内容区”语义：
  - `GlobalBounds()` 返回 `ClientToScreen` 得到的内容区屏幕坐标和 `GetClientRect` 尺寸，并按窗口 DPI 换算为 DIP。
  - `SetGlobalBounds()` 把 DIP 目标换算为物理像素，再用当前客户区/窗口区差值设置外框，保证内容区等于请求的 x/y/width/height。
  - `Attach()` 和 `Detach()` 都保留客户区位置和尺寸，切换桌面挂载/普通窗口不改变可视尺寸。
- 附加到桌面宿主后重新应用一次 store 中的几何（`scheduleAttachedBoundsReapply`），修正 Electron/Chromium 在 `show()` 后加入的约 2×1 像素边框补偿；该重应用使用抑制窗口避免事件回写。
- 去掉桌面 daily 的 Electron 原生 resize（`resizable:false`），缩放只走渲染层 8 方向手柄，避免原生边框和渲染层坐标语义混用。
- host recovery 使用 store 中的宽度/高度，而不是原生读回值，避免反复恢复造成尺寸漂移。
- 调试跟踪由 `ASSIGNMENT_ASSISTANT_WIDGET_TRACE=1` 开启，输出 `[widgets-trace]` 日志；正式运行默认关闭，不产生周期性日志。

## 4. 问题 2 修复：拖动实时吸附

此前 `-webkit-app-region: drag` 由系统移动循环处理，主进程只能在拖动结束后通过 `move` 事件吸附，无法在拖动过程中实时对齐。现改为渲染层自定义拖动：

- `WidgetShell.vue` 标题栏改为 Pointer Events 拖动：`pointerdown` 捕获起点，`pointermove` 用 `screenX/screenY` 计算绝对目标位置，rAF 合并帧，`pointerup` 提交一次。
- 新增 `widgets:move` IPC 与 `moveBounds(type, bounds, commit)`：
  - 移动时保持当前宽高；
  - 每帧执行 `clampBoundsToDisplay` → `snapBoundsToDisplay(12 DIP)` → 再 clamp；
  - 实时帧只应用不落盘，松手提交后统一 `finalizeBounds` 持久化；
  - 折叠状态高度固定 48；拖动超时 1.5 秒自动解除“移动中”抑制，避免渲染层异常导致永久不保存。
- CSS 移除标题栏 `-webkit-app-region: drag`，改为 `no-drag` + `cursor: grab/grabbing` + `touch-action: none`。
- 设置中关闭桌面层适配时，窗口先按 store 几何回到普通窗口并保持可见；重新开启后重新挂载并恢复几何和可见状态。

## 5. 验证

- `npm run test:logic`：33/33 通过。
- `npm run build`：通过。
- `npm run build:native`：通过，`desktop_host.node` 已重建。
- 隔离 fixture（native attached，2560×1440，100% 缩放）：
  - 启动后 `hostValid=true`，连续 5 次 12 秒检查（65 秒）`host-recoveries=0`。
  - 初始 460×720，附加后内容区仍为 460×720；重启恢复 `{x:500,y:300,width:460,height:720}`。
  - 实时移动：目标 `2095,300` → 当帧吸附到 `2100,300`；目标 `5,5` → 当帧吸附到 `0,0`。
  - 真实 CDP 鼠标拖动标题栏：起点 500,300，拖动 +80/+40 后 live 和最终 state 均为 580,340。
  - 合成 Pointer 拖动：+80/+40 实时生效并提交。
  - 折叠拖动到右边缘：`x=2100,y=0,height=48`；展开恢复 460×720。
  - 关闭/开启桌面层适配：state 保持 460×720，窗口保持可见，无尺寸漂移。
  - `debug-v4-resize.mjs` 与 `debug-v4-drag-snap.mjs` 均通过。
- 修复记录不包含真实业务标题、课程、ID、URL 或 Cookie。

## 6. 未验证

- 真实物理鼠标在 attached 宿主上的拖动手感与长时间连续拖动。
- 中文输入法、日期/城市弹层在自定义拖动后的交互。
- 125%/150% 多 DPI、多显示器负坐标和屏幕拔除。
- Explorer 重启后的宿主恢复、任务栏“显示桌面”按钮。
- 安装包内原生 `.node` 的加载与卸载。

## 7. 修改文件

- `source/native/desktop-host/desktop_host.cc`
- `source/electron/desktop-host.js`
- `source/electron/widget-manager.js`
- `source/electron/main.js`
- `source/electron/preload.js`
- `source/src/lib/api.js`
- `source/src/components/widgets/WidgetShell.vue`
- `source/src/widgets.css`
- `source/scripts/debug-v4-drag-snap.mjs`（新增）
