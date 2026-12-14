$ErrorActionPreference = "Stop"
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class XxtWin32b {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int maxCount);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
"@

function Get-XxtWindows {
  $result = New-Object System.Collections.ArrayList
  $callback = [XxtWin32b+EnumWindowsProc]{
    param([IntPtr]$hWnd, [IntPtr]$lParam)
    $length = [XxtWin32b]::GetWindowTextLength($hWnd)
    if ($length -gt 0) {
      $builder = New-Object System.Text.StringBuilder ($length + 2)
      [void][XxtWin32b]::GetWindowText($hWnd, $builder, $builder.Capacity)
      $processIdValue = [uint32]0
      [void][XxtWin32b]::GetWindowThreadProcessId($hWnd, [ref]$processIdValue)
      [void]$result.Add([pscustomobject]@{
        Handle = $hWnd
        Title = $builder.ToString()
        Visible = [XxtWin32b]::IsWindowVisible($hWnd)
        ProcessId = $processIdValue
      })
    }
    return $true
  }
  [void][XxtWin32b]::EnumWindows($callback, [IntPtr]::Zero)
  return $result
}

$hostProcess = Get-CimInstance Win32_Process | Where-Object {
  $_.Name -eq "electron.exe" -and $_.CommandLine -like "*--autostart*" -and $_.CommandLine -like "*remote-debugging-port=9251*"
} | Select-Object -First 1
if (-not $hostProcess) { throw "autostart host process not found" }
$main = Get-XxtWindows | Where-Object {
  $_.Title -eq "学习帮" -and $_.ProcessId -eq $hostProcess.ProcessId
} | Select-Object -First 1
if (-not $main) { throw "main window not found" }
$targets = Invoke-RestMethod -Uri "http://127.0.0.1:9251/json/list"
$rendererCount = @($targets | Where-Object { $_.type -eq "page" }).Count
$dailyCount = @($targets | Where-Object { $_.type -eq "page" -and $_.url -like "*type=daily*" }).Count
if ($rendererCount -ne 2 -or $dailyCount -ne 1) { throw "V2 autostart should expose main + one daily renderer" }
$firstState = [pscustomobject]@{
  mainVisibleAtAutostart = $main.Visible
  rendererCount = $rendererCount
  dailyRendererCount = $dailyCount
}
if ($main.Visible) { throw "autostart should keep the main window hidden" }

$env:ASSIGNMENT_ASSISTANT_USER_DATA = "$env:TEMP/xxt-electron-debug/userdata"
$env:ASSIGNMENT_ASSISTANT_SKIP_LOGIN = "1"
$env:ASSIGNMENT_ASSISTANT_SKIP_LAUNCH_SYNC = "1"
$env:ASSIGNMENT_ASSISTANT_SKIP_AUTH_CHECK = "1"
$second = Start-Process -FilePath (Join-Path (Get-Location) "node_modules/electron/dist/electron.exe") -ArgumentList "." -WorkingDirectory (Get-Location) -PassThru
$secondExited = $false
try {
  Wait-Process -Id $second.Id -Timeout 8 -ErrorAction Stop
  $secondExited = $true
} catch {
  $secondExited = $false
}
Start-Sleep -Milliseconds 1200
$mainAfter = Get-XxtWindows | Where-Object { $_.Handle -eq $main.Handle } | Select-Object -First 1
$hostAlive = [bool](Get-Process -Id $hostProcess.ProcessId -ErrorAction SilentlyContinue)
if (-not $secondExited) { throw "second instance did not exit; single-instance lock failed" }
if (-not $mainAfter.Visible) { throw "manual second launch did not show the main window" }

[pscustomobject]@{
  firstState = $firstState
  secondExited = $secondExited
  secondExitCode = $second.ExitCode
  mainVisibleAfterManualLaunch = $mainAfter.Visible
  hostAlive = $hostAlive
} | ConvertTo-Json -Depth 4
