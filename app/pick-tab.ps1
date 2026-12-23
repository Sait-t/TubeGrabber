# TubeGrab "pick tab" eyedropper helper.
# Waits for the user to click a browser window, then reads that window's
# address bar via Windows UI Automation and prints {url, browser} as JSON.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File pick-tab.ps1 [-TimeoutSeconds 10]
param([int]$TimeoutSeconds = 10, [int]$TestHandle = 0)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Win {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
"@

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$allow = @("chrome", "msedge", "brave", "opera", "vivaldi", "firefox")

function Get-ForegroundBrowser {
  $hwnd = [Win]::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) { return $null }
  $procId = 0
  [Win]::GetWindowThreadProcessId($hwnd, [ref]$procId) | Out-Null
  if ($procId -eq 0) { return $null }
  try {
    $name = (Get-Process -Id $procId -ErrorAction Stop).ProcessName.ToLowerInvariant()
  } catch { return $null }
  if ($allow -notcontains $name) { return $null }
  return @{ hwnd = $hwnd; name = $name }
}

function Get-EditValue($e) {
  $vp = $null
  if ($e.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
    $v = [string]$vp.Value
    if ($v) { return $v }
  }
  # Chromium exposes the bar's text via TextPattern, not ValuePattern.
  $tp = $null
  if ($e.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$tp)) {
    try {
      $t = [string]$tp.DocumentRange.GetText(2048)
      if ($t) { return $t }
    } catch { }
  }
  return $null
}

function Get-AddressUrl($hwnd) {
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if ($null -eq $root) { return $null }
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Edit)
  $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
  # Preferred: the address/location bar by name.
  foreach ($e in $edits) {
    if ($e.Current.Name -match 'address|location') {
      $v = Get-EditValue $e
      if ($v) { return $v }
    }
  }
  # Fallback (localized Windows / odd names): any edit whose value looks like a URL.
  foreach ($e in $edits) {
    $v = Get-EditValue $e
    if ($v -and $v -match '^https?://') { return $v }
  }
  return $null
}

if ($TestHandle -ne 0) {
  $u = Get-AddressUrl ([IntPtr]$TestHandle)
  if (-not $u) { Start-Sleep -Milliseconds 500; $u = Get-AddressUrl ([IntPtr]$TestHandle) }
  if ($u) { @{ url = $u; browser = "test" } | ConvertTo-Json -Compress; exit 0 }
  exit 1
}

$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$tried = ""
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 120
  $fw = Get-ForegroundBrowser
  if ($null -eq $fw) { continue }
  if ($fw.name -ne $tried) {
    $tried = $fw.name
    $url = Get-AddressUrl $fw.hwnd
    if (-not $url) {
      # Chromium enables its a11y tree on first UIA query — give it a beat.
      Start-Sleep -Milliseconds 400
      $url = Get-AddressUrl $fw.hwnd
    }
    if ($url) {
      @{ url = $url; browser = $fw.name } | ConvertTo-Json -Compress
      exit 0
    }
    $tried = ""   # allow another attempt at the same window later
  }
}
[Console]::Error.WriteLine("no address readable")
exit 1