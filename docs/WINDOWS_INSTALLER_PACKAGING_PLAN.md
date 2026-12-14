# Windows 安装包开发方案

- 编制日期：2026-12-02
- 目标代码：当前 `source/`
- 目标平台：Windows x64
- 目标产物：可自选安装目录的 NSIS 安装程序（`.exe`）
- 当前结论：源码中没有现行安装包 builder 配置；历史 `ARCHITECTURE_HANDOFF.md` 中“手动裁剪 Electron 运行目录再以 `--prepackaged` 打包”的说明属于旧方案，不能作为当前 V4 安装包已验证的证据。本文配置示例以 electron-builder v26 为目标。
- 本文供另一位 agent 实施。撰写本文不代表已安装打包依赖、运行打包命令或生成安装包。
- 实施状态（2026-12-02）：已接入 electron-builder 26.18.1，生成 NSIS 安装包并完成隔离安装/启动/卸载验收。实际产物、校验值和未验证项见 `docs/WINDOWS_INSTALLER_PACKAGING_REPORT_2026-12-02.md`。

## 1. 项目现状

### 1.1 结构与运行方式

- Electron 主进程入口为 `source/electron/main.js`，入口字段 `package.json.main` 当前为 `electron/main.js`。
- Renderer 使用 Vue 3 + Vite。`vite.config.mjs` 以 `index.html` 和 `widget.html` 为双入口，`npm run build` 输出 `dist/`，`base: "./"` 支持 `BrowserWindow.loadFile()`。
- 已有 `app.isPackaged` 分支：主界面加载 `../dist/index.html`，桌面组件加载 `../dist/widget.html`。
- 应用图标位于 `build/icon.ico` 和 `build/icon.png`。主窗口、日常组件、内置作业窗口和系统托盘从 `build/` 读取图标。
- 运行时业务数据写入 Electron `userData`：包含 `assignment-assistant-store.json`、加密登录仓和 Electron 持久化认证分区。它们不得打入安装包或资源目录。
- 当前默认应用数据不应跟随程序安装目录；卸载默认保留用户数据，不能因普通卸载而删除用户作业、设置或登录状态。

### 1.2 原生桌面宿主

- `native/desktop-host/binding.gyp` 通过 C++17 构建 Node-API addon，输出 `native/desktop-host/build/Release/desktop_host.node`。
- `.gitignore` 排除了 `native/**/build/` 和 `*.node`。从干净源码开始必须先准备 Windows Python/node-gyp 和 MSVC C++ 工具链、构建原生模块。
- `electron/desktop-host.js` 会检查：
  - 开发树下的 `native/desktop-host/build/Release/desktop_host.node`；
  - `process.resourcesPath/native/desktop_host.node`；
  - `process.resourcesPath/app.asar.unpacked/native/desktop_host.node`。
- 建议把 `.node` 作为 `extraResources` 放到安装目录的 `resources/native/desktop_host.node`，由第二条路径加载；不要将二进制放入 asar 后依赖 Node 从 asar 中加载。
- 若原生模块未生成或加载失败，程序会进入桌面层 fallback/unsupported。安装包测试必须检查 native addon 确实加载，并实际验证 attached 状态，不能只以应用窗口能启动作为通过。

### 1.3 依赖及版本

- 当前 `package-lock.json` 锁定 Electron `45.3.1`。打包时必须以 `npm ci` 和 lockfile 为准，不升级 Electron 或全体依赖。
- Vue、frappe-gantt、Vite 前端内容经过 Vite bundle。Electron 主进程目前从本地文件和 Node 内置模块加载，需实施 agent 检查是否仍有未打包的 runtime `require()`。
- 安装包工具是开发期依赖，不属于安装后 app 的运行功能。选用 electron-builder v26 + NSIS；添加依赖时选定一个明确版本并锁入 `package-lock.json`，不使用无锁版本。v27 文档目前标注为未发布，且配置结构有改名/迁移，不要把 v27 配置片段直接混入 v26。
- 若采用 Vite 8，需要按 package-lock 中 Node engine 要求准备兼容的 Node/npm；打包后的运行环境不需要用户安装 Node.js。

## 2. 打包方案与选择理由

使用 **electron-builder 的 Windows NSIS target** 从当前源目录直接生成安装包，并把 native addon 作为外部资源复制。构建顺序为：

```text
npm ci
→ npm run test:logic
→ npm run build
→ Windows 上构建 native/desktop_host.node
→ electron-builder --win nsis --x64
→ 安装包隔离安装验收
```

选择直接打包的原因：

- 当前已有 Electron `app.isPackaged` 资源加载路径，直接 app directory/asar 布局容易与源码保持一致。
- builder 负责 Electron runtime、asar、依赖、NSIS、快捷方式和卸载入口，避免手工复制 Electron distribution 后遗漏 V4 运行资源。
- 不需要将 Electron 换成其他桌面框架。安装包安装体积主要来自 Chromium/Electron runtime；打包器不会让 Electron runtime 本身变轻。
- 旧 handoff 中“裁掉语言包并手工重命名 electron.exe”的步骤风险较高，不应作为首轮安装包方案。除非有独立体积目标和逐项回归证据，不得删除 Electron locales、资源包、ICU、V8 snapshot、GPU/codec 等运行文件。

NSIS 安装器采用可选安装路径的向导模式；默认当前用户安装，不要求管理员权限；提供桌面和开始菜单快捷方式。用户可取消桌面快捷方式。若产品决定强制全局安装或安装目录由组织管理，应另行确认，不要默认使用管理员权限。

## 3. 元数据及脚本设计

在 `source/package.json` 增加 electron-builder 为开发依赖，并添加清晰分层脚本，名称可按仓库习惯微调：

```json
{
  "scripts": {
    "build": "vite build",
    "build:native": "node-gyp rebuild --directory native/desktop-host",
    "pack:dir": "npm run build && electron-builder --dir --win",
    "dist:win": "npm run build && npm run build:native && electron-builder --win nsis --x64"
  }
}
```

说明：

- `dist:win` 是面向完整桌面功能的标准流水线。native 编译必须在受支持的 Windows x64 构建机执行。
- 先单独保留 `build:native` 的明确日志。确认实际 Electron/Electron Node-API ABI 支持和 addon 加载成功后，再决定是否需要加入 Electron headers 参数；不能只因为系统 Node 构建成功就认定 Electron 加载兼容。
- `pack:dir` 仅用于检查 unpacked app 文件布局；若未运行 `build:native`，它不得被称为完整桌面功能包。
- CI 可以拆为 renderer/logic 与 Windows native/installer 两个 job，但最终 artifact 必须由同一个明确版本的源码、依赖 lockfile 和 Windows 工具链构成。

建议 package metadata：

```json
{
  "name": "assignment-assistant",
  "productName": "学习通作业规划助手",
  "version": "0.1.0",
  "build": {
    "appId": "com.xuexitong.assignment-assistant",
    "asar": true,
    "directories": {
      "buildResources": "build",
      "output": "release"
    },
    "files": [
      "electron/**/*",
      "dist/**/*",
      "build/icon.ico",
      "package.json"
    ],
    "extraResources": [
      {
        "from": "native/desktop-host/build/Release/desktop_host.node",
        "to": "native/desktop_host.node"
      }
    ],
    "win": {
      "target": ["nsis"],
      "icon": "build/icon.ico",
      "artifactName": "${productName}-Setup-${version}-${arch}.${ext}"
    },
    "nsis": {
      "oneClick": false,
      "perMachine": false,
      "allowToChangeInstallationDirectory": true,
      "createDesktopShortcut": true,
      "createStartMenuShortcut": true,
      "runAfterFinish": true
    }
  }
}
```

以上是配置方向，不应未经验证整段复制：

- 实施者须核对锁定的 electron-builder v26 所认可的 NSIS 字段。`createDesktopShortcut` 是布尔值或 `"always"`，`createStartMenuShortcut` 是布尔值。上例创建桌面和开始菜单快捷方式；若需要用户在安装向导勾选是否创建桌面快捷方式，先确认标准配置能否满足，再决定是否编写最小 NSIS include，不要假设该字段会自动生成选择页。
- 方案使用 assisted installer（`oneClick:false`）。`deleteAppDataOnUninstall` 仅适用于 one-click installer，不应把它当作此方案保留用户数据的保障；不得编写删除 `%APPDATA%` 数据的 uninstall hook，必须以隔离 profile 实测升级和卸载行为。
- `files` 为白名单时，必须通过 unpacked directory 检查运行时所需文件无遗漏。至少确认 `electron/main.js`、全部本地模块、preload、所有 adapter/weather 模块、`dist/index.html`、`dist/widget.html`、renderer chunk/CSS、`build/icon.ico` 和 `package.json` 都在 app 内。
- `extraResources` 输出位置必须与 `desktop-host.js` 读取路径逐字一致；安装目录下预期为 `resources/native/desktop_host.node`。
- electron-builder 通常会自动添加生产依赖；如果项目根 package manifest 中 Vue、frappe-gantt 被归为 production dependencies，确认它们是否作为独立 Node modules 再次进入安装包。Vite renderer 已将它们 bundle，主进程不依赖它们。只有通过 `rg`/dependency tree 确认、unpacked package smoke test 和 `npm ls --omit=dev` 后，才可考虑把纯构建时依赖移入 devDependencies；这项分类调整不是首轮必须变更。
- `files` 配置不得排除 `package.json`，Electron app 主进程通过该元数据及 app manifest 启动。
- 将 `source/docs/THIRD_PARTY.md` 作为发行说明/第三方许可告知文件提供。核对实际发行依赖及 Electron/Chromium 的许可要求，按 electron-builder 和上游要求保留对应 license/notice；不可只凭当前内容将“规划使用”当成完整的发行许可清单。

## 4. Native addon 构建与加载专项

这是此项目打包最需要额外确认的环节：

1. 干净环境执行 `npm ci`，确认 node-gyp、Python、Visual Studio C++ Build Tools 可用。
2. 在 Windows x64 编译 `desktop_host.node`，确认产物存在且为 x64 PE/Node addon。
3. 检查 Electron 45.3.1 对 Node-API 10 的支持情况。该 addon 声明 `NAPI_VERSION=10`，理论上按 Node-API 稳定 ABI 构建可避免传统 V8 ABI 绑定；最终仍必须在 Electron 45.3.1 进程实际 `require()`，不能依据普通 Node.js 的 require 通过来推定。
4. 如需以 Electron headers 构建，明确 `node-gyp` 的 Electron target、headers URL 和目标架构参数，记录实际使用命令。避免误用 Node headers 编译 V8/NAN addon 的方案；当前源码为直接 Node-API，不应无必要安装庞大的完整桌面打包 addon rebuild 链。
5. `desktop_host.node` 由 extraResources 解包到普通文件系统，再由 `process.resourcesPath/native/desktop_host.node` 加载。启动诊断至少确认 `DesktopHost.available===true` 或对应设置页状态显示 addon 可用。
6. 在实际安装目录验证桌面 host attach，测试 Win+D 显示、组件 resize/吸附、退出重开恢复 bounds。若 Windows 版本或 host attach 失败，fallback 必须仍可显示和使用日常组件，并在设置页反映真实状态。
7. 原生二进制随应用安装；不从用户目录加载任意 `.node` 文件，不因 native addon 加载异常跳转到未签名的外部下载。

## 5. 资源、数据与安全边界

- 安装包不得包含 `node_modules/` 开发依赖整体、`scripts/debug-*`、测试 fixture、测试输出、临时 userData、`auth-vault.json`、Cookies、真实课程或作业数据。
- `release/` 只存放可交付安装包、unpacked app（若作为构建中间产物）及 checksum；在发布前核对产物清单，未授权不得发布或上传。
- 真实数据一律位于 `%APPDATA%` 下 Electron userData。NSIS 升级不能删除数据目录；卸载默认不删除用户数据。若未来添加“卸载时删除数据”选项，必须明确告知并由用户主动勾选，不能默认执行。
- 安装器不应收集账号、密码、Cookie、课程或作业内容；登录必须由用户在程序中手动完成。
- 项目只读使用学习通官方页面；打包阶段不改变同步/登录边界，不加入注入式 updater、自动下载器或后台提交功能。
- 自动启动通过当前 `startup.js` 的 `app.setLoginItemSettings()`，只有 `app.isPackaged` 才支持。安装后和升级后都必须实测 `--autostart` 参数与隐藏主窗口行为；安装阶段不要重复创建未经管理的 Run 注册表项。
- 当前 `setLoginItemEnabled()` 的 `openAsHidden:false` 与应用启动代码的 `--autostart` 分支需在安装包里联测：开机启动时主窗口行为由应用设置决定，托盘与日常组件状态符合预期。
- Windows 未签名安装包可能显示 SmartScreen/未知发布者提示。第一版可未签名内部测试，但交付时必须如实说明；代码签名和公开分发是另一个明确授权的发布任务，不属于本方案自动动作。

## 6. 干净源码构建步骤

建议在 Windows x64 独立工作副本操作；源文件保持原样，不将生成目录混入源码提交：

```powershell
Set-Location <workspace>\source
npm ci
npm run test:logic
npm run build
npm run build:native
npm run dist:win
```

如果 `dist:win` 内已经调用 `npm run build`、`npm run build:native`，可由执行 agent 去重，但最终流水线必须明确按“依赖锁定 → 测试 → renderer build → native build → NSIS build”顺序执行，并确保前面任一失败时停止，不生成看似成功的旧安装包。

干净源码验收：

- 开始时确认没有残留 `dist/`、`node_modules/`、native `build/` 依赖脚手架的隐式本机状态；这些目录可由命令重新生成，不能作为唯一交付内容。
- 使用 `npm ci` 验证 lockfile 可重建依赖。
- 清理/版本检查只能作用在本次打包 workspace 的 `release/` 及构建产物，不得删除用户真实数据目录。
- 安装器输出包含产品名、版本和架构；生成 SHA-256 checksum，并把构建 Node/npm/Electron/builder 版本写入打包记录。

## 7. 验收矩阵

### 7.1 文件与产物

- electron-builder app directory 构建成功；NSIS `.exe` 产物存在且非空。
- app 中有两份 Vite 入口及其 renderer 静态资源；搜索包内容没有开发 localhost 页面 URL 被用作生产加载入口。
- 安装文件列表不含测试 fixture、调试脚本、用户 store、vault 或 Cookie。
- `.node` 位于 `resources/native/desktop_host.node`，CPU 架构与 Windows Electron x64 一致。
- 安装包 SHA-256 可复算；版本、文件说明与图标正确。

### 7.2 安装运行

使用独立 Windows 测试账户或全新临时 Windows profile，不导入开发机真实 userData：

- 按默认路径安装及自选路径安装各一次；桌面/开始菜单快捷方式目标和图标正确。
- 首次启动可完成应用初始化；主界面、设置、作业/待办页面、甘特图和日常组件均能加载，无白屏、缺 chunk、asar 路径错误或 renderer console fatal error。
- 日常组件显示 V4 resize/snap 配置值；native 模块状态与实际可加载结果一致。实际 attach 成功时测试 Win+D/桌面显示、边框缩放、边缘吸附和位置尺寸重启恢复；native 失败时验证 fallback。
- 托盘图标有效；关闭主窗口后程序仍在托盘；通过托盘菜单呼出；退出菜单真正退出。
- 在测试账户手动登录官方页面，确认认证仓加密可用；不在打包日志、截图、issue 或测试产物中留 Cookie 值或账号。
- 打开和关闭自动启动设置；重启/模拟 `--autostart` 启动，检查主窗口隐藏行为及托盘；主动打开应用时主窗口按配置出现。
- 使用临时测试数据验证同步开关、用户选择课程范围、待办新增/编辑与桌面组件状态；不得接触或回写开发机真实 `assignment-assistant-store.json`。
- 确认升级安装保留用户数据；卸载删除程序文件但保留 userData。之后可在明确指定的临时测试账户中手动清除 fixture。

### 7.3 回归命令

```text
npm run test:logic
npm run build
npm run build:native
npm run pack:dir
npm run dist:win
```

记录每条命令的 exit code。Native build 或 native load 未通过时，将 NSIS 产物标注为 fallback/未完整验证，不得声称桌面 host 安装版完整通过。

## 8. 体积评估

- 首轮记录安装器压缩体积、解包后 app 目录体积、native addon 体积，并比较是否有不必要的开发依赖进入 app。
- 体积基线应在同一 Electron 版本、同一压缩算法下记录；此前历史文档中的约 109 MB 是旧手工裁剪包的历史数据，不能直接视为当前构建目标。
- electron-builder 的开发依赖不应进入安装 runtime；渲染依赖应由 Vite bundle；检查 app.asar、`node_modules` 和 `resources` 具体占用。
- 若需压缩语言包，只能在已列举清单后逐项移除，保留应用实际语言和 Electron 必需 locale/resources，并在 Windows 无网络全新 profile 下验证菜单、输入法、日期/城市控件、登录、托盘、resize 和 attach。
- 禁止为了压缩而手工删除 `icudtl.dat`、`resources.pak`、`chrome_*.pak`、V8 snapshot、`locales` 必要包或系统组件。除体积证据外，优化必须有删前/删后清单和回归证据。
- 不建议为了体积换掉 Electron；Chromium runtime 占用不会通过更换 builder 解决。electron-builder 只影响打包与安装器流程。

## 9. 分阶段交付

1. **准备与基线**：干净源码 `npm ci`、logic tests、Vite build、native build；记录环境和版本。
2. **接入 builder**：仅加入必要开发依赖和构建配置，生成 unpacked app；核对 asar、图标、资源、native 路径及 app 文件清单。
3. **打出 NSIS**：配置可选目录、快捷方式、per-user 默认安装、保留 userData 的升级/卸载行为。
4. **安装版验收**：临时 profile 完成 smoke test、自启动/托盘、native attach/fallback、桌面组件缩放/吸附和升级/卸载数据保留。
5. **体积与许可记录**：汇报压缩/解包体积、第三方许可核对、SHA-256 和未签名状态。
6. **交接**：提供安装器文件位置、版本、构建命令结果、安装测试结果、native attach 结果和未验证项。只在用户要求时做提交、上传、签名或发布。

## 10. 给打包 Agent 的硬边界

- 以 `source/` 当前代码和 lockfile 为唯一实现基线；文档中旧版手工裁剪步骤只作历史参考。
- 不升级 Electron 或无关依赖，不覆盖源代码，不把另一目录的旧 build/stage 拷入当前包。
- 不把 `userData`、`assignment-assistant-store.json`、`auth-vault.json`、Cookies、账号信息、课程/作业业务数据打包。
- 仅允许清理本次生成的 `source/release/` 或明确的临时构建目录；不得清理 `%APPDATA%` 或其他用户数据路径。
- 不提交、不推送、不发布，不申请或写入代码签名证书。
- 任何真实登录都由用户亲自执行。测试报告与文件名不得包含真实课程名、作业标题、ID、URL、Cookie 或账号信息。
- 如果打包需要网络下载、安装全局工具或写入 workspace 外目录，先按执行环境权限流程处理；不得绕开审批。
