<#
.SYNOPSIS
  Creates the scheduled tasks for the jobs. Previews unless you add -Apply.

.DESCRIPTION
  Without -Apply it only prints what it would create. With -Apply it creates
  each task that does not exist yet, and leaves a task that already exists
  alone (it says so) unless you also pass -Replace. Nothing is ever deleted.

  Times are this PC's local time. The schedule is meant for US Eastern: set the
  PC's time zone to Eastern, or convert the times with -SyncTime, -BackupTime, -TokensTime, -OffsiteTime and -AlertsTime.

  Stage 1 (the default): the jobs run natively and the task names match
  docs/DATABASE.md and docs/ALERTS.md. Stage 2 (-Mode container): backup-tokens
  stays native; the others run in the container. Do not register container
  tasks until the cutover checklist in docs/DEPLOYMENT.md says to.

.EXAMPLE
  powershell -NoProfile -File deploy\windows\register-tasks.ps1            # preview
  powershell -NoProfile -File deploy\windows\register-tasks.ps1 -Apply
#>
[CmdletBinding()]
param(
  [ValidateSet('native', 'container')]
  [string]$Mode = 'native',
  [string]$RepoRoot = '',
  [string]$SyncTime = '06:00',
  [string]$BackupTime = '03:00',
  [string]$TokensTime = '03:05',
  [string]$OffsiteTime = '04:00',
  [string]$AlertsTime = '19:00',
  [switch]$Apply,
  [switch]$Replace
)

$ErrorActionPreference = 'Stop'

# Windows PowerShell 5.1 leaves $PSScriptRoot empty in a parameter default, so
# the default is worked out here.
if (-not $RepoRoot) {
  $RepoRoot = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path))
}
$runner = Join-Path $RepoRoot 'deploy\windows\run-job.ps1'
$logDir = Join-Path $env:USERPROFILE 'finance-backups'

# name, job, mode, schedule (Daily, or a day of the week), time
$tasks = @(
  @{ Name = 'finance-sync-all'; Job = 'sync-all'; Mode = $Mode; Day = 'Daily'; Time = $SyncTime },
  @{ Name = 'finance-backup-db'; Job = 'backup-db'; Mode = $Mode; Day = 'Sunday'; Time = $BackupTime },
  @{ Name = 'finance-backup-tokens'; Job = 'backup-tokens'; Mode = 'native'; Day = 'Sunday'; Time = $TokensTime },
  # Daily, so a missed or failed run is retried the next day. It only uploads
  # what is not offsite yet, so a run with nothing new does nothing. Native
  # only: rclone and its login are on this PC (docs/OFFSITE.md).
  @{ Name = 'finance-backup-offsite'; Job = 'backup-offsite'; Mode = 'native'; Day = 'Daily'; Time = $OffsiteTime },
  @{ Name = 'finance-alerts-check'; Job = 'alerts-check-stale'; Mode = $Mode; Day = 'Daily'; Time = $AlertsTime }
)

# Stage 2: the container's database backups live in its own volume, so the
# container needs its own offsite task. The native one above stays: it copies
# the token backups, which exist only on this PC.
if ($Mode -eq 'container') {
  $tasks += @{ Name = 'finance-backup-offsite-container'; Job = 'backup-offsite'; Mode = 'container'; Day = 'Daily'; Time = $OffsiteTime }
}

if (-not $Apply) { Write-Output 'Preview only: nothing is created. Add -Apply to create the tasks.' }
foreach ($t in $tasks) {
  $log = Join-Path $logDir ("{0}.log" -f $t.Job)
  # -Command, not -File: only a shell command line handles the *>> log
  # redirection (Task Scheduler runs no shell). Single quotes hold the paths.
  $argument = "-NoProfile -ExecutionPolicy Bypass -Command `"& '$runner' -Job $($t.Job) -Mode $($t.Mode) -RepoRoot '$RepoRoot' *>> '$log'; exit `$LASTEXITCODE`""
  $when = if ($t.Day -eq 'Daily') { "daily at $($t.Time)" } else { "every $($t.Day) at $($t.Time)" }
  $existing = $null
  try { $existing = Get-ScheduledTask -TaskName $t.Name -ErrorAction SilentlyContinue } catch { $existing = $null }
  if ($existing -and -not $Replace) {
    Write-Output ("{0}: already exists, left alone ({1}); pass -Replace to change it" -f $t.Name, $when)
    continue
  }
  $verb = if ($existing) { 'would replace' } else { 'would create' }
  if (-not $Apply) {
    Write-Output ("{0}: {1}, {2}, {3} mode: powershell {4}" -f $t.Name, $verb, $when, $t.Mode, $argument)
    continue
  }
  New-Item -ItemType Directory -Force $logDir | Out-Null
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $argument
  if ($t.Day -eq 'Daily') {
    $trigger = New-ScheduledTaskTrigger -Daily -At $t.Time
  } else {
    $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $t.Day -At $t.Time
  }
  # Catch up if the PC was off at the scheduled time; only while signed in.
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2)
  Register-ScheduledTask -TaskName $t.Name -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Write-Output ("{0}: registered, {1}" -f $t.Name, $when)
}
