# Postavlja nadzor servera (pokrenuti jednom, kao administrator, iz mape aplikacije):
#   powershell -ExecutionPolicy Bypass -File .\nadzor-postavi.ps1
# Zadatak "EvidencijaNadzor" svakih 5 minuta pokreće "node nadzor.js" (provjera aplikacije, ponovno pokretanje, e-mail administratorima).
param([string]$Task = "EvidencijaNadzor", [int]$Minuta = 5)
$ErrorActionPreference = "Stop"
$dir = $PSScriptRoot
$node = (Get-Command node).Source
$act = New-ScheduledTaskAction -Execute $node -Argument "nadzor.js" -WorkingDirectory $dir
$trg = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $Minuta)
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 3) -MultipleInstances IgnoreNew
$pri = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName $Task -Action $act -Trigger $trg -Settings $set -Principal $pri -Force | Out-Null
Write-Host "Zadatak $Task postavljen (svakih $Minuta min). Probni e-mail:"
Push-Location $dir; & $node nadzor.js --test; Pop-Location
