<#
  Tests for register-tasks.ps1 in preview mode (it never registers anything
  here; -ExistingTasks stands in for the Windows task list, so no Windows task
  cmdlet is called). Works in Windows PowerShell 5.1 and PowerShell 7.
    powershell -NoProfile -File deploy\windows\register-tasks.test.ps1
#>
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$script = Join-Path $here 'register-tasks.ps1'
$work = Join-Path ([System.IO.Path]::GetTempPath()) ("register-test-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
$repo = Join-Path $work 'repo'
$shell = if (Get-Command pwsh -ErrorAction SilentlyContinue) { 'pwsh' } else { 'powershell' }
$env:USERPROFILE = $work   # where the log folder would be (it is only named, never created in preview)

$failures = 0
$checks = 0
function Check([string]$name, [bool]$ok, [string]$detail = '') {
  $script:checks++
  if (-not $ok) { $script:failures++; Write-Output "FAIL: $name $detail" }
}

function Preview([string[]]$Extra = @(), [string]$Existing = $null) {
  $all = @('-NoProfile', '-File', $script) + $Extra
  if ($Extra -notcontains '-RepoRoot') { $all += @('-RepoRoot', $repo) }
  if ($null -ne $Existing) { $all += @('-ExistingTasks', $Existing) }
  $ErrorActionPreference = 'Continue'
  $out = & $shell @all 2>&1 | Out-String
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  @{ Code = $code; Out = $out; Lines = @($out -split "\r?\n" | Where-Object { $_ }) }
}
function LineFor($r, [string]$name) { (@($r.Lines | Where-Object { $_ -like "${name}:*" }) -join "`n") }

# 1. Nothing exists: every task would be created, in the cmd.exe form.
$r = Preview -Existing 'none'
Check 'preview exits 0 and says nothing is created' (($r.Code -eq 0) -and ($r.Out -match 'Preview only: nothing is created')) $r.Out
foreach ($n in 'finance-sync-all', 'finance-backup-db', 'finance-backup-tokens', 'finance-backup-offsite', 'finance-alerts-check') {
  Check "$n would be created" ((LineFor $r $n) -match 'would create') $r.Out
}
$line = LineFor $r 'finance-sync-all'
Check 'runs cmd.exe /c powershell.exe -File' ($line -match 'cmd\.exe /c powershell\.exe -NoProfile -ExecutionPolicy Bypass -File "') $line
Check 'no -Command and no *>> in the action' (($line -notmatch ' -Command ') -and ($line -notmatch '\*>>')) $line
Check 'cmd does the redirection, appending, stderr too' ($line -match '>> ".*sync-all\.log" 2>&1$') $line
Check 'the runner, repo and log paths are quoted' (($line -match '-File "[^"]*run-job\.ps1"') -and ($line -match '-RepoRoot "[^"]*repo"')) $line
Check 'the job and mode are in the line' ($line -match '-Job sync-all -Mode native') $line
Check 'a trailing backslash on the repo path is dropped (it would eat the quote)' ((Preview @('-RepoRoot', "$repo\") -Existing 'none').Out -match '-RepoRoot "[^"]*repo" >>') ''

# 2. Old names count as the same tasks.
$r = Preview -Existing 'pfd-daily-sync,pfd-weekly-db-backup,pfd-weekly-tokens-backup'
$l = LineFor $r 'finance-sync-all'
Check 'sync is covered by pfd-daily-sync' (($l -match 'already covered by pfd-daily-sync \(same job\), left alone') -and ($l -notmatch 'would create')) $l
Check 'db backup is covered by the old name' ((LineFor $r 'finance-backup-db') -match 'already covered by pfd-weekly-db-backup') $r.Out
Check 'tokens backup is covered by the old name' ((LineFor $r 'finance-backup-tokens') -match 'already covered by pfd-weekly-tokens-backup') $r.Out
Check 'tasks without an old name are still created' (((LineFor $r 'finance-backup-offsite') -match 'would create') -and ((LineFor $r 'finance-alerts-check') -match 'would create')) $r.Out
Check 'no duplicate of an old task is planned' (@($r.Lines | Where-Object { $_ -match 'would (create|replace)' -and $_ -match 'Job (sync-all|backup-db|backup-tokens) ' }).Count -eq 0) $r.Out

# 3. An existing new-named task is left alone.
$r = Preview -Existing 'finance-alerts-check'
Check 'existing new-named task is left alone' (((LineFor $r 'finance-alerts-check') -match 'already exists, left alone') -and ((LineFor $r 'finance-alerts-check') -notmatch 'cmd\.exe')) $r.Out

# 4. -Replace re-registers an old-named task under its old name.
$r = Preview @('-Replace') -Existing 'pfd-daily-sync'
Check 'replace keeps the old name' (((LineFor $r 'pfd-daily-sync') -match 'would replace') -and ((LineFor $r 'finance-sync-all') -eq '')) $r.Out
Check 'replace uses the new command form' ((LineFor $r 'pfd-daily-sync') -match 'cmd\.exe /c powershell\.exe') $r.Out
Check 'replace leaves tasks that do not exist as creates' ((LineFor $r 'finance-backup-db') -match 'would create') $r.Out
$r = Preview @('-Replace') -Existing 'finance-sync-all'
Check 'replace of a new-named task keeps its name' ((LineFor $r 'finance-sync-all') -match 'would replace') $r.Out

# 5. -Only.
$r = Preview @('-Only', 'finance-backup-offsite') -Existing 'none'
Check '-Only limits the preview to one task' (($r.Lines | Where-Object { $_ -match '^(finance|pfd)-' }).Count -eq 1 -and ((LineFor $r 'finance-backup-offsite') -match 'would create')) $r.Out
$r = Preview @('-Only', 'pfd-weekly-db-backup') -Existing 'none'
Check '-Only accepts an old name for the same job' ((LineFor $r 'finance-backup-db') -match 'would create') $r.Out
$r = Preview @('-Only', 'finance-sync-all,finance-alerts-check') -Existing 'none'
Check '-Only accepts a comma list' (($r.Lines | Where-Object { $_ -match '^(finance|pfd)-' }).Count -eq 2) $r.Out
$r = Preview @('-Only', 'finance-sync-all') -Existing 'pfd-daily-sync'
Check '-Only does not override an existing task' (((LineFor $r 'finance-sync-all') -match 'already covered') -and (($r.Lines | Where-Object { $_ -match '^(finance|pfd)-' }).Count -eq 1)) $r.Out
$r = Preview @('-Only', 'finance-everything') -Existing 'none'
Check '-Only with an unknown name fails and lists the valid ones' (($r.Code -ne 0) -and ($r.Out -match 'Unknown task') -and ($r.Out -match 'finance-sync-all') -and ($r.Out -match 'pfd-daily-sync') -and ($r.Out -notmatch 'would create')) $r.Out
$r = Preview @('-Only', 'finance-backup-offsite-container') -Existing 'none'
Check 'the container task is unknown in native mode' ($r.Code -ne 0) $r.Out

# 6. Container mode adds the container offsite task; tokens stay native.
$r = Preview @('-Mode', 'container') -Existing 'none'
Check 'container mode adds the container offsite task' ((LineFor $r 'finance-backup-offsite-container') -match 'container mode') $r.Out
Check 'backup-tokens stays native in container mode' ((LineFor $r 'finance-backup-tokens') -match 'native mode') $r.Out
$r = Preview @('-Mode', 'container', '-Only', 'finance-backup-offsite-container') -Existing 'none'
Check 'the container task can be chosen with -Only' (($r.Code -eq 0) -and ((LineFor $r 'finance-backup-offsite-container') -match 'would create')) $r.Out

# 7. Paths cmd.exe cannot pass safely are refused.
$r = Preview @('-RepoRoot', "$work\100%done") -Existing 'none'
Check 'a percent sign in a path is refused' (($r.Code -ne 0) -and ($r.Out -match 'percent')) $r.Out

Remove-Item -Recurse -Force $work
Write-Output ("{0} of {1} checks passed." -f ($checks - $failures), $checks)
# An explicit exit: the CI step exits with $LASTEXITCODE, which would otherwise
# still hold the code of the last child process (a deliberate failure case).
if ($failures -ne 0) { exit 1 }
exit 0
