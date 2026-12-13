# TEMPORARY diagnosis of #595 (branch only, never on main): installs the per-user installer silently N times,
# records the exit code and time of each, and after a failure the Application event log, TEMP and the install folder.
param([string]$Installer, [int]$Count = 8)
$ErrorActionPreference = 'Continue'
$programs = Join-Path $env:LOCALAPPDATA 'Programs'
$app = Join-Path $programs 'Nexgile Code\Nexgile Code.exe'
$uninstaller = Join-Path $programs 'Nexgile Code\Uninstall Nexgile Code.exe'
Write-Output "diag: $Installer, $Count installs; OS $([Environment]::OSVersion.VersionString), arch $env:PROCESSOR_ARCHITECTURE"
Write-Output ("diag: installer size {0:N0} bytes, Defender realtime: {1}" -f (Get-Item $Installer).Length, (Get-MpComputerStatus -ErrorAction SilentlyContinue).RealTimeProtectionEnabled)
$failed = 0
for ($n = 1; $n -le $Count; $n++) {
  $start = Get-Date
  $p = Start-Process -FilePath $Installer -ArgumentList '/S', '/currentuser' -PassThru -Wait
  $secs = ((Get-Date) - $start).TotalSeconds
  $code = $p.ExitCode
  $waited = 0
  while (-not (Test-Path -LiteralPath $app) -and $waited -lt 60) { Start-Sleep -Seconds 2; $waited += 2 }
  $there = Test-Path -LiteralPath $app
  Write-Output ("diag: install {0}: exit {1} (0x{2:X8}) after {3:N1} s; app there: {4} (waited {5} s more)" -f $n, $code, $code, $secs, $there, $waited)
  if (-not $there -or $code -ne 0) {
    $failed++
    Write-Output "diag: --- Application log since the install started"
    Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = $start.AddSeconds(-2) } -ErrorAction SilentlyContinue |
      Where-Object { $_.ProviderName -match 'Application Error|Windows Error Reporting|Application Hang|SideBySide|Defender' } |
      ForEach-Object { Write-Output ("[{0:o}] {1} {2}`n{3}" -f $_.TimeCreated, $_.ProviderName, $_.Id, $_.Message) }
    Write-Output "diag: --- Defender detections since then"
    Get-MpThreatDetection -ErrorAction SilentlyContinue | Where-Object { $_.InitialDetectionTime -ge $start.AddSeconds(-2) } | Format-List | Out-String | Write-Output
    Write-Output "diag: --- TEMP ns*.tmp folders"
    Get-ChildItem -LiteralPath $env:TEMP -Directory -Filter 'ns*.tmp' -ErrorAction SilentlyContinue | ForEach-Object { Write-Output "$($_.FullName) $($_.LastWriteTime.ToString('o'))"; Get-ChildItem -LiteralPath $_.FullName -Recurse -ErrorAction SilentlyContinue | Select-Object -First 30 | ForEach-Object { Write-Output "   $($_.FullName) $($_.Length)" } }
    Write-Output "diag: --- $programs"
    Get-ChildItem -LiteralPath $programs -Recurse -Depth 1 -ErrorAction SilentlyContinue | Select-Object -First 40 | ForEach-Object { Write-Output "   $($_.FullName)" }
    Write-Output "diag: --- installer processes still running"
    Get-Process | Where-Object { $_.Name -like 'Nexgile*' -or $_.Name -like 'Un_*' -or $_.Name -like 'Au_*' } | ForEach-Object { Write-Output "   $($_.Id) $($_.Name) $($_.Path)" }
  }
  if (Test-Path -LiteralPath $uninstaller) {
    $u = Start-Process -FilePath $uninstaller -ArgumentList '/S', '/currentuser' -PassThru -Wait
    $w = 0
    while ((Test-Path -LiteralPath $app) -and $w -lt 120) { Start-Sleep -Seconds 2; $w += 2 }
    Write-Output ("diag: uninstall {0}: exit {1}; app gone: {2} (after {3} s more)" -f $n, $u.ExitCode, -not (Test-Path -LiteralPath $app), $w)
  }
}
Write-Output "diag: $failed of $Count installs failed"
