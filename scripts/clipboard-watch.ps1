# vision-bridge clipboard watchdog
# Watches the Windows clipboard; whenever the user takes a screenshot
# (Win+Shift+S / Snipping Tool), the image auto-saves to <repo>/caps/shot_N.png
# with content-based dedupe (identical images are never re-saved).
#
# Start minimized:  start-clipboard-watch.bat
# Stop:             stop-clipboard-watch.bat   (or Ctrl+C in this window)
#
# Requires STA: Windows PowerShell 5.1 consoles are STA by default, but the
# launcher passes -STA explicitly so this also works under pwsh 7 (MTA default).

param(
  [int]$IntervalMs = 500,
  [switch]$NoDedupe          # debug only: disable content dedupe (do not use normally)
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$capsDir   = Join-Path (Split-Path -Parent $scriptDir) 'caps'
New-Item -ItemType Directory -Force -Path $capsDir | Out-Null
$logPath   = Join-Path $capsDir 'watchdog.log'
$lastHash  = $null

function Get-NextShotNumber {
  $maxN = 0
  Get-ChildItem -Path $capsDir -Filter 'shot_*.png' -ErrorAction SilentlyContinue | ForEach-Object {
    if ($_.BaseName -match '^shot_(\d+)$') {
      $n = [int]$Matches[1]
      if ($n -gt $maxN) { $maxN = $n }
    }
  }
  return $maxN + 1   # robust against deleted shots (never reuses a number)
}

function Save-ClipboardShot {
  $img = [System.Windows.Forms.Clipboard]::GetImage()
  if (-not $img) { return $false }
  $bytes = $null
  try {
    $ms = New-Object System.IO.MemoryStream
    $img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bytes = $ms.ToArray()
    $ms.Dispose()
  } finally {
    $img.Dispose()          # MUST dispose — loop leaks GDI handles otherwise
  }

  if (-not $bytes -or $bytes.Length -eq 0) { return $false }

  if (-not $NoDedupe) {
    $sha  = [System.Security.Cryptography.SHA256]::Create()
    $hash = ([BitConverter]::ToString($sha.ComputeHash($bytes)) -replace '-', '').ToLower()
    $sha.Dispose()
    if ($hash -eq $script:lastHash) { return $false }   # clipboard unchanged -> skip (anti-flood)
    $script:lastHash = $hash   # $script: prefix is REQUIRED — a plain assignment would
  }                            # create a LOCAL var (PowerShell function scope)

  $n    = Get-NextShotNumber
  $path = Join-Path $capsDir ('shot_{0}.png' -f $n)
  [System.IO.File]::WriteAllBytes($path, $bytes)
  $stamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
  Add-Content -Path $logPath -Value ('{0} saved {1} ({2} bytes)' -f $stamp, $path, $bytes.Length)
  Write-Output ('saved: {0}' -f $path)
  return $true
}

Write-Output ('vision-bridge clipboard watchdog watching -> {0}' -f $capsDir)

# Prime the dedupe hash with whatever is already on the clipboard at startup,
# so pre-existing content is not re-saved the first loop iteration.
try {
  if ([System.Windows.Forms.Clipboard]::ContainsImage()) {
    $img = [System.Windows.Forms.Clipboard]::GetImage()
    try {
      $ms = New-Object System.IO.MemoryStream
      $img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $sha  = [System.Security.Cryptography.SHA256]::Create()
      $lastHash = ([BitConverter]::ToString($sha.ComputeHash($ms.ToArray())) -replace '-', '').ToLower()
      $sha.Dispose()
      $ms.Dispose()
    } finally { $img.Dispose() }
  }
} catch {
  # clipboard locked — start un-primed, next change still saves correctly
}

while ($true) {
  try {
    if ([System.Windows.Forms.Clipboard]::ContainsImage()) {
      [void](Save-ClipboardShot)
    }
  } catch {
    # Clipboard can be transiently locked by another app — log and retry, never crash.
    Add-Content -Path $logPath -Value ('{0} warn: {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $_.Exception.Message)
  }
  Start-Sleep -Milliseconds $IntervalMs
}
