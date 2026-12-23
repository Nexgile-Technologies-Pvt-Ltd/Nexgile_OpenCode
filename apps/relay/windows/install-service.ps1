#Requires -Version 5.1
#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Installs the Nexgile relay as a Windows service, or puts a newer version in its place.

.DESCRIPTION
  SRC-10 (#913). Run it in Windows PowerShell as an administrator, from the folder that the archive was unpacked to. It

  - copies the program to C:\Program Files\Nexgile Relay,
  - makes C:\ProgramData\Nexgile Relay for its file (relay.json), its key and its log, open to administrators and to the
    service only,
  - makes the service "NexgileRelay", which starts with Windows. It opens no port and changes no firewall rule.

  The service is not started the first time: write relay.json and pair the relay before. When the script is run again, the
  program is replaced, and everything in C:\ProgramData\Nexgile Relay stays.

.PARAMETER Account
  Who the service runs as. Without it, it is an account that Windows makes for this service only, which is enough for Confluence
  and SharePoint. For a file share, give an account that may read the share: a group managed service account
  (CONTOSO\relay$), or a user (CONTOSO\svc-relay), whose password is then asked for.

.EXAMPLE
  .\install-service.ps1 -Account 'CONTOSO\relay$'
#>
[CmdletBinding()]
param([string] $Account = 'NT SERVICE\NexgileRelay')

Set-StrictMode -Version 3
$ErrorActionPreference = 'Stop'

if ($PSVersionTable.PSEdition -ne 'Desktop') { throw 'Run this in Windows PowerShell (powershell.exe): the newer one cannot make the service.' }

$name = 'NexgileRelay'
$programFolder = Join-Path $env:ProgramFiles 'Nexgile Relay'
$dataFolder = Join-Path $env:ProgramData 'Nexgile Relay'
$program = Join-Path $programFolder 'nexgile-relay.exe'
$hostProgram = Join-Path $programFolder 'NexgileRelayService.exe'
$file = Join-Path $dataFolder 'relay.json'

function Invoke-Checked([string] $Command, [string[]] $Arguments) {
  & $Command @Arguments | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "$Command ended with $LASTEXITCODE." }
}

$service = Get-Service -Name $name -ErrorAction SilentlyContinue
$ran = $null -ne $service -and $service.Status -eq 'Running'
if ($null -ne $service -and $service.Status -ne 'Stopped') {
  Stop-Service -Name $name
  $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(60))
}

New-Item -ItemType Directory -Force -Path $programFolder, $dataFolder | Out-Null
if ($PSScriptRoot -ne $programFolder) { Get-ChildItem -LiteralPath $PSScriptRoot -File | Copy-Item -Destination $programFolder -Force }

# The service itself, made of Service.cs by the compiler of Windows
Remove-Item -LiteralPath $hostProgram -Force -ErrorAction SilentlyContinue
Add-Type -TypeDefinition (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'Service.cs') -Raw) -ReferencedAssemblies 'System.ServiceProcess' -OutputAssembly $hostProgram -OutputType WindowsApplication

if ($null -eq $service) {
  New-Service -Name $name -DisplayName 'Nexgile Relay' -Description 'Reads documents in this network for Nexgile. It only calls out, over HTTPS.' -StartupType Automatic -BinaryPathName ('"{0}" "{1}" "{2}"' -f $hostProgram, $program, $dataFolder) | Out-Null
  Invoke-Checked 'sc.exe' @('failure', $name, 'reset=', '86400', 'actions=', 'restart/10000/restart/60000/restart/60000')
}

# Without a password: the account of the service itself, and one whose password Windows keeps (its name ends in $)
if ($Account -like 'NT SERVICE\*' -or $Account.EndsWith('$')) {
  Invoke-Checked 'sc.exe' @('config', $name, 'obj=', $Account)
} else {
  $credential = Get-Credential -UserName $Account -Message 'The password of the account that the relay runs as'
  $made = Get-CimInstance -ClassName Win32_Service -Filter "Name='$name'" | Invoke-CimMethod -MethodName Change -Arguments @{ StartName = $credential.UserName; StartPassword = $credential.GetNetworkCredential().Password }
  if ($made.ReturnValue -ne 0) { throw "The account was not accepted ($($made.ReturnValue))." }
}

if (-not (Test-Path -LiteralPath $file)) {
  $first = "{`r`n  `"server`": `"`",`r`n  `"hosts`": [],`r`n  `"sources`": []`r`n}`r`n"
  [IO.File]::WriteAllText($file, $first, (New-Object Text.UTF8Encoding $false))
}

# Passwords stand in relay.json, and the key beside it: nobody else opens this folder. The names are SIDs, which every language of Windows has:
# the system, and the administrators
Invoke-Checked 'icacls.exe' @($dataFolder, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', "${Account}:(OI)(CI)M")

if ($ran) {
  Start-Service -Name $name
  Write-Host "The relay was replaced and runs again: version $(& $program version)."
} else {
  Write-Host "The relay is installed: version $(& $program version)."
  Write-Host "1. Write the address of Nexgile and what the relay reads into $file"
  Write-Host "2. & '$program' check"
  Write-Host "3. & '$program' pair <the code that Nexgile shows>"
  Write-Host "4. Start-Service $name"
}
