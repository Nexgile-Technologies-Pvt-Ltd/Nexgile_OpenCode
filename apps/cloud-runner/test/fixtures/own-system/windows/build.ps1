# Builds the shop and tests it, as a person does in PowerShell.
$ErrorActionPreference = 'Stop'
$msbuild = $null
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (Test-Path $vswhere) { $msbuild = & $vswhere -latest -products * -requires Microsoft.Component.MSBuild -find 'MSBuild\**\Bin\MSBuild.exe' | Select-Object -First 1 }
# every Windows has the one of the framework itself
if (-not $msbuild) { $msbuild = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\MSBuild.exe" }
& $msbuild Shop.csproj /nologo /v:minimal /p:Configuration=Release
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& .\bin\Release\Shop.exe test
exit $LASTEXITCODE
