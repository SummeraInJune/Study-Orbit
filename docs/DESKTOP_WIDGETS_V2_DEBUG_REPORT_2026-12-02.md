# 单一日常组件与 Windows 桌面适配 V2 调试报告

- 日期：2026-12-02
- 范围：按 `docs/DESKTOP_WIDGETS_V2_PLAN.md` 合并为单一日常组件，并尝试 Windows 桌面层适配
- 环境：Windows 11 家庭版中文版 10.0.26200，x64，Electron 45.3.1，虚拟屏幕 2560×1600（当前系统缩放未做多档验证）
- 数据：所有 UI/迁移测试使用 `%TEMP%` 隔离 userData 与合成 fixture；未使用真实账号、真实课程或真实业务数据
- 模型：未接入模型；本地 provider 边界保持不变

## 1. 交付结果

已完成：

- 三类独立组件合并为一个“日常组件”，首次只创建一个组件窗口（主窗口 + 日常组件 = 2 个应用 renderer）。
- 日常组件内含完整待办管理（今天/近期、快速新增、完成/恢复、编辑备注/日期/颜色、内联删除确认、日期分组）。
- 学习任务时间线（本周/30 天、上一段/下一段、状态颜色、作业 + 自添任务、新增学习任务），不再显示“最近截止”三项卡片。
- 今日提示改为纯自动轮播：没有上一条/暂停/下一条或可点击圆点；设置中保留轮播开关与 4–60 秒间隔；折叠/隐藏/卸载和减少动态效果按 V2 规则处理。
- 设置只保留一个“启用日常组件”开关，并保留启动、同步、天气/定位、轮播设置；新增桌面适配状态/重新挂载/恢复可见动作。
- V1 三组件设置迁移到 V2：OR 合并开关、优先保留有效日常位置、尺寸/最小高度修正、保留折叠和启动/天气/轮播偏好、迁移提示一次、幂等。
- 权限收紧：日常组件可新增学习任务；学习任务修改/删除、启动/同步/认证仍仅主窗口；待办和读取能力按组件身份限制。
- 托盘只保留一个日常组件显示/隐藏项。

## 2. 自动验证

```text
npm run test:logic
tests 29, pass 29, fail 0

npm run build
41 modules transformed；dist/index.html + dist/widget.html

npm run build:native
node-gyp + VS2026/MSVC 构建 desktop_host.node 成功
```

### 2.1 V2 合并 UI fixture

- 2 个 renderer（主窗口 + `widget.html?type=daily`），没有 gantt/todo 独立窗口。
- 日常组件包含待办和时间线，不含“最近截止”；不存在 `.suggestion-controls` 或手动轮播按钮。
- 通过组件内输入新增待办和学习任务，主窗口 `listTodos`/`listManualTasks` 立即读到相同数据。
- 今天/近期切换、30 天视图、折叠 760→41→753（含桌面边界差异）、设置页单一组件开关和桌面适配状态均通过。
- 8 秒自动轮播在有多条提示时自动换文案；没有手动控制入口。
- 0 renderer exception、0 console error。

### 2.2 V1 → V2 迁移 fixture

- V1 三开关全开、daily 折叠、位置 `x=60,y=70`：迁移后 daily 开启，位置保留，高度从旧 470 按新最小高度修正为 480，折叠保留。
- V1 启动偏好：`launchAtLogin=false`、`showMainWindowOnLaunch=true`、`syncOnLaunch=false`、课程 `mock:c1` 完整保留。
- V1 天气关闭/不使用定位、轮播关闭/12 秒完整保留。
- 设置页显示一次合并提示，只有一个组件开关；关闭提示后重启不再迁移、不再提示，daily 保持开启。
- 迁移后实际原生窗口内容区坐标为 `(60,70)`、尺寸 `360×480`（折叠状态窗口高度 48/内容 48 的边界误差已记录）；不再把父窗口边框坐标写回设置。

### 2.3 生命周期

- 主窗口 `WM_CLOSE` 后窗口隐藏但进程/托盘/日常组件继续运行。
- 第二实例退出码 0，并唤起已有主窗口；只存在一个应用进程。
- `--autostart` 启动时主窗口隐藏，主 + 日常组件共 2 个 renderer；第二手动实例显示主窗口。
- 组件折叠/展开、daily bounds 持久化、设置开关销毁/重建逻辑沿用 V1 并通过。

## 3. Windows 桌面适配 P0

实现方式：自有最小 Win32 Node-API 模块，`SetParent` 到发现的桌面 shell 宿主（WorkerW/Progman 回退），对窗口应用 `WS_CHILD`，并在首次显示前挂载；主进程统一处理窗口句柄，renderer 不接触 HWND/Win32 消息。设置中提供状态、重新挂载、恢复可见和回退说明。

已验证：

- 在目标 Windows 11 build 26200 上原生模块可加载，日常组件 `integration.mode = attached`。
- `Win+D`/桌面切换后，组件在桌面层真实屏幕可见（临时截图观察到日常组件仍在壁纸上）；普通应用窗口可覆盖它。
- 迁移后的坐标经过从虚拟桌面 DIP/屏幕矩形到宿主客户区的换算后，原生内容区实际位于 `(60,70)`，与设置保存值一致；此前的偏移问题已修正。
- 桌面图标位于组件矩形外仍可见；组件矩形内会遮挡图标（普通窗口语义）。
- 关闭适配或挂载失败会保留普通窗口并显示状态；不伪造“全部通过”。

未通过/未完成：

- **输入/IME**：自动化注入 `V` 被搜狗中文输入法当作拼音组合，未上屏。这是测试方法问题，不能据此判定焦点失效；但也没有完成真实中文输入、输入法候选、日期控件和提交的中文 IME 验收。
- **多 DPI/多屏**：未验证 100%/125%/150%/200% 全矩阵、负坐标、混合 DPI；当前只记录当前屏幕环境。
- **任务栏“显示桌面”按钮、Win+M、锁屏/唤醒、Explorer 重启恢复**：代码包含宿主健康检查和有限重试，但未完成对应真人/OS 自动化验收。
- **拖动/原生 resize**：`WS_CHILD` 挂载后的实际拖动/四边缩放未完成操作级验收；不得把 Electron 普通窗口的拖动结论直接套用。
- **安装包**：仓库当前没有完整打包配置；`.node` 在 asar/安装包中的解包路径、卸载清理和实际登录后启动同步未验证。

结论：**合并功能已交付；桌面“显示桌面可见”链路已验证；完整 P0（中文 IME、多 DPI、拖动缩放、shell 恢复、安装包）尚未全部通过。** 按 V2 方案要求，产品界面显示实际挂载状态并保留关闭适配回退，不把未完成项写成已支持。

## 4. 安全与清理

- 主窗口/日常组件仍为 `contextIsolation:true`、`nodeIntegration:false`、`sandbox:true`；组件无 Node 权限。
- 原生桥只在主进程加载；renderer 不能传 HWND、消息号或 shell 路径。
- 没有新增模型 SDK、endpoint、密钥或网络模型请求。
- 测试使用合成 fixture；结束后已停止 Vite/Electron，恢复被临时隐藏的普通应用窗口，并清理测试 userData、临时 `.node` 构建外的调试日志和测试进程。生产 userData 在本轮测试前已按用户要求清理 Cookie/缓存，保留的 `assignment-assistant-store.json` 未被测试改写。

## 5. 复现

```bash
cd source
npm ci
npm run build:native
npm run test:logic
npm run build
# 启动隔离 fixture 后：
DEBUG_CDP_PORT=9250 node scripts/debug-v2-ui.mjs
# 迁移 fixture：
FIXTURE_V1_WIDGETS=1 node scripts/debug-fixture.mjs
DEBUG_CDP_PORT=9250 node scripts/debug-v2-migration.mjs
```

真实中文输入、多 DPI、显示桌面按钮、Explorer 重启和安装包必须在目标桌面环境由用户/人工验证；测试脚本中的注入按键只能作为辅助证据。

## 6. 日常组件运行时修复（2026-12-02）

按 `docs/DESKTOP_WIDGETS_RUNTIME_FIX_PLAN.md` 实施：

- 设置版本为 V3；从 V2 首次迁移时保留日常组件位置、折叠状态、视图范围与桌面适配开关，忽略旧窗口尺寸。展开固定为 `460×720 DIP`，折叠高度固定为 `48 DIP`。
- Electron 窗口固定尺寸并禁用 resize。bounds 更新只接受位置；窗口关闭、折叠/展开、位置持久化和显示器校正均使用固定尺寸。
- `ready-to-show` 在 load 前注册，首次 attach/show 对窗口实例幂等；ready 前手动关闭会阻止迟到回调重新显示。
- Win32 detach 前读取 live rect，避免恢复初始矩形；child style 清除 resize frame。host recovery 使用实时位置快照并在重挂后恢复。
- daily 根内容不再滚动；待办列表和时间线列表分别独立纵向滚动。新增待办改为常态只显示按钮，点击后显示新增/编辑表单，取消/Escape 关闭。
- 自动验证：逻辑测试 30/30，通过 Vite production build。隔离 Electron UI fixture 通过：冷启动组件可见、外框 460×720、折叠/展开为 48/720、根容器不滚动、待办与时间线分别内部滚动、待办表单默认隐藏并可新增；跨窗口读回成功，0 renderer exception/console error。该次运行走 fallback 模式，因为本机没有构建好的 native addon。
- 原生模块构建未完成：本机 node-gyp 未发现 Python 运行时，编译尚未进入 C++ 阶段。真实 Windows host attach/recovery、缩放、多显示器、IME 和人工拖动验收待补。测试用 Electron/Vite 进程已停止；仅使用临时合成 userData。

上述未验证项不应标记为 OS 级通过；重启 Electron 并在隔离 userData 下完成真实操作验收后，再更新结论。
