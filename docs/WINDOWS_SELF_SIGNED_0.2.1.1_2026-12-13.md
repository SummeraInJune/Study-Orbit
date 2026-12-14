# 0.2.1.1 签名与打包说明

- 日期：2026-12-13
- 源码基线：`47a6166932f55ae1aaf9eb74467960721b49145d`，另含工作区中另一 agent 的主题/界面修改（未提交）
- 构建编号：`20261213-131027-v2`
- 证书：`CN=xxtassistant-selfsigned, O=xxtassistant`
- SHA-1：`00BAB97C419F845872DBD0D6A041A665E057E0BE`
- 时间戳：DigiCert RFC 3161

## 版本说明

electron-builder 26.18.1 要求 `package.json` 版本为三段 semver，不能直接使用 `0.2.1.1`。因此：

- npm 包版本：`0.2.1`
- 发布/显示版本：`displayVersion: 0.2.1.1`
- 通过 `extraMetadata.version` 与 `buildVersion` 写入打包产物

实际结果：

- 安装器 ProductVersion：`0.2.1.1`
- 安装器文件名：`assignment-assistant-Setup-0.2.1.1-x64.exe`
- app 内 `getVersion()` / 设置页显示：`0.2.1.1`
- 主程序 PE FileVersion：`0.2.1.1`（ProductVersion 资源由 electron-builder 按 semver 写为 `0.2.1.0`）

## 交付物

| 文件 | 字节 | SHA-256 |
|---|---:|---|
| `assignment-assistant-Setup-0.2.1.1-x64.exe` | 123,075,528 | `b4e48b2210ae2515731be80784b25ac4eda65da210d0e2f05ac1f578b3830edc` |
| `assignment-assistant-Portable-0.2.1.1-x64.zip` | 154,798,459 | `372bbaa40a7189447583ac88692625241fbff333c576b0eadef9901839d829f9` |
| `xxtassistant-0.2.1.1-signer.cer` | 1,094 | `6207cb982ec1f1fad66859e7d80f6b2745915b46baa6f92d14cae6a5245858ca` |
| `win-unpacked/学习通作业规划助手.exe` | 250,347,752 | `feb582f0b972fc14540896353e80fcfea0ca5fc2944b8caa56d6cb603b93c583` |
| `win-unpacked/resources/native/desktop_host.node` | 148,688 | `061c5d8702e3290e6ae7da86718c6b4f3e8f45f20e4280da893bea41b2972589` |

## 签名覆盖

- `afterPack` 钩子补签 6 个原本未签名的 PE：`dxcompiler.dll`、`ffmpeg.dll`、`desktop_host.node`、`vk_swiftshader.dll`、`vulkan-1.dll`、`学习通作业规划助手_wer.dll`
- 主程序由 electron-builder 在资源编辑后签名；`d3dcompiler_47.dll` 保留 Microsoft 签名
- `win-unpacked` 共 9 个 PE：9 个 `Valid`，0 个 `NotSigned`，0 个缺时间戳
- 从安装器抽取核对：DLL/native 与 `win-unpacked` 哈希一致、签名有效、带时间戳
- 便携 ZIP 解压核对：9 个 PE 全部 `Valid`，主程序/原生模块哈希与 `win-unpacked` 一致

## 功能与冒烟

- 另一 agent 的界面主题与精简布局已包含：8 套主题、导航图标、主界面/作业/待办/学习任务/设置页布局调整
- 便携目录启动 smoke：版本 `0.2.1.1`，主窗与组件均从 `resources/app.asar/dist/` 加载；无 Vite
- 作业页 smoke：页头“课程屏蔽”入口可见且可用，弹层列出两门合成课程
- 未在当前账户重新安装 0.2.1.1，以免覆盖正在使用的 0.2.0 安装；安装器通过签名与内嵌文件核对，便携目录完成启动 smoke
- 本次未重跑完整 P1–P6 安装验收

## 边界

两个产物均使用自签名证书，**仍不能通过 Windows 11 Smart App Control**；自签名仅解决包内 PE 签名覆盖。普通用户需受信任代码签名证书或 Microsoft Store；专用测试机需所有者同意关闭 SAC 并信任公钥。便携版数据仍保存在 `%APPDATA%\学习通作业规划助手`，不是完全绿色。
