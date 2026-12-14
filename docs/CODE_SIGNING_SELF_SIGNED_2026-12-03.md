# 本机自签名代码签名记录

- 日期：2026-12-03
- 用途：本机/内部测试安装包签名。
- 边界：自签名证书不等同于受信任发布者；其他电脑仍会显示未知发布者，不能用于对外分发。

## 证书

| 项目 | 值 |
|---|---|
| Subject | `CN=xxtassistant-selfsigned, O=xxtassistant` |
| 指纹（SHA-1） | `00BAB97C419F845872DBD0D6A041A665E057E0BE` |
| 算法 | RSA 3072 / SHA-256 |
| 有效期至 | 2029-12-03 |
| 私钥 | 当前用户 `Cert:\CurrentUser\My`，不可导出 |
| 公钥证书 | `source/release/signing/xxtassistant-selfsigned.cer` |
| 当前用户信任 | `Cert:\CurrentUser\TrustedPublisher` 与 `Cert:\CurrentUser\Root` |

## 签名覆盖

- `release/win-unpacked/学习通作业规划助手.exe`
- NSIS 卸载器
- `release/assignment-assistant-Setup-0.2.0-x64.exe`
- 时间戳：DigiCert RFC3161

本机验证：

```powershell
Get-AuthenticodeSignature 'release\assignment-assistant-Setup-0.2.0-x64.exe' |
  Format-List Status,StatusMessage,SignerCertificate
```

当前结果为 `Valid`，发布者为 `CN=xxtassistant-selfsigned, O=xxtassistant`。签名后的 0.2.0 安装包已重新静默安装到临时目录，安装后的主程序和卸载器签名也均为 `Valid`，静默卸载 exit 0。

## 重新构建

```powershell
Set-Location source
npm run dist:win:selfsigned
```

`electron-builder.selfsigned.cjs` 使用当前用户证书存储中的 `certificateSubjectName`，不会导出或写入私钥文件。

本次环境额外使用了：

```powershell
$env:SIGNTOOL_PATH = "<path-to-Windows-SDK-signtool.exe>"
npx electron-builder --config electron-builder.selfsigned.cjs --win nsis --x64 `
  -c.electronDist="<electron-runtime-directory>"
```

原因是本机无法从 GitHub 下载 Electron/winCodeSign 工具，改用已缓存的 Electron 45.3.1 运行时和 Windows SDK 的 signtool。若网络正常，`npm run dist:win:selfsigned` 可直接使用。

## 其他电脑

其他电脑没有该自签名根证书，仍会显示未知发布者。若确需在某台测试机信任它，可手动安装 `xxtassistant-selfsigned.cer`，但这会信任该证书签名的所有程序，必须由设备所有者明确决定。

## 移除此证书

```powershell
Remove-Item 'Cert:\CurrentUser\TrustedPublisher\00BAB97C419F845872DBD0D6A041A665E057E0BE'
Remove-Item 'Cert:\CurrentUser\Root\00BAB97C419F845872DBD0D6A041A665E057E0BE'
Remove-Item 'Cert:\CurrentUser\My\00BAB97C419F845872DBD0D6A041A665E057E0BE'
```

最后一条会删除私钥，之后 `dist:win:selfsigned` 将无法再签名。

## 对外分发

对外分发必须使用受信任代码签名证书（OV/EV 或 Azure Trusted Signing）。自签名证书只能证明文件被该私钥签过，不能提供公共信任链或 SmartScreen 发布者信誉。
