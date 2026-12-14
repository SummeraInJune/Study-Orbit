$ErrorActionPreference = "Stop"
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class XxtWin32 {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int maxCount);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
}
"@

function Get-XxtWindows {
  $result = New-Object System.Collections.ArrayList
  $callback = [XxtWin32+EnumWindowsProc]{
    param([IntPtr]$hWnd, [IntPtr]$lParam)
    $length = [XxtWin32]::GetWindowTextLength($hWnd)
    if ($length -gt 0) {
      $builder = New-Object System.Text.StringBuilder ($length + 2)
      [void][XxtWin32]::GetWindowText($hWnd, $builder, $builder.Capacity)
      $pidValue = [uint32]0
      [void][XxtWin32]::GetWindowThreadProcessId($hWnd, [ref]$pidValue)
      [void]$result.Add([pscustomobject]@{
        Handle = $hWnd
        Title = $builder.ToString()
        Visible = [XxtWin32]::IsWindowVisible($hWnd)
        ProcessId = $pidValue
      })
    }
    return $true
  }
  [void][XxtWin32]::EnumWindows($callback, [IntPtr]::Zero)
  return $result
}

$main = Get-XxtWindows | Where-Object { $_.Title -eq "学习帮" } | Select-Object -First 1
if (-not $main) { throw "main window not found" }
$hostProcess = Get-CimInstance Win32_Process | Where-Object {
  $_.Name -eq "electron.exe" -and $_.CommandLine -like "*electron.exe . --remote-debugging-port=9250*"
} | Select-Object -First 1
if (-not $hostProcess) { throw "host process not found" }

$before = [pscustomobject]@{
  handle = $main.Handle.ToInt64()
  visible = $main.Visible
  processId = $hostProcess.ProcessId
}

[void][XxtWin32]::PostMessage($main.Handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
Start-Sleep -Milliseconds 1200
$afterClose = Get-XxtWindows | Where-Object { $_.Handle -eq $main.Handle } | Select-Object -First 1
$processAliveAfterClose = [bool](Get-Process -Id $hostProcess.ProcessId -ErrorAction SilentlyContinue)
if (-not $afterClose) { throw "main window was destroyed instead of hidden" }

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
$afterSecond = Get-XxtWindows | Where-Object { $_.Handle -eq $main.Handle } | Select-Object -First 1
$processAliveAfterSecond = [bool](Get-Process -Id $hostProcess.ProcessId -ErrorAction SilentlyContinue)

[pscustomobject]@{
  before = $before
  afterCloseVisible = $afterClose.Visible
  processAliveAfterClose = $processAliveAfterClose
  secondExited = $secondExited
  secondExitCode = if ($secondExited) { $second.ExitCode } else { $null }
  afterSecondVisible = $afterSecond.Visible
  processAliveAfterSecond = $processAliveAfterSecond
  visibleWindows = @(Get-XxtWindows | Where-Object { $_.Visible -and $_.ProcessId -eq $hostProcess.ProcessId } | ForEach-Object { $_.Title })
} | ConvertTo-Json -Depth 4
