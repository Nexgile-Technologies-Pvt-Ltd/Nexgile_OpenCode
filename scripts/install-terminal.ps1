# Installs nexgile, the program for the terminal, on Windows (docs/terminal/README.md).
#
#   irm https://code.nexgile.com/install-terminal.ps1 | iex                                       # the newest version
#   $env:NEXGILE_VERSION = "0.16.0"; irm https://code.nexgile.com/install-terminal.ps1 | iex      # this version
#
# NEXGILE_INSTALL_DIR    where the versions lie (%LOCALAPPDATA%\Programs\nexgile)
# NEXGILE_NO_PATH        1 leaves the PATH of your user as it is
# NEXGILE_RELEASES_URL   takes them from somewhere else than https://code.nexgile.com/releases
# NEXGILE_SHA256         the checksum of the file, from whoever calls this, in place of the published list
#
# It needs no rights of an administrator, and checks what it fetched before it unpacks it. The program itself does the last step
# (apps/terminal/src/update/place.ts), as with `nexgile update`. The folder of the program goes into the PATH of your user.

& {
$ErrorActionPreference = 'Stop'
# The bar of Invoke-WebRequest makes a large download many times slower in Windows PowerShell
$ProgressPreference = 'SilentlyContinue'

if ($env:OS -ne 'Windows_NT') { throw 'This script is for Windows. On macOS and Linux: curl -fsSL https://code.nexgile.com/install-terminal.sh | sh' }

$releases = if ($env:NEXGILE_RELEASES_URL) { $env:NEXGILE_RELEASES_URL.TrimEnd('/') } else { 'https://code.nexgile.com/releases' }
$wanted = if ($env:NEXGILE_VERSION) { $env:NEXGILE_VERSION.TrimStart('v') } else { 'latest' }
$root = if ($env:NEXGILE_INSTALL_DIR) { $env:NEXGILE_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\nexgile' }

# The processor of the computer and not of this PowerShell, which can run translated on Arm
$processor = $null
try { $processor = [string][System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture } catch {}
if (-not $processor) { $processor = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE } }
$arch = switch -Regex ($processor) {
    '^Arm64$' { 'arm64'; break }
    '^(X64|AMD64)$' { 'x64'; break }
    default { throw "nexgile runs on 64-bit Windows, x64 and Arm64. This one is $processor." }
}
$file = "nexgile-win32-$arch.zip"

$versions = Join-Path $root 'versions'
New-Item -ItemType Directory -Force -Path $versions | Out-Null
$fresh = Join-Path $versions ".new-$PID"
if (Test-Path -LiteralPath $fresh) { Remove-Item -LiteralPath $fresh -Recurse -Force }
New-Item -ItemType Directory -Path $fresh | Out-Null
try {
    # The folder `latest` can change while it is read, the one of a version never does
    try { $manifest = Invoke-RestMethod -Uri "$releases/$wanted/manifest.json" -UseBasicParsing } catch {
        if ($wanted -eq 'latest') { throw "$releases gave no newest version. Is there a connection, and is one published yet?" }
        throw "There is no version $wanted at $releases."
    }
    $version = [string]$manifest.version
    if ($version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { throw "$releases gave a list that this script cannot read." }
    $expected = $env:NEXGILE_SHA256
    if (-not $expected) {
        $sums = Join-Path $fresh 'SHA256SUMS'
        Invoke-WebRequest -Uri "$releases/$version/SHA256SUMS" -OutFile $sums -UseBasicParsing
        $line = Get-Content -LiteralPath $sums | Where-Object { $_ -match "^[0-9a-f]{64} [ *]$([regex]::Escape($file))$" } | Select-Object -First 1
        if (-not $line) { throw "Version $version has no program for the terminal on Windows $arch." }
        $expected = $line.Substring(0, 64)
    }

    Write-Host "Fetching nexgile $version for Windows $arch"
    $archive = Join-Path $fresh $file
    try { Invoke-WebRequest -Uri "$releases/$version/$file" -OutFile $archive -UseBasicParsing } catch { throw "The program could not be fetched. Nothing was installed; try it again. $_" }
    $actual = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $expected) { throw "The file that came does not have the checksum that it should have. Nothing was installed. Expected $expected, got $actual" }

    Write-Host 'Unpacking'
    # Windows has had this tar since 2018; Expand-Archive takes minutes for so many files
    $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
    if (Test-Path -LiteralPath $tar) {
        & $tar -xf $archive -C $fresh
        if ($LASTEXITCODE -ne 0) { throw 'The program could not be unpacked. Is there room on the disk? It needs 1.5 GB.' }
    } else { Expand-Archive -LiteralPath $archive -DestinationPath $fresh }
    $started = & (Join-Path $fresh 'nexgile\bin\nexgile.exe') --version
    if ($LASTEXITCODE -ne 0) { throw "The program does not start on this computer. $started" }
    if ("$started".Trim() -ne $version) { throw "The program says that it is version $started, and not $version. Nothing was installed." }

    $folder = Join-Path $versions $version
    if (Test-Path -LiteralPath $folder) {
        try { Move-Item -LiteralPath $folder -Destination (Join-Path $fresh 'before') } catch { throw "Version $version runs now, so it cannot be replaced. End nexgile, wait a minute, and try it again." }
    }
    Move-Item -LiteralPath (Join-Path $fresh 'nexgile') -Destination $folder
    & (Join-Path $folder 'bin\nexgile.exe') __install
    if ($LASTEXITCODE -ne 0) { throw 'The program is there, and could not be made the one that is used.' }

    # As it is written there: a path with %NAME% in it stays one
    $bin = Join-Path $root 'current\bin'
    if ($env:NEXGILE_NO_PATH -eq '1') { Write-Host "Start it in the folder of your project: $(Join-Path $bin 'nexgile.exe')"; return }
    $key = 'HKCU:\Environment'
    $path = [string](Get-Item -LiteralPath $key).GetValue('Path', '', 'DoNotExpandEnvironmentNames')
    if (($path -split ';') -notcontains $bin) {
        Set-ItemProperty -LiteralPath $key -Name 'Path' -Type ExpandString -Value (@($path.TrimEnd(';'), $bin).Where({ $_ }) -join ';')
        # Tells the desktop that the environment is another one, so that the next terminal has it
        [Environment]::SetEnvironmentVariable('NEXGILE_INSTALL_NOTE', '1', 'User')
        [Environment]::SetEnvironmentVariable('NEXGILE_INSTALL_NOTE', $null, 'User')
    }
    if (($env:Path -split ';') -notcontains $bin) { $env:Path = "$env:Path;$bin" }
    Write-Host 'Start it in the folder of your project: nexgile'
} finally {
    if (Test-Path -LiteralPath $fresh) { Remove-Item -LiteralPath $fresh -Recurse -Force -ErrorAction SilentlyContinue }
}
}
