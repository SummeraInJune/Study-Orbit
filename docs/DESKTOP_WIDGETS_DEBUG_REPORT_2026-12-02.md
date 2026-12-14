# 桌面组件实施与调试报告

> V2 已将三组件合并为单一日常组件；本报告仅保留 V1 历史证据。V2 证据见 `docs/DESKTOP_WIDGETS_V2_DEBUG_REPORT_2026-12-02.md`。

- 日期：2026-12-02
- 范围：按 `docs/DESKTOP_WIDGETS_PLAN.md` 实施桌面组件、托盘、启动体验、天气与本地建议
- 代码：`source/`
- 数据：全部验证使用 `%TEMP%` 隔离 userData 和合成 fixture；未读取或写入真实账号 Cookie，未执行真实登录、答题、提交或上传
- 模型：首版没有模型 SDK、模型 endpoint、模型密钥或模型请求；日常提示全部由本地规则生成

## 1. 实施结果

已完成：

- 三个独立 frameless 组件窗口：甘特图、待办、日常。
- 组件独立启用/关闭、拖动、原生 resize、折叠、bounds 持久化；显示器移除后按可见区域修正。
- 甘特组件复用 `manualTasks` 校验与 CRUD；周视图与 30 天视图；新增学习任务。
- 待办组件使用既有 `todos:*` 校验和 CRUD；新增、完成、编辑、删除；跨窗口 `data:changed` 刷新。
- 日常组件合并作业与自学习任务，显示今天未完成待办、最近截止三项、天气和本地轮播提示。
- 设置页新增“桌面组件”分区：组件开关、开机自启动、启动显示主窗口、启动自动同步及课程范围、天气开关/定位/城市、轮播设置。
- 托盘常驻；菜单打开主窗口、显示/隐藏组件、打开设置、退出。主窗口关闭改为 hide；托盘“退出”或系统退出才结束进程。
- 单实例锁；第二个实例退出并唤起已有主窗口。
- 启动登录流程：恢复 Cookie → 检查登录 → 未登录打开官方登录窗口；登录成功后关闭登录窗并按设置触发一次启动同步。
- 启动自动同步：进程级 single-flight；首次课程范围全选并持久化；用户显式全不选后不重置；每门课程串行同步。
- 天气：Open-Meteo（无需 API key）+ 离线城市目录；15 分钟缓存、6 小时过期标记、超时/断网不影响任务区；定位坐标只保存在主进程，按约 0.001° 精度保存，关闭定位清理精确位置和定位来源天气缓存。
- 本地建议：天气/截止/待办规则、阈值集中、24 小时 ceil 倒计时、过期文案、纯日期不伪造时分、确定性排序和去重、轮播暂停/上一条/下一条、`prefers-reduced-motion` 不自动轮播。
- 未来建议 provider 只保留接口与 `pending-review` 审核门；默认注册表只有 `local-rule`。

## 2. 自动化验证

### 2.1 逻辑与构建

```text
node --test scripts/logic.test.mjs
tests 28, pass 28, fail 0

npm run build
40 modules transformed
dist/index.html, dist/widget.html
```

覆盖新增：组件 settings 默认/非法值、bounds 可见区域修正、首次/显式空课程范围、autostart 参数、天气响应归一化与缓存时效、近三事项合并排序、截止/天气/待办阈值边界、只读 settings 写入保护、provider 审核门、30 天范围甘特裁剪。

### 2.2 Electron 隔离 fixture

使用 `scripts/debug-fixture.mjs` 创建的合成 store，`ASSIGNMENT_ASSISTANT_USER_DATA` 指向 `%TEMP%\xxt-electron-debug`，跳过真实登录/同步/网络检查。

- 窗口：4 个 renderer target（主窗口 + 3 组件），初始尺寸与设置一致；0 exception、0 console error。
- 折叠：待办组件 430px → 48px → 430px，展开尺寸未被折叠覆盖。
- 跨窗口数据：组件新增待办/学习任务后，主窗口 API 立即可见；主界面组件监听 `data:changed` 重新加载。
- bounds：`widgets:update-bounds` 写入 `{x:72,y:96,width:360,height:440}`，重启后窗口以该尺寸/位置恢复；折叠状态也持久化。
- 设置：主窗口设置页显示“桌面组件 / 启动与同步 / 天气与位置 / 日常提示”；组件开关通过 UI 切换后，窗口销毁/重建且 bounds 保持不变。
- 最小尺寸：甘特 360×240、待办 300×300、日常 320×340；三种尺寸均无水平溢出，标题栏按钮在窗口内。
- 空数据：新空 store 下三个组件均显示空状态，0 exception/console error。
- 天气城市：使用离线城市目录“北京”获取成功，日常组件显示天气/城市/体感/降雨概率/更新时间；切换城市会关闭定位。
- 定位：CDP 注入合成坐标（非用户位置），点击“允许定位”后主进程收到坐标并成功获取天气；界面显示“定位”，`hasLocation=true`；随后选择城市恢复城市模式，`hasLocation=false`。
- 天气开关：关闭后日常组件显示“天气已关闭”，任务/待办区仍正常；重新开启恢复定位提示。
- 关闭主窗口：原生 `WM_CLOSE` 后窗口句柄仍存在、进程存活、主窗口不可见；组件继续运行。
- 单实例：已有进程时第二个 Electron 进程退出码 0，已有主窗口被唤起；autostart 参数启动时主窗口隐藏、3 个组件可见；第二个手动实例可唤起主窗口。
- 构建产物：用 `vite preview` 加载 `dist` 的 `index.html`/`widget.html`，4 个页面 0 exception、0 console error。

### 2.3 未自动化/未验证

- 真实登录成功后的启动同步：需要用户手动完成官方登录；本次没有真实账号会话，启动同步代码通过逻辑测试和代码路径检查，但未做真实多课程运行。
- Windows 登录项注册/移除、安装包启动参数、升级/卸载清理：开发模式不支持写入系统启动项；仓库当前没有安装包构建配置，未生成安装包验证。
- 托盘菜单的视觉/键盘可达性：托盘对象创建和菜单模板已运行，无启动报错；未用自动化点击通知区域图标。
- 真实弱网、Open-Meteo 限流/坏响应：实现了超时、错误分类、缓存过期状态；本次仅验证城市成功路径和代码级错误路径。
- 多显示器拔除的真实 OS 事件：使用逻辑测试覆盖坐标修正；未物理拔除显示器。

## 3. 隐私与安全

- 主窗口和组件均 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；组件不暴露 Node API。
- preload 白名单 IPC；主进程按 sender 的窗口类型限制：设置/启动/认证/课程刷新/作业同步仅主窗口；manual 写操作仅主窗口+甘特组件；todo 写操作仅主窗口+待办/日常组件；天气仅主窗口+日常组件。
- 组件禁止新窗口和任意导航；组件只加载本地/开发 HTML。
- 天气请求只在主进程发出；renderer 不能指定 URL、endpoint 或文件路径；不记录坐标。
- 关闭定位清除精确位置和定位来源天气缓存；选择城市不会回退调用定位。
- 没有模型 SDK、模型 endpoint、模型密钥或隐藏模型请求；日常建议只含 `local-rule`。
- 测试报告不包含真实课程名、作业标题、ID、URL、Cookie 或 API key；fixture 使用合成数据。

## 4. 已知限制与后续

- Open-Meteo 在部分网络可能不可达；UI 会显示错误/选择城市，任务和待办不受影响；若目标环境长期不可达，需要重新选型天气供应商。
- 启动同步首次初始化在有课程时才写全选；无课程时下次启动再尝试，避免把“暂无课程”固化为空范围。
- 新增课程不会自动加入已初始化的同步范围；这是可预期的选择，用户可在设置中勾选。
- 组件默认不置顶，未提供 always-on-top 选项。
- 安装包、自启动卸载清理和真实登录启动同步仍需在目标 Windows 安装环境验收。
- 验证结束后已删除 `%TEMP%` 下的 `xxt-*` fixture/日志和生产 userData `%APPDATA%\assignment-assistant`（其中无 store/vault；含 Chromium 缓存，已清理）；仓库未包含真实数据。

## 5. 复现命令

```bash
cd source
npm ci
npm run test:logic
npm run build

# UI/生命周期验收需要先运行 Vite，然后使用隔离 userData 启动 Electron：
npm run dev:renderer
ASSIGNMENT_ASSISTANT_USER_DATA="$env:TEMP/xxt-electron-debug/userdata" \
ASSIGNMENT_ASSISTANT_SKIP_LOGIN=1 \
ASSIGNMENT_ASSISTANT_SKIP_LAUNCH_SYNC=1 \
ASSIGNMENT_ASSISTANT_SKIP_AUTH_CHECK=1 \
./node_modules/electron/dist/electron.exe . --remote-debugging-port=9250

node scripts/debug-widgets-ui.mjs
node scripts/debug-widget-interactions.mjs
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/debug-window-lifecycle.ps1
```

注意：skip 环境变量仅用于隔离测试，正常使用不要设置。
