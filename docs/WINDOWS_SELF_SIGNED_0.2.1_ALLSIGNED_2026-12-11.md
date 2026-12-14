# 0.2.1 全 PE 自签名变体记录

- 日期：2026-12-11
- 源码提交：`47a6166932f55ae1aaf9eb74467960721b49145d`
- 构建编号：`20261211-150124-allsigned2`
- 证书：`CN=xxtassistant-selfsigned, O=xxtassistant`，SHA-1 `00BAB97C419F845872DBD0D6A041A665E057E0BE`
- 时间戳：DigiCert RFC 3161

## 补签范围

`electron-builder.selfsigned.cjs` 增加 `afterPack` 钩子，调用 `scripts/sign-win-binaries.cjs`，在 NSIS 组装前把 `win-unpacked` 内所有未签名 PE 文件补签：

- `dxcompiler.dll`
- `ffmpeg.dll`
- `resources/native/desktop_host.node`
- `vk_swiftshader.dll`
- `vulkan-1.dll`
- `学习通作业规划助手_wer.dll`

主程序由 electron-builder 在资源编辑后自行签名；`d3dcompiler_47.dll` 原本已有 Microsoft 签名，跳过。  
最终 `win-unpacked` 共 9 个 PE 文件，全部 `Valid` 且带时间戳：8 个自签名 + 1 个 Microsoft 签名。

## 文件摘要

| 文件 | 字节 | SHA-256 |
|---|---:|---|
| `assignment-assistant-Setup-0.2.1-x64.exe` | 123,065,736 | `990169a07c90d08d7eaf5aac9c3e4b92658dd2ba9afe624e47e2793c678aee78` |
| `xxtassistant-0.2.1-signer.cer` | 1,094 | `6207cb982ec1f1fad66859e7d80f6b2745915b46baa6f92d14cae6a5245858ca` |
| `win-unpacked/学习通作业规划助手.exe` | 250,347,752 | `db834b5b93fefd145eb1c2218139c777622c0414aa615b86706609f1c3205bfc` |
| `win-unpacked/resources/native/desktop_host.node` | 148,688 | `d52d9724fdd421985a8da133788497f96ad4fe72ffc07fc1888f6365a5b6c895` |
| `win-unpacked/resources/app.asar` | 1,854,672 | `526dbc438d3639a1e8534f7e87b47ec5f68d13c2fc4aeaa80c8230ba8bbda4f8` |

- 安装器、主程序、卸载器、`elevate.exe`、原生模块和 5 个 DLL 均 `Valid` 且有时间戳。
- 已抽取 NSIS 安装器内容核对：上述 6 个补签文件与 `win-unpacked` 哈希一致，签名 `Valid`、指纹一致、带时间戳。
- `win-unpacked` 启动 smoke 通过：版本 0.2.1，主窗与组件均从 `resources/app.asar/dist/` 加载；无 Vite 服务。
- 原生模块加载 smoke 通过：`apiVersion=2`、`boundsUnits=screen-physical-client`、两个客户区物理像素函数存在。

## 边界

**本变体仍使用自签名证书，不能通过 Windows 11 Smart App Control。** 补签只解决“包内文件是否有签名”的覆盖问题，不会让 SAC/公共信任认可该发布者。普通用户仍需受信任代码签名证书（EV / Artifact Signing / SignPath / Certum）或 Microsoft Store；专用测试机需关闭 SAC 并信任该公钥。

本变体未重新执行完整 P1–P6 安装版验收；前述 0.2.1 安装/升级/卸载/功能验收针对上一候选构建。此次只变更签名覆盖，已验证安装器内嵌文件、全 PE 验签和启动 smoke。
