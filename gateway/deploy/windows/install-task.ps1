# Install Sentient Gateway as a Scheduled Task that starts at logon.
# Run from the gateway folder in PowerShell:
#   powershell -ExecutionPolicy Bypass -File deploy\windows\install-task.ps1
# Uninstall:
#   Unregister-ScheduledTask -TaskName SentientGateway -Confirm:$false
$ErrorActionPreference = 'Stop'

$GatewayDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Node = (Get-Command node -ErrorAction Stop).Source
$ScriptPath = Join-Path $GatewayDir 'scripts\local-server.mjs'

$action = New-ScheduledTaskAction -Execute $Node -Argument "`"$ScriptPath`"" -WorkingDirectory $GatewayDir
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero)
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

Register-ScheduledTask `
  -TaskName 'SentientGateway' `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Principal $principal `
  -Description 'Sentient Gateway local inference server' `
  -Force | Out-Null

Write-Host "Installed Scheduled Task 'SentientGateway' for $env:USERNAME."
Write-Host "Start now: Start-ScheduledTask -TaskName SentientGateway"
Write-Host "Status:    Get-ScheduledTask -TaskName SentientGateway | Get-ScheduledTaskInfo"
