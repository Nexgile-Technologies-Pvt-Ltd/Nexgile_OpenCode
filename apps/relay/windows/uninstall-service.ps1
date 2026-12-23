#Requires -Version 5.1
#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Takes the Nexgile relay off this server.

.DESCRIPTION
  SRC-10 (#913). It stops the service and removes it and the program. The relay's file, its key and its log stay in
  C:\ProgramData\Nexgile Relay unless -Everything is given. Remove the connection in Nexgile too: from then on the key is
  of no use.
#>
[CmdletBinding()]
param([switch] $Everything)

Set-StrictMode -Version 3
$ErrorActionPreference = 'Stop'

$name = 'NexgileRelay'
$service = Get-Service -Name $name -ErrorAction SilentlyContinue
if ($null -ne $service) {
  if ($service.Status -ne 'Stopped') {
    Stop-Service -Name $name
    $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(60))
  }
  & sc.exe delete $name | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "The service could not be removed ($LASTEXITCODE)." }
}
$folders = @(Join-Path $env:ProgramFiles 'Nexgile Relay')
if ($Everything) { $folders += Join-Path $env:ProgramData 'Nexgile Relay' }
foreach ($folder in $folders) { if (Test-Path -LiteralPath $folder) { Remove-Item -LiteralPath $folder -Recurse -Force } }
Write-Host 'The relay is removed.'
