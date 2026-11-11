# Build the Windows NSIS installer.
# Usage: powershell -ExecutionPolicy Bypass -File scripts/build-win.ps1 [-Release]
# Thin wrapper around scripts/build.ts; Authenticode signing comes from environment
# variables (docs/release.md). Publishing is `bun run release:publish`.
param([switch]$Release)
$ErrorActionPreference = "Stop"
$RootDir = Resolve-Path (Join-Path $PSScriptRoot "..\..\..")
Set-Location $RootDir
$buildArgs = @("run", "scripts/build.ts", "--platform=win32", "--arch=x64")
if ($Release) { $buildArgs += "--release" }
& bun @buildArgs
exit $LASTEXITCODE
