# Windows x64 自签名 0.2.1 安装包验收记录

- 日期：2026-12-11
- 方案：`docs/WINDOWS_SELF_SIGNED_0.2.1_PACKAGING_PLAN.md`
- 源码提交：`47a6166932f55ae1aaf9eb74467960721b49145d`
- 影响打包的工作区改动：仅未跟踪的方案文档；构建副本由 `git archive HEAD` 生成
- 构建编号：`20261211-134335`
- 系统缩放专项：**待异机验证，本机未执行**

## 1. 构建环境

| 项目 | 实际值 |
|---|---|
| Node / npm / 架构 | `v24.22.2` / `11.19.0` / `x64` |
| Electron / electron-builder | `45.3.1` / `26.18.1` |
| 原生工具链 | node-gyp + MSVC（与工作区既有构建一致） |
| SignTool | Windows SDK SignTool (`SIGNTOOL_PATH`) |
| 构建副本 | `<PROJECT_PATH>` |
| npm ci | 成功，362 packages；npm 11 未执行 Electron 安装脚本，随后用 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 手动运行 `node node_modules/electron/install.js`，Electron 为锁定的 45.3.1 |
| 逻辑回归 | 36/36 通过（按方案排除 5 项选屏/几何 DPI 用例） |
| 前端构建 | `npm run build` 成功，双 HTML 入口与资源生成 |
| 原生构建 | `npm run build:native` 成功；导出 `apiVersion=2`、`boundsUnits=screen-physical-client`、两个客户区物理像素函数 |

## 2. 签名身份与结果

| 项目 | 值 |
|---|---|
| Subject | `CN=xxtassistant-selfsigned, O=xxtassistant` |
| SHA-1 指纹 | `00BAB97C419F845872DBD0D6A041A665E057E0BE` |
| 私钥 | 当前用户 `Cert:\CurrentUser\My`，存在且可用 |
| 用途 / 有效期 | 代码签名 EKU；至 2029-12-03 |
| 当前用户信任 | `Root` 与 `TrustedPublisher` 均存在 |
| 签名算法 | SHA-256 |
| 时间戳 | DigiCert RFC 3161；`2026-12-11 13:45:08` |
| TSA | `CN=DigiCert SHA256 RSA4096 Timestamp Responder 2026 1, O=DigiCert, Inc., C=US` |
| 验签 | 安装器、安装后主程序、安装后卸载器均 `Valid`，指纹一致，均有时间戳 |
| SignTool | `/pa /all /v /tw` 通过 |

## 3. 交付文件

输出目录：`<PROJECT_PATH>`

| 文件 | 字节 | SHA-256 |
|---|---:|---|
| `assignment-assistant-Setup-0.2.1-x64.exe` | 123,028,680 | `2d205809233da2550b3ec8c113369bea7137add58c9d821a3de3c4a18039a252` |
| `xxtassistant-0.2.1-signer.cer` | — | `6207cb982ec1f1fad66859e7d80f6b2745915b46baa6f92d14cae6a5245858ca` |
| `SHA256SUMS.txt` | — | 包含上述两项 |
| `win-unpacked/学习通作业规划助手.exe` | 250,347,752 | `fd7843c731a85dc85dc08e1154aba02e624f0b74d0066fa70c7a67e51cea3953` |
| `win-unpacked/resources/native/desktop_host.node` | 140,800 | `29434712b1160dc28fa54b56659dbcbf8f82cd66c1667409dddbeed5cdf498ec` |
| `win-unpacked/resources/app.asar` | 1,854,672 | `526dbc438d3639a1e8534f7e87b47ec5f68d13c2fc4aeaa80c8230ba8bbda4f8` |

- 安装器产品版本 `0.2.1`；主程序产品版本 `0.2.1.0`。
- NSIS 安装器存根为 32 位（PE `0x14c`，NSIS 正常行为）；主程序与 native 均为 x64（PE `0x8664`）。
- `app.asar` 共 36 项，包含 `electron/main.js`、`electron/preload.js`、`electron/visibility.js`、`dist/index.html`、`dist/widget.html`、`package.json`；无 scripts、fixture、node_modules、store、vault 或 Cookies。
- `THIRD_PARTY.md` 位于 `win-unpacked` 根目录；构建副本 native 与打包/安装后的 native 哈希一致。
- 公钥从本次实际证书导出，指纹与预期一致。

验收证据目录：`<PROJECT_PATH>`

## 4. 安装版验收

**环境限制**：当前构建机没有管理员权限、Windows Sandbox 或可用的独立 Windows 测试账户。实际验收在**当前 Windows 用户**下执行，使用本轮独有安装目录 + 隔离 fixture userData + 关闭登录/启动同步/桌面挂载。因此 P1–P6 的“独立 Windows 账户”条件未满足；业务数据隔离与安装目录隔离已满足。生产 userData `%APPDATA%\学习通作业规划助手` 未被测试写入，仍为清理后的 179,393 字节 store，无 Cookie/Network/Partitions/vault。

| 编号 | 结果 | 证据 |
|---|---|---|
| P1 当前安装版 | 通过 | 主窗与组件均从安装目录 `resources/app.asar/dist/` 加载；版本 0.2.1；`storePath` 指向本轮 fixture；无 Vite 服务也可打开。`p2-phase1.json` |
| P2 作业页常驻入口（必测） | 通过 | 全部课程状态直接打开页头“课程屏蔽”；搜索“程序设计基础”点“屏蔽”后可见课程 2→1、原始课程仍 2、可见作业 5→3、同步范围仍为 2 门；组件时间线移除该课作业、待办保留；重启后同入口搜索并恢复，可见课程/作业回到 2/5。`p2-phase1.json`、`p2-p3.json`、`p2-entry.png`、`p2-hidden.png` |
| P3 分层屏蔽 | 通过 | 直接屏蔽 A1 后课程 A 隐藏；恢复 A 后 A2 回来、A1 仍隐藏；设置面板恢复 A1 后 5 条全部可见。`p2-p3.json` |
| P4 V5 普通界面 | 通过 | 软件字号 120% 两窗口根字号均 19.2px；组件 A+ 到 130%（20.8px），跟随回 19.2px；移除/重新添加天气、键盘换序为 `timeline,suggestions,todo,weather`，DOM 顺序一致，重启后仍保持；日历仅 1 个，位于长期区（6）之后、时间未知区（8）之前（7）。`p4.json`、`p4-font.png`、`p4-modules.png`、`p4-calendar.png` |
| P5 生命周期与卸载 | 通过 | 关闭主窗后进程存活、窗口隐藏；第二实例退出码 0 并重新显示主窗；托盘右键菜单“打开主窗口”成功恢复；托盘“退出”后进程结束；卸载器退出码 0，程序目录/开始菜单/桌面快捷方式/卸载项移除；fixture store 哈希前后一致且可读。`p5-lifecycle.json`、`p5-tray.json`、`p5-uninstall.json` |
| P6 从 0.2.0 覆盖升级 | 通过 | 历史 0.2.0 安装器签名/时间戳有效，SHA-256 `9efb4d0596f0d3a456c2fda19119920b7061f22a1a27301a894346ed81199cc6`；V4 fixture 首次 0.2.1 启动迁移为 V5，`view.recent/range30`、尺寸 `321,123,560,700`、schema 3、5 条作业/5 条待办保留，默认四模块，顶部入口可见；第二次启动 `migrated=false`；升级版卸载后程序/快捷方式/卸载项移除，store 可读。`p6-first.json`、`p6-second.json`、`p6-uninstall.json` |

## 5. 偏差与异常处理

1. **未使用独立 Windows 测试账户**：无管理员权限、无 Windows Sandbox、无可用测试账户；改用当前用户 + 独立安装目录 + 隔离 fixture。该偏差影响 P1–P6 的账户级隔离结论，不影响安装版功能与数据隔离结论。
2. **首次静默安装 `/D` 路径错误**：使用正斜杠路径导致 NSIS 安装到错误目录；已卸载并清理该目录，之后改用反斜杠路径重装成功。错误安装移除了原有 0.2.0 安装；验收结束后已恢复 0.2.0，主程序 SHA-256 与测试前一致且签名有效，开始菜单快捷方式与卸载注册项也已恢复。
3. **Electron 运行时获取**：npm 11 未执行 Electron 安装脚本，手动执行 `node_modules/electron/install.js` 并指定国内镜像，版本仍为锁定的 45.3.1。
4. **托盘测试**：通过 Windows UI Automation 打开溢出区并右键图标，验证“打开主窗口/退出”；不是物理鼠标人工操作。
5. **P2/P3/P4** 使用 CDP 对安装版渲染按钮进行 UI 自动化点击，不是人工目视；截图与 JSON 已留存。
6. **系统缩放（D2）**：未切换系统缩放、未模拟 DPI/多屏/附挂，全部待异机验证。普通界面字号操作和打包成功不构成 D2 证据。
7. 测试安装目录、fixture 与临时进程已清理；生产 userData 未触碰；原有 0.2.0 安装已恢复。

## 6. 复核命令

```powershell
Get-AuthenticodeSignature -LiteralPath 'assignment-assistant-Setup-0.2.1-x64.exe'
(Get-FileHash 'assignment-assistant-Setup-0.2.1-x64.exe' -Algorithm SHA256).Hash
Get-Content SHA256SUMS.txt
```

```powershell
$hash = (Get-FileHash 'xxtassistant-0.2.1-signer.cer' -Algorithm SHA256).Hash.ToLowerInvariant()
$hash  # 应与 SHA256SUMS.txt 第二行一致
```

自签名证书不提供公共信任链；其他设备未导入该公钥时仍会显示未知发布者。安装器不修改系统信任库。

## 7. 交付后反馈（2026-12-11）

用户反馈截图显示 Windows 11 **“智能应用控制已阻止可能不安全的应用”**（Smart App Control）。该提示按发布者/信誉拦截本自签名测试包，没有“更多信息/仍要运行”，也没有逐文件例外。这不是安装包损坏或哈希错误；本机安装验收仍有效，但自签名包无法在开启 SAC 的设备上直接安装。

处理建议：
- 内部专用测试电脑经设备所有者同意后关闭 SAC，再核对 SHA-256 运行；关闭 SAC 会降低防护，重新开启通常需要重置/重装 Windows。
- 日常电脑/对外分发应改用受信任代码签名证书（EV 或 Azure Trusted Signing）重新构建并加时间戳；自签名证书无法获得 SAC/公共信任。
- 也可在 Windows 10 或无 SAC 的测试 VM 中验收；不要依赖导入自签名证书绕过 SAC，也不要建议用户全局关闭安全软件。

