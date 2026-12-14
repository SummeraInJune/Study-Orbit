# Windows NSIS 安装包构建记录

- 日期：2026-12-02
- 状态：已生成 NSIS 安装包并完成隔离安装/启动/卸载验收；已用本机自签名证书签名（仅当前用户信任，不能替代对外受信任签名）；未提交、未推送、未发布。
- 依据：`docs/WINDOWS_INSTALLER_PACKAGING_PLAN.md`
- 数据边界：安装测试使用 `%TEMP%` 隔离 userData；生产 `%APPDATA%\assignment-assistant` 未改动，未包含任何真实课程、作业、Cookie 或账号数据。

## 0. 版本

- 当前交付版本：0.2.0。`package.json`、`package-lock.json` 与 NSIS 元数据已同步；0.1.0 为上一构建，保留在 `release/` 供对照，不作为当前交付版本。

## 1. 构建环境

| 项目 | 值 |
|---|---|
| 系统 | Windows 10.0.26200 x64 |
| Node | v24.22.2 |
| npm | 11.19.0 |
| Electron | 45.3.1 |
| electron-builder | 26.18.1 |
| 目标 | win32 x64 NSIS |
| 签名 | 本机自签名证书 `CN=xxtassistant-selfsigned`（仅当前用户信任） |

## 2. 配置变更

- `source/package.json`
  - 增加 `productName: 学习通作业规划助手`、`author`。
  - 增加 `build` 配置：appId、asar、files 白名单、`extraResources` native addon、`extraFiles` THIRD_PARTY.md、win/nsis 选项。
  - 增加 `pack:dir`、`dist:win`、`dist:win:selfsigned` 脚本；新增 `electron-builder.selfsigned.cjs` 签名配置。
  - 将 `vue`、`frappe-gantt` 从 `dependencies` 移到 `devDependencies`。依据：Vite 已打包全部 renderer 依赖，Electron 主进程没有 `require("vue")`/`require("frappe-gantt")`；调整后 `npm ls --omit=dev` 为空，`app.asar` 从 17 MB 降至 1.8 MB。
- `source/.gitignore`
  - 增加 `release/`、`.cache/`。

## 3. 命令与结果

| 命令 | 结果 |
|---|---|
| `npm ci` | 0，按 lockfile 安装 362 packages |
| `npm run test:logic` | 0，33/33 |
| `npm run build` | 0 |
| `npm run build:native` | 0，生成 `desktop_host.node` |
| `npm run pack:dir` | 1，electron-builder 尝试从 GitHub 下载 Electron 时 ETIMEDOUT |
| `npx electron-builder --dir --win -c.electronDist=...` | 0 |
| `npx electron-builder --win nsis --x64 -c.electronDist=...` | 0 |
| `npx electron-builder --config electron-builder.selfsigned.cjs ... -c.electronDist=...` + 本机 `SIGNTOOL_PATH` | 0，自签名成功 |

### 离线 Electron 运行时说明

本机到 GitHub 的下载超时，但 npm 缓存中已有 `electron-v45.3.1-win32-x64.zip`。本次将缓存 zip 解压到 `source/.cache/electron-dist`，并通过命令行 `-c.electronDist` 指向该目录完成打包；`package.json` 的标准 `dist:win` 仍保留常规下载路径，未写死本机路径。

## 4. 产物

| 项目 | 值 |
|---|---|
| 安装包 | `source/release/assignment-assistant-Setup-0.2.0-x64.exe` |
| 安装包大小 | 123,018,768 字节（约 117.3 MiB） |
| SHA-256 | `9efb4d0596f0d3a456c2fda19119920b7061f22a1a27301a894346ed81199cc6` |
| 校验文件 | `source/release/SHA256SUMS.txt`（安装包与自签名公钥证书） |
| 自签名公钥证书 | `source/release/signing/xxtassistant-selfsigned.cer` |
| unpacked 目录 | `source/release/win-unpacked`（约 374 MB） |
| `app.asar` | 1,797,884 字节，35 个文件 |
| native addon | `resources/native/desktop_host.node`，141,824 字节，PE32+ x86-64 |
| 安装器元数据 | 产品名“学习通作业规划助手”，版本 0.2.0 |

## 5. 内容核对

- `app.asar` 包含：
  - `electron/**`（main、preload、adapters、weather、desktop-host、widget-manager、store、vault 等）；
  - `dist/index.html`、`dist/widget.html` 及全部 renderer chunk/CSS；
  - `build/icon.ico`、`build/icon.png`；
  - `package.json`。
- `app.asar` 不包含 `scripts/`、debug/fixture、测试输出、`node_modules`、store、vault、Cookie。
- 安装目录根包含 `THIRD_PARTY.md`、Electron/Chromium 许可文件。
- 页面加载 URL 为 `file:///.../resources/app.asar/dist/index.html` 和 `.../widget.html?type=daily`，未使用 localhost。
- native addon 位于 `resources/native/desktop_host.node`，与 `electron/desktop-host.js` 的 `process.resourcesPath/native/desktop_host.node` 路径一致。

## 6. 隔离安装验收

- 静默安装到 `%TEMP%\xxt-install-test`：exit 0。
- 安装后存在桌面快捷方式与开始菜单快捷方式，目标均指向安装目录 exe，图标为 exe/0。
- 卸载注册表项：`学习通作业规划助手 0.2.0`，卸载命令指向安装目录 uninstaller。
- 安装版使用隔离 userData 启动：
  - `storePath` 位于 `%TEMP%\xxt-installed-userdata`；
  - 主界面、日常组件均从安装目录 `app.asar` 加载；
  - `desktopIntegration` 状态为 `attached`，日常组件 `visible:true`，native addon 实际加载。
- 安装版使用合成 fixture 数据运行：
  - `debug-v4-resize.mjs`：8 方向手柄、min/max、吸附、折叠/展开、内部列表滚动通过；
  - `debug-v4-drag-snap.mjs`：实时边缘吸附、拖动提交、折叠/展开通过。
- `--autostart` 启动测试：进程无可显示的主窗口句柄，日常组件仍 attached/visible；未写入真实开机启动注册表。
- 静默卸载：exit 0；安装目录、桌面/开始菜单快捷方式、卸载注册表项均移除；测试 userData 保留；生产 store 保持 66,792 字节未变。

## 6.5 自签名

- 证书：`CN=xxtassistant-selfsigned, O=xxtassistant`，RSA 3072/SHA-256，有效期至 2029-12-03，私钥为当前用户不可导出；公钥证书见 `release/signing/xxtassistant-selfsigned.cer`。
- 已将公钥证书加入当前用户 `TrustedPublisher` 与 `Root`，本机 `Get-AuthenticodeSignature` 对安装包和主程序均返回 `Valid`；时间戳由 DigiCert RFC3161 服务提供。
- 签名覆盖主程序、NSIS 卸载器和安装包；指纹 `00BAB97C419F845872DBD0D6A041A665E057E0BE`。
- 签名后重新静默安装到临时目录 exit 0；安装后的主程序与卸载器 `Get-AuthenticodeSignature` 均为 `Valid`；静默卸载 exit 0，目录和桌面快捷方式移除。
- 该证书只用于本地测试。其他电脑未安装该公钥证书时仍是不受信任发布者；对外分发必须使用受信任 CA / Azure Trusted Signing 证书。
- 版本 0.2.0 重新打包后 smoke：unpacked app `getMeta().version=0.2.0`，native `attached`，日常组件 `visible:true`；安装器元数据 `FileVersion/ProductVersion=0.2.0`。0.1.0 的完整安装/卸载验收结论沿用，版本号变更未改业务代码。

## 7. 未验证

- 自签名只在当前用户证书存储中受信任；其他电脑仍会显示未知发布者，不适合对外分发。未做受信任 CA 签名。
- 未在安装向导中逐页点击（本次使用静默安装），未验证取消桌面快捷方式勾选的交互。
- 未做真实登录、Cookie 加密保存和登录后同步的安装版测试。
- 未做真实重启/登录项注册表的自动启动测试，只验证了 `--autostart` 启动分支。
- 未做覆盖升级安装测试。
- 未做多 DPI/多显示器、中文 IME、Explorer 重启、任务栏“显示桌面”按钮的安装版验收。
- 未做 per-machine/管理员安装、安装路径含空格/中文、非默认磁盘的完整矩阵。

## 8. 结论

安装包已生成，asar 内容、native addon 路径、隔离安装、启动、日常组件附挂、缩放/拖动回归和卸载数据保留均通过。该包已带本机自签名，可作内部测试使用；对外分发必须改用受信任 CA / Azure Trusted Signing 证书，并另行完成真实登录/同步、升级和完整安装向导验收。
