# 学习帮 v0.2.2.0 · Windows x64 自签名安装包

交付文件：`source/release/0.2.2.0-3e4abb3/学习帮-Setup-0.2.2.0-x64.exe`（121,792,384 字节），同目录附 `.exe.sha256`。

SHA-256：`DDFB09E1F473E2E1E489429959AA32966B08604E9F13DBCB0FF75A93B52BBA1F`

## 构建来源

1. 使用 `git archive 3e4abb3:source` 独立导出，仅取该提交的源码，排除本地备份、预览数据、旧依赖与历史构建目录。
2. 运行 `npm ci --prefer-offline --ignore-scripts --no-audit --no-fund`，单独运行 `node node_modules/electron/install.js` 并核对 Electron 45.3.1。
3. `npm run test:logic` 45/45 通过，`npm run build` 和 `npm run build:native` 均成功。
4. 使用 Windows SDK 10.0.26100.0 x64 SignTool 和当前用户项目证书，在导出目录执行：

```powershell
$env:SIGNTOOL_PATH='<path-to-Windows-SDK-signtool.exe>'
$runtime=(Resolve-Path node_modules/electron/dist).Path
& .\node_modules\.bin\electron-builder.cmd --config electron-builder.selfsigned.cjs --win nsis --x64 "-c.electronDist=$runtime" --publish never
```

## 交付校验

- 安装包、主程序的 ProductName 均为学习帮，产品及文件版本均为 0.2.2.0。保留原应用 ID 和旧用户数据路径以兼容升级。
- 当前用户环境下安装器及 9 个应用 EXE/DLL/NODE 的 Authenticode 状态均为 Valid，全部有时间戳。`d3dcompiler_47.dll` 保留 Microsoft Windows 签名；其余使用 `xxtassistant-selfsigned`，证书指纹 `00BAB97C419F845872DBD0D6A041A665E057E0BE`。
- 从交付 EXE 提取内嵌 7z，77 个文件的相对路径和 SHA-256 均与 `win-unpacked` 一致。检查 `app.asar` 清单，仅包含 build 图标、dist 前端、electron 运行代码和 package.json。PNG 与用户原图一致，ICO 与源码一致，SVG 与原图统一换行后相同。
- 自签名在其他计算机上的信任状态取决于目标环境。

## 当前用户覆盖安装实测（2026-12-14）

- 旧版 0.2.1.1 未运行。安装前已备份程序和用户目录，并逐文件校验。使用上述安装器 `/S` 原路径升级，退出码 0；仅保留新版卸载登记，主程序、卸载程序验签有效，已安装的 77 个应用文件与构建输出一致。
- 桌面和开始菜单快捷方式均已更名并指向新程序。静默安装后、首次启动前，原开机启动项仍指向旧文件名；手动启动一次学习帮后自动修正，保留 `--autostart`。未重启 Windows 验证。
- 主窗口持续响应。原目录内 schema 3 升至 4，旧课程与作业 ID 全部保留，新增作业与同步日志相符，无淘汰。天气缓存和登录 Cookie 刷新，其他设置保留。旧版无手动任务、待办样本，未验证非空迁移。未做 UI 全流程或本机 DPI 测试。
