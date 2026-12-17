<#
  Tests for run-job.ps1 with stand-in docker and npm scripts (nothing real
  runs). Works in Windows PowerShell 5.1 and PowerShell 7 (pwsh in CI).
    powershell -NoProfile -File deploy\windows\run-job.test.ps1
#>
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$script = Join-Path $here 'run-job.ps1'
$work = Join-Path ([System.IO.Path]::GetTempPath()) ("run-job-test-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
# A repository path that is valid on every platform (it need not exist).
$repo = Join-Path $work 'repo'
$backendDir = [regex]::Escape((Join-Path $repo 'be'))
$shell = if (Get-Command pwsh -ErrorAction SilentlyContinue) { 'pwsh' } else { 'powershell' }

# Stand-in docker: `docker info` fails the first $env:STUB_FAILS times (counted
# in a file), then succeeds. Any other call is recorded and exits with $env:STUB_EXIT.
@'
param()
$log = Join-Path $env:STUB_DIR 'docker.log'
if ($args[0] -eq 'info') {
  $counter = Join-Path $env:STUB_DIR 'info.count'
  $n = 0
  if (Test-Path $counter) { $n = [int](Get-Content $counter) }
  Set-Content $counter ($n + 1)
  Add-Content $log 'info'
  if ($n -lt [int]$env:STUB_FAILS) { exit 1 }
  exit 0
}
Add-Content $log ($args -join ' ')
if ($env:STUB_EXIT) { exit [int]$env:STUB_EXIT }
exit 0
'@ | Set-Content (Join-Path $work 'docker.ps1')

@'
param()
Add-Content (Join-Path $env:STUB_DIR 'npm.log') ($args -join ' ')
if ($env:STUB_EXIT) { exit [int]$env:STUB_EXIT }
exit 0
'@ | Set-Content (Join-Path $work 'npm.ps1')

$failures = 0
$checks = 0
function Check([string]$name, [bool]$ok, [string]$detail = '') {
  $script:checks++
  if (-not $ok) { $script:failures++; Write-Output "FAIL: $name $detail" }
}

# Runs the wrapper in a child shell. Returns @{ Code; Out; Docker; Npm; Infos }.
function Run([string[]]$Arguments, [int]$Fails = 0, [string]$ExitCode = '') {
  $dir = Join-Path $work ([guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $dir | Out-Null
  $env:STUB_DIR = $dir; $env:STUB_FAILS = "$Fails"; $env:STUB_EXIT = $ExitCode
  $all = @('-NoProfile', '-File', $script) + $Arguments + @(
    '-DockerCommand', (Join-Path $work 'docker.ps1'), '-NpmCommand', (Join-Path $work 'npm.ps1'),
    '-RepoRoot', $repo, '-PollSeconds', '1')
  $ErrorActionPreference = 'Continue'
  $out = & $shell @all 2>&1 | Out-String
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  $read = { param($f) $p = Join-Path $dir $f; if (Test-Path $p) { @(Get-Content $p) } else { @() } }
  @{ Code = $code; Out = $out; Docker = (& $read 'docker.log'); Npm = (& $read 'npm.log') }
}
function Calls($lines, [string]$prefix) { @($lines | Where-Object { $_ -like "$prefix*" }).Count }

# 1. A native job that needs no Docker does not wait for it.
$r = Run @('-Job', 'sync-all')
Check 'native sync-all exits 0' ($r.Code -eq 0) $r.Out
Check 'native sync-all never asks docker' ($r.Docker.Count -eq 0) ($r.Docker -join ',')
Check 'native sync-all runs the npm script' (($r.Npm -join '') -match 'run sync:all$') ($r.Npm -join ',')
Check 'native sync-all passes --prefix be' (($r.Npm -join '') -match "--prefix $backendDir run") ($r.Npm -join ',')
Check 'start and end are logged' (($r.Out -match 'run-job: start job=sync-all mode=native') -and ($r.Out -match 'end job=sync-all exit=0')) $r.Out
Check 'log lines are UTC-stamped' ($r.Out -match '\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ run-job: ') $r.Out

# 2. backup-db waits for Docker, then runs.
$r = Run @('-Job', 'backup-db') -Fails 2
Check 'waits through two failures' ($r.Code -eq 0) $r.Out
Check 'asked docker 3 times' ((Calls $r.Docker 'info') -eq 3) ($r.Docker -join ',')
Check 'says it is waiting, then ready' (($r.Out -match 'waiting_for_docker job=backup-db') -and ($r.Out -match 'docker_ready')) $r.Out
Check 'then runs backup:db' (($r.Npm -join '') -match 'run backup:db$') ($r.Npm -join ',')

# 3. Docker already up: no waiting message.
$r = Run @('-Job', 'backup-db') -Fails 0
Check 'docker up at once, no waiting line' (($r.Code -eq 0) -and ($r.Out -notmatch 'waiting_for_docker')) $r.Out

# 4. Docker never comes up: clear message, exit 3, job never runs.
$r = Run @('-Job', 'backup-db', '-WaitSeconds', '2') -Fails 1000
Check 'gives up with exit 3' ($r.Code -eq 3) "code=$($r.Code) $($r.Out)"
Check 'says Docker did not come up' ($r.Out -match 'docker_not_ready job=backup-db waited=2s') $r.Out
Check 'the job did not run' ($r.Npm.Count -eq 0) ($r.Npm -join ',')
Check 'it kept polling until the deadline' ((Calls $r.Docker 'info') -ge 2) ($r.Docker -join ',')

# 5. Container mode runs compose, after waiting.
$r = Run @('-Job', 'sync-all', '-Mode', 'container') -Fails 1
Check 'container sync-all exits 0' ($r.Code -eq 0) $r.Out
Check 'container waits for docker' ((Calls $r.Docker 'info') -eq 2) ($r.Docker -join ',')
$compose = ($r.Docker | Where-Object { $_ -like 'compose*' }) -join ''
Check 'container uses compose run --rm jobs' ($compose -match '--profile jobs run --rm jobs sync-all$') $compose
Check 'container uses the deploy files' (($compose -match 'deploy.docker-compose\.yml') -and ($compose -match 'deploy.\.env')) $compose
Check 'container mode does not call npm' ($r.Npm.Count -eq 0) ''

# 5b. backup-offsite: native needs rclone but not Docker; container waits for Docker.
$r = Run @('-Job', 'backup-offsite')
Check 'native backup-offsite runs without docker' (($r.Code -eq 0) -and ($r.Docker.Count -eq 0) -and (($r.Npm -join '') -match 'run backup:offsite$')) $r.Out
$r = Run @('-Job', 'backup-offsite', '-Mode', 'container') -Fails 1
Check 'container backup-offsite waits for docker, then runs the job' (((Calls $r.Docker 'info') -eq 2) -and ((($r.Docker | Where-Object { $_ -like 'compose*' }) -join '') -match 'jobs backup-offsite$')) ($r.Docker -join ',')

# 6. backup-tokens is never run in a container.
$r = Run @('-Job', 'backup-tokens', '-Mode', 'container')
Check 'backup-tokens refused in a container (exit 2)' ($r.Code -eq 2) "code=$($r.Code)"
Check 'nothing ran' (($r.Npm.Count -eq 0) -and ($r.Docker.Count -eq 0)) ''
$r = Run @('-Job', 'backup-tokens')
Check 'backup-tokens runs natively without docker' (($r.Code -eq 0) -and ($r.Docker.Count -eq 0) -and (($r.Npm -join '') -match 'run backup:tokens$')) $r.Out

# 7. The job's exit code is the wrapper's.
$r = Run @('-Job', 'sync-all') -ExitCode '5'
Check 'native exit code passes through' (($r.Code -eq 5) -and ($r.Out -match 'end job=sync-all exit=5')) "code=$($r.Code)"
$r = Run @('-Job', 'alerts-check-stale', '-Mode', 'container') -ExitCode '4'
Check 'container exit code passes through' ($r.Code -eq 4) "code=$($r.Code)"

# 8. Extra arguments reach the job.
$r = Run @('-Job', 'sync-all', '-JobArgs', '--force')
Check 'native extra args follow --' (($r.Npm -join '') -match 'run sync:all -- --force$') ($r.Npm -join ',')
$r = Run @('-Job', 'sync-all', '-Mode', 'container', '-JobArgs', '--force')
Check 'container extra args follow the job name' ((($r.Docker | Where-Object { $_ -like 'compose*' }) -join '') -match 'jobs sync-all --force$') ($r.Docker -join ',')

# 9. Anything outside the closed list is refused.
$r = Run @('-Job', 'rm-everything')
Check 'unknown job is refused' (($r.Code -ne 0) -and ($r.Npm.Count -eq 0) -and ($r.Docker.Count -eq 0)) $r.Out

# 10. Without -RepoRoot, the repository is two folders above the script.
$dir = Join-Path $work 'default-root'
New-Item -ItemType Directory -Path $dir | Out-Null
$env:STUB_DIR = $dir; $env:STUB_FAILS = '0'; $env:STUB_EXIT = ''
$ErrorActionPreference = 'Continue'
& $shell -NoProfile -File $script -Job sync-all -NpmCommand (Join-Path $work 'npm.ps1') | Out-Null
$ErrorActionPreference = 'Stop'
$expected = Join-Path (Split-Path -Parent (Split-Path -Parent $here)) 'be'
Check 'default repo root is found' ((Get-Content (Join-Path $dir 'npm.log')) -join '' -like "*--prefix $expected run*") ((Get-Content (Join-Path $dir 'npm.log')) -join '')

Remove-Item -Recurse -Force $work
Write-Output ("{0} of {1} checks passed." -f ($checks - $failures), $checks)
if ($failures -ne 0) { exit 1 }
