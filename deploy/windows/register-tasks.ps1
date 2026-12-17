<#
.SYNOPSIS
  Creates the scheduled tasks for the jobs. Previews unless you add -Apply.

.DESCRIPTION
  Without -Apply it only prints what it would create. With -Apply it creates
  each task that does not exist yet, and leaves a task that already exists
  alone (it says so) unless you also pass -Replace. Nothing is ever deleted.

  Older tasks count as existing. This PC may already have pfd-daily-sync,
  pfd-weekly-db-backup and pfd-weekly-tokens-backup, which run the same jobs as
  finance-sync-all, finance-backup-db and finance-backup-tokens. Creating the
  new names too would run each job twice, so those are skipped (the preview
  says which old task covers them). With -Replace, an old-named task is
  re-registered under its old name, so there is never a duplicate.

  -Only <task name>[,<task name>] limits the run to those tasks (new or old
  names). An unknown name stops with the list of valid ones.

  Each task runs: cmd.exe /c powershell.exe -NoProfile -ExecutionPolicy Bypass
  -File run-job.ps1 ... >> log 2>&1. cmd does the redirection, so the log is
  plain text (not UTF-16) and PowerShell never turns a native program's stderr
  into an error. If a log file was written as UTF-16 by an older task, delete
  it once (docs/DEPLOYMENT.md).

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
  [string[]]$Only = @(),
  [switch]$Apply,
  [switch]$Replace,
  # Tests only: the names of tasks that already exist, instead of asking Windows.
  [Parameter(DontShow)]
  [string[]]$ExistingTasks
)

$ErrorActionPreference = 'Stop'

# With -File, a comma list ("a,b") arrives as one string: split it.
$Only = @($Only | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$useGivenTasks = $PSBoundParameters.ContainsKey('ExistingTasks')
$ExistingTasks = @($ExistingTasks | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })

# Windows PowerShell 5.1 leaves $PSScriptRoot empty in a parameter default, so
# the default is worked out here.
if (-not $RepoRoot) {
  $RepoRoot = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path))
}
$RepoRoot = $RepoRoot.TrimEnd('\', '/')
$runner = Join-Path $RepoRoot 'deploy\windows\run-job.ps1'
$logDir = Join-Path $env:USERPROFILE 'finance-backups'

# The old names of the same jobs (this PC's existing tasks).
$legacyNames = @{
  'finance-sync-all'      = 'pfd-daily-sync'
  'finance-backup-db'     = 'pfd-weekly-db-backup'
  'finance-backup-tokens' = 'pfd-weekly-tokens-backup'
}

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

# -Only: names may be new or old; an unknown one stops here.
$selected = @()
if ($Only.Count -gt 0) {
  $valid = @($tasks | ForEach-Object { $_.Name }) + @($legacyNames.Values)
  foreach ($name in $Only) {
    if ($valid -notcontains $name) {
      throw ("Unknown task '{0}' for -Mode {1}. Valid names: {2}" -f $name, $Mode, ($valid -join ', '))
    }
    $match = $tasks | Where-Object { $_.Name -eq $name -or $legacyNames[$_.Name] -eq $name }
    $selected += $match.Name
  }
}

# cmd.exe expands %...% even inside quotes and a quote ends the path early.
foreach ($path in @($runner, $RepoRoot, $logDir)) {
  if ($path -match '["%]') { throw 'A path contains a quote or a percent sign, which cmd.exe cannot pass safely. Use another folder.' }
}

function Test-TaskExists([string]$Name) {
  if ($script:useGivenTasks) {
    return ($script:ExistingTasks -contains $Name)
  }
  try { return [bool](Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue) } catch { return $false }
}

if (-not $Apply) { Write-Output 'Preview only: nothing is created. Add -Apply to create the tasks.' }
foreach ($t in $tasks) {
  if ($selected.Count -gt 0 -and $selected -notcontains $t.Name) { continue }
  $log = Join-Path $logDir ("{0}.log" -f $t.Job)
  # cmd does the redirection (Task Scheduler runs no shell): the log stays plain
  # text and stderr from node or docker cannot become a PowerShell error.
  $argument = "/c powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$runner`" -Job $($t.Job) -Mode $($t.Mode) -RepoRoot `"$RepoRoot`" >> `"$log`" 2>&1"
  $when = if ($t.Day -eq 'Daily') { "daily at $($t.Time)" } else { "every $($t.Day) at $($t.Time)" }

  # Which name is the task registered under now, if any? The new name first.
  $existingName = $null
  if (Test-TaskExists $t.Name) { $existingName = $t.Name }
  elseif ($legacyNames.ContainsKey($t.Name) -and (Test-TaskExists $legacyNames[$t.Name])) { $existingName = $legacyNames[$t.Name] }

  if ($existingName -and -not $Replace) {
    if ($existingName -eq $t.Name) {
      Write-Output ("{0}: already exists, left alone ({1}); pass -Replace to change it" -f $t.Name, $when)
    } else {
      Write-Output ("{0}: already covered by {1} (same job), left alone; pass -Replace to re-register it under the name {1}" -f $t.Name, $existingName)
    }
    continue
  }
  $taskName = if ($existingName) { $existingName } else { $t.Name }
  $verb = if ($existingName) { 'would replace' } else { 'would create' }
  if (-not $Apply) {
    Write-Output ("{0}: {1}, {2}, {3} mode: cmd.exe {4}" -f $taskName, $verb, $when, $t.Mode, $argument)
    continue
  }
  New-Item -ItemType Directory -Force $logDir | Out-Null
  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $argument
  if ($t.Day -eq 'Daily') {
    $trigger = New-ScheduledTaskTrigger -Daily -At $t.Time
  } else {
    $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $t.Day -At $t.Time
  }
  # Catch up if the PC was off at the scheduled time; only while signed in.
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2)
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Write-Output ("{0}: registered, {1}" -f $taskName, $when)
}
