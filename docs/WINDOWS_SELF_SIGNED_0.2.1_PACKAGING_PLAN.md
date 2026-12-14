# 0.2.1 Windows x64 自签名安装包执行方案

编制于 2026-12-11，供接手打包的 agent 使用。目标是从包含“作业 → 课程屏蔽”入口的源码生成内部测试用 NSIS 安装包，使接收者能核对签名和文件哈希，并在安装版中实际完成一次屏蔽与恢复。本文是执行方案，下面的结果均需在本次构建中取得。

## 1. 构建输入与交付物

| 项目 | 本次基线 |
|---|---|
| 源码 | 仓库根目录下的 `source/`。编制时 `main` 为 `47a6166932f5`，包含顶部“课程屏蔽”按钮与弹层。执行时记录实际提交和影响打包的未提交改动。 |
| 版本和目标 | `package.json`、`package-lock.json` 的顶层及根包版本均为 `0.2.1`。Electron `45.3.1`，electron-builder `26.18.1`，Windows x64，当前用户 NSIS 向导安装。沿用 appId `com.xuexitong.assignment-assistant`。 |
| 构建入口 | `source/package.json` 的 `dist:win:selfsigned` 与 `source/electron-builder.selfsigned.cjs` 已存在。后者继承资源白名单，使用 Windows 证书存储、SHA-256 和 DigiCert RFC 3161 时间戳。 |
| 历史对照 | `docs/CODE_SIGNING_SELF_SIGNED_2026-12-03.md` 和 `docs/WINDOWS_INSTALLER_PACKAGING_REPORT_2026-12-02.md` 记录的是 **0.2.0**。编制时 `source/release/` 中有 0.1.0、0.2.0 安装器和旧校验清单。V5 功能的开发环境证据见 `docs/WIDGET_AND_DISPLAY_PREFERENCES_REPORT_2026-12-11.md`。 |
| 交付 | 在本次独立输出目录交付 `assignment-assistant-Setup-0.2.1-x64.exe`、对应的公钥 `.cer`、`SHA256SUMS.txt`、打包验收记录。`win-unpacked/` 用于核查。记录 D2 系统缩放的异机待验状态。 |

## 2. 签名身份与工具预检

使用 Windows x64 构建机、64 位 Node、项目锁文件、Python/Visual Studio C++ 工具链及 Windows SDK SignTool。历史构建使用 Node 24.22.2、npm 11.19.0，可作为复现参考。记录 `node -v`、`npm.cmd -v`、`node -p process.arch`、实际 SDK/编译器版本。以下 PowerShell 片段在同一会话、从仓库根进入 `source/` 后执行。预先确认构建所需代理、npm/Electron/NSIS 缓存及时间戳服务可用。

```powershell
Set-Location -LiteralPath .\source
$ErrorActionPreference = 'Stop'
$expectedThumb = '00BAB97C419F845872DBD0D6A041A665E057E0BE'
$signingSubject = 'xxtassistant-selfsigned'
$buildId = Get-Date -Format 'yyyyMMdd-HHmmss'
$outputDir = Join-Path (Get-Location).Path "release\0.2.1-$buildId"
if (Test-Path -LiteralPath $outputDir) { throw '输出目录已存在，请改用新构建编号' }
New-Item -ItemType Directory -Path $outputDir | Out-Null
git rev-parse HEAD
git status --short
node -p "const p=require('./package.json'), l=require('./package-lock.json'); [p.version,l.version,l.packages[''].version,l.packages['node_modules/electron'].version,l.packages['node_modules/electron-builder'].version].join(' / ')"
```

版本行预期 `0.2.1 / 0.2.1 / 0.2.1 / 45.3.1 / 26.18.1`。检查 `src/components/WorkListView.vue` 的顶部 `openCourseBlock` 入口、`.course-block-modal` 和 `toggleCourseBlock` 三处都在。若执行时版本或目标源码有出入，先确认交付基线，避免从旧 `dist` 或历史 `win-unpacked` 取文件。

**首选复用原证书。** 历史指纹只用来定位证书，文件签名算法仍为 SHA-256。原私钥按历史记录位于签名用户 `CurrentUser\My` 且不可导出。编制时用当前执行身份按该指纹查询 `My`、`Root`、`TrustedPublisher` 均未命中；这不足以判断原签名用户的证书是否仍在。请先在原 Windows 签名账户下执行以下只读检查。仓库旧 `.cer` 仅含公钥。

```powershell
$cert = Get-Item -LiteralPath "Cert:\CurrentUser\My\$expectedThumb"
if (-not $cert.HasPrivateKey) { throw '该账户没有此证书的签名私钥' }
if ($cert.NotBefore -gt (Get-Date) -or $cert.NotAfter -le (Get-Date)) { throw '签名证书不在有效期' }
$eku = $cert.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' }
if ('1.3.6.1.5.5.7.3.3' -notin $eku.EnhancedKeyUsages.Value) { throw '缺少代码签名用途' }
$cert | Select-Object Subject, Thumbprint, NotBefore, NotAfter, HasPrivateKey
```

**原签名身份无法使用时。** 先继续可做的依赖、逻辑、前端和 native 构建检查。若要更换内部测试签名身份，由负责人确认新的签名账户及证书。已有经批准的替代证书可直接使用；只有明确选择新建时，才在该签名账户创建独立、不可导出的代码签名密钥。示例如下；该分支随后也执行上面的证书检查，并在构建和报告中使用新主题及指纹。

```powershell
$signingSubject = 'xxtassistant-internal-test-2026'
$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=$signingSubject, O=xxtassistant" `
    -CertStoreLocation 'Cert:\CurrentUser\My' -KeyAlgorithm RSA -KeyLength 3072 `
    -HashAlgorithm SHA256 -KeyExportPolicy NonExportable -NotAfter (Get-Date).AddYears(3)
$expectedThumb = $cert.Thumbprint
```

自签名的信任范围由目标设备决定。测试账户按组织或设备所有者批准的方式信任**已独立核对指纹**的公钥；在专用测试 VM 上可由其所有者将公钥导入当前用户的 `Root`，按组织策略另配 `TrustedPublisher`。后者本身不能建立根信任。安装器不修改用户信任库，签名私钥留在签名账户。未建立信任的设备可能报告 `NotTrusted` 或显示 SmartScreen 提示，须与文件哈希错误、签名无效分别记录。

## 3. 锁定依赖、构建并签名

1. 在专用构建副本执行 `npm.cmd ci`。检查退出码，再确认 `node_modules` 中 Electron 和 builder 版本匹配锁文件。`npm ci` 会替换此副本的依赖目录；与正在开发的副本分开使用。外部命令每一步均检查 `$LASTEXITCODE`，下例可直接复用。
2. 逻辑回归使用合成数据。本机只运行与打包、屏蔽、字号、模块、迁移和其他非 D2 功能有关的测试。当前 `logic.test.mjs` 内混有选屏/几何测试，以下用名称排除这些用例；执行时若测试集有变化先更新筛选条件。异机可另行执行完整套件。V5 实施报告里的 41/41 是历史记录。

```powershell
function Assert-Exit([string]$step) {
    if ($LASTEXITCODE -ne 0) { throw "$step 失败，退出码 $LASTEXITCODE" }
}
npm.cmd ci
Assert-Exit '锁文件安装'
node --test '--test-skip-pattern=bounded geometry|visible display|target-display|display-edge snapping|V4 geometry' scripts/logic.test.mjs
Assert-Exit '非 DPI 逻辑回归'
npm.cmd run build
Assert-Exit '双入口前端构建'
npm.cmd run build:native
Assert-Exit '桌面宿主重编译'
node -e "const a=require('./native/desktop-host/build/Release/desktop_host.node'); if(a.apiVersion!==2 || a.boundsUnits!=='screen-physical-client' || typeof a.getClientScreenBounds!=='function' || typeof a.setClientScreenBounds!=='function') process.exit(1)"
Assert-Exit 'native v2 导出检查'
```

该 native 检查只加载模块并读取导出，不创建窗口。核对 `dist/index.html`、`dist/widget.html`、引用的 JS/CSS 和新编译 `desktop_host.node` 均存在。**本机保持系统缩放现状；不运行附挂、DPI 模拟或跨屏专项测试。**

3. 在同一 `source/` 中执行下列打包步骤。它将仓库 `dist:win:selfsigned` 的最后一步单独运行，使用上一段已构建好的输入，同时锁定证书指纹、全新输出目录和签名要求。使用项目内的 builder 可避免拉取其他版本。检查签名账户的构建会话没有配置其他证书文件/云签名的覆盖项，日志只记变量是否设置。

```powershell
$signTool = (Get-Command signtool.exe -ErrorAction SilentlyContinue).Source
if (-not $signTool) {
    $sdkBin = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    $signTool = Get-ChildItem -Path "$sdkBin\*\x64\signtool.exe" -File |
        Sort-Object { [version]$_.Directory.Parent.Name } -Descending |
        Select-Object -First 1 -ExpandProperty FullName
}
if (-not $signTool) { throw '需要 Windows SDK x64 SignTool' }
$env:SIGNTOOL_PATH = $signTool
if ($env:ELECTRON_BUILDER_OFFLINE -eq 'true') { throw '当前离线开关会禁用时间戳，请在可访问 TSA 的签名会话运行' }
$builder = (Resolve-Path '.\node_modules\.bin\electron-builder.cmd').Path
$buildArgs = @('--config','electron-builder.selfsigned.cjs','--win','nsis','--x64','--publish','never',
    '-c.forceCodeSigning=true', "-c.directories.output=$outputDir",
    "-c.win.signtoolOptions.certificateSubjectName=$signingSubject",
    "-c.win.signtoolOptions.certificateSha1=$expectedThumb")
& $builder @buildArgs
Assert-Exit '已签名的 NSIS 构建'
```

4. 若 Electron 下载失败，使用与锁文件一致、且 SHA-256 已对照 Electron 官方 `SHASUMS256.txt` 的 `electron-v45.3.1-win32-x64.zip`。在上段**调用 builder 前**执行 `$buildArgs += "-c.electronDist=$verifiedElectronZip"`，其中 `$verifiedElectronZip` 为已校验 zip 的绝对路径。编制时旧 `source/.cache/electron-dist/` 未见 `electron.exe`，仅凭目录存在不可复用。NSIS/辅助工具另用 builder 缓存或批准的下载源。历史可用的 SDK 路径为 `Windows Kits\10\bin\10.0.26100.0\x64\signtool.exe`。缓存解决工具下载，RFC 3161 时间戳仍需连接 TSA。签名、时间戳或工具链失败时记录失败环节，修复后换新的输出目录重跑；保留旧安装器和哈希清单。

## 4. 安装前的文件与签名门槛

使用本次输出的明确文件路径。以下验证函数在**已信任预期证书的验收账户**执行。若签名与验收分机，先在构建端按第 6 节导出公钥、生成交接哈希；验收端重新设定 `$outputDir`、`$expectedThumb`、`$signTool`，从独立交接记录核对指纹，再验证收到的二进制。证书链验证可完全在获准的验收端完成。

```powershell
$setupName = 'assignment-assistant-Setup-0.2.1-x64.exe'
$setup = Join-Path $outputDir $setupName
$unpacked = Join-Path $outputDir 'win-unpacked'
$appExe = Join-Path $unpacked '学习通作业规划助手.exe'
function Assert-ReleaseSignature([string]$file) {
    $s = Get-AuthenticodeSignature -LiteralPath $file
    if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Thumbprint -ne $expectedThumb -or -not $s.TimeStamperCertificate) {
        throw "验签未通过：$file ($($s.Status))"
    }
    & $signTool verify /pa /all /v /tw $file
    if ($LASTEXITCODE -ne 0) { throw "SignTool 验证失败：$file" }
}
Assert-ReleaseSignature $setup
Assert-ReleaseSignature $appExe
Get-Item -LiteralPath $setup,$appExe | Select-Object Name,Length,@{n='Version';e={$_.VersionInfo.ProductVersion}}
```

- 安装器、主程序的产品版本对应 0.2.1。记录实际字节数、发布者、指纹、文件摘要算法、时间戳时间和 TSA 信息。NSIS 构建日志应覆盖主程序、卸载器及最终安装器；安装后的卸载器另行实体验签。每个文件均须来自同一候选构建。
- 用 `& .\node_modules\.bin\asar.cmd list (Join-Path $unpacked 'resources\app.asar')` 核对 `electron/main.js`、`preload.js`、`electron/visibility.js`、双 HTML 入口、引用的 JS/CSS、图标和 `package.json`。确认 `THIRD_PARTY.md` 位于应用根目录、许可文件在场。清单不得带开发脚本、fixture、真实 store、vault、Cookies、证书私钥或测试输出。
- 比较 `native/desktop-host/build/Release/desktop_host.node` 与 `win-unpacked/resources/native/desktop_host.node` 的 SHA-256，两者应一致；安装后对第三份文件重复比较。检查安装包文件名架构、Electron 运行时及 native 均为 x64。以同一份已验签的最终 exe 执行下面的安装操作。

## 5. 安装版验收

**使用可还原的 Windows 测试 VM 或独立测试账户。** 应用的 `userData` 覆盖仅隔离业务数据；NSIS 还有卸载注册项、快捷方式，打包版启动也会检查开机启动设置。请在干净测试账户安装，避免与日常使用的同 appId 版本冲突。新装与覆盖升级各从独立快照开始。

**启动前准备。** 在测试账户为本轮生成唯一临时目录。在独立 PowerShell 会话把 `TEMP`、`TMP` 指向该空目录，再在包含 `source/scripts/` 的验证副本运行 `node scripts/debug-fixture.mjs`。此脚本会重建其固定的 `xxt-electron-debug` 子目录，标准输出为实际 fixture userData。把该路径写入 `ASSIGNMENT_ASSISTANT_USER_DATA`，并将 `ASSIGNMENT_ASSISTANT_SKIP_LOGIN`、`ASSIGNMENT_ASSISTANT_SKIP_LAUNCH_SYNC`、`ASSIGNMENT_ASSISTANT_SKIP_AUTH_CHECK` 均设为 `1`。只在确认路径属于本次 fixture 后编辑其中的 JSON，在设置中合并以下字段，保留合成课程和作业。

```json
{
  "desktopWidgets": { "settingsVersion": 5, "enabled": { "daily": true }, "desktopIntegration": { "enabled": false } },
  "startup": { "launchAtLogin": false, "syncOnLaunch": false },
  "weather": { "enabled": false, "useLocation": false }
}
```

**新装。** 运行已验签安装器，使用当前用户模式，选择本次独有安装目录。向导完成页取消“运行”，从上述验证会话启动安装后的主程序。若使用静默安装，用 `Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru` 在干净测试账户安装到默认位置，检查 `ExitCode`；从本轮卸载项或桌面快捷方式解析真实安装目录。核对开始菜单/桌面快捷方式、卸载项及目标路径。对安装后的主程序、该目录中实际的 NSIS 卸载器再次运行 `Assert-ReleaseSignature`。安装后的 `app.asar` 和 `.node` 分别与 `win-unpacked` 对应文件比对哈希。

| 编号 | 从安装版执行的操作 | 通过条件 |
|---|---|---|
| P1 确认是当前安装版 | 启动安装目录中的 exe，打开主界面与 daily。 | 版本 0.2.1，主窗和组件均从安装目录 `resources/app.asar/dist/` 下各自的 HTML 加载；测试数据路径属于本轮 fixture；应用可在无 Vite 服务时打开。 |
| **P2 作业页常驻入口（必测）** | 打开“作业列表”（窄栏“作业”），在“全部课程”状态直接点击页头“课程屏蔽”。在弹层按名称或 ID 搜索合成课 A，点“屏蔽”，查看按钮计数与作业列表。重启后从**同一入口**搜索 A 并点“恢复”。 | 有课程数据时，无需预选某门课就能打开；弹层在屏蔽后仍能找到 A，支持恢复。A 作业和对应图条、组件时间线随之消失/恢复，另一门课与本地待办仍可见，两次操作前后同步选择及原始作业数一致。无课程时入口可见且禁用。保存一次点击路径、计数变化及重启结果作为证据。 |
| P3 分层屏蔽 | 先单独屏蔽 A1，再通过顶部按钮屏蔽/恢复 A；从设置面板恢复 A1。 | 恢复 A 只恢复该课其余作业，逐条恢复 A1 后再次可见；顶部面板、设置和课程选择器状态一致。 |
| P4 V5 普通界面 | 软件字号改到 120%，组件点 A+ 再恢复跟随；四个默认模块中任选一个移除、添加、拖动换序、重开。查看主界面长期图下方。 | 字号在两个窗口分别生效；默认天气、今日提示、待办、学习任务，添加无重复、顺序持久化；日历仅出现一次，位于半年甘特与时间未知区之间。 |
| P5 生命周期与卸载 | 主窗口关闭后用托盘重新打开，再由托盘退出；运行本次安装目录的卸载器。 | 主窗可唤起，退出释放进程。卸载后本次程序、快捷方式及卸载项已移除，fixture 中的作业、待办和设置仍能读回。 |
| P6 从 0.2.0 覆盖升级 | 在另一干净快照核对历史签名包及历史哈希后安装 0.2.0。使用同一合成 userData，预置 **V4** `desktopWidgets`、关闭桌面挂载，设置一个易识别的视图范围、展开尺寸和待办；彻底退出后，原地安装 0.2.1 并启动。 | 安装记录与快捷方式指向 0.2.1；首次打开显示新增入口。业务 schema 3、合成记录及原视图范围保留，组件配置迁至 V5，默认四模块，第二次启动不再迁移。历史包不可用时列出缺少的输入，把真实覆盖升级记为待验。 |

`scripts/debug-v5-features.mjs` 可用于 P3/P4 的补充，脚本会修改 fixture，可单独使用一份初始数据。若使用脚本，给安装版启用只监听 `127.0.0.1` 的临时 CDP 端口，将 `DEBUG_CDP_PORT` 设为同一端口，先核对页面和进程来自安装目录。该脚本用 `setItemHidden` 设置条目，不能替代 P2 的真实按钮点击。P2 可人工点击或通过 UI 自动化点击渲染的按钮。

**D2 另列“待异机验证”。** 本机只做编译、资源/导出核查与关闭桌面挂载的普通界面验收。系统缩放 100/125/150/200%、混合 DPI、负坐标、跨屏、热拔插及真实桌面附挂留在获准的异机，沿用 V5 方案 D2 矩阵。普通界面的字号操作和打包成功不构成 D2 通过证据。

## 6. 校验清单、异常处理与交接

在签名账户从**本次实际使用的证书**导出公钥。用最终签名后的文件计算摘要；可先随候选包交接给验收机，交付前再复核。以下文件名均相对于本次输出目录。

```powershell
$setupName = 'assignment-assistant-Setup-0.2.1-x64.exe'
$publicName = 'xxtassistant-0.2.1-signer.cer'
$publicPath = Join-Path $outputDir $publicName
Export-Certificate -Cert $cert -FilePath $publicPath -Type CERT | Out-Null
if ([System.Security.Cryptography.X509Certificates.X509Certificate2]::new($publicPath).Thumbprint -ne $expectedThumb) {
    throw '导出公钥与预期签名证书不符'
}
$lines = foreach ($name in @($setupName, $publicName)) {
    $hash = (Get-FileHash -LiteralPath (Join-Path $outputDir $name) -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $name"
}
Set-Content -LiteralPath (Join-Path $outputDir 'SHA256SUMS.txt') -Value $lines -Encoding ascii
```

| 现象 | 处理与交付判断 |
|---|---|
| 找不到原私钥、同主题有多张证书、签名用户与执行账户不同 | 以指纹及私钥权限定位原签名账户；改用新签名身份需记录授权和新指纹。旧 `.cer` 或旧 exe 无法用于给新版本签名。 |
| 安装器有签名，但任一产品 exe 无时间戳、签名主体错误或摘要不匹配 | 保留失败日志，复查 builder 参数、TSA、证书用途和产物路径，从新目录重建并完整验签。失败候选不交付为合格包。 |
| 程序启动但看不到顶部按钮，或 native 契约错误 | 核对运行进程路径、版本、app.asar/原生模块哈希及源码提交；防止旧进程或旧快捷方式接管。重新构建对应资源与整包，重复 P1/P2。 |
| 安装或升级失败 | 保留候选文件、退出码和已脱敏日志。测试环境用快照复原；避免用旧程序回写已升级的用户数据。记录仍能独立验证的签名、文件与其他用例。 |

验收记录至少填写源码提交、工具版本、构建命令与退出码、签名账户的证书指纹、签名/时间戳结果、安装器大小与 SHA-256、native v2 哈希、P1–P6 的通过/失败/未执行及原因、D2 状态、四项交付物路径。测试证据只使用合成数据。内部交接前用清单复算交付副本；构建流程使用 `--publish never`。

**给执行 agent 的起始指令**

> 请按 `docs/WINDOWS_SELF_SIGNED_0.2.1_PACKAGING_PLAN.md` 从含“作业 → 课程屏蔽”常驻入口的 0.2.1 源码构建 Windows x64 自签名 NSIS 安装包。先核对签名身份，再在独立目录构建、验签；在隔离测试账户从安装后的页头按钮完成屏蔽与恢复，并检查升级、卸载及数据保留。交付安装器、公钥、SHA-256 清单和本次实际验收记录。系统缩放专项留给异机。
