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
function Run([string[]]$Arguments, [int]$Fails = 0, [string]$ExitCode = '', [string]$ShellExe = $shell,
  [string]$Docker = (Join-Path $work 'docker.ps1'), [string]$Npm = (Join-Path $work 'npm.ps1')) {
  $dir = Join-Path $work ([guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $dir | Out-Null
  $env:STUB_DIR = $dir; $env:STUB_FAILS = "$Fails"; $env:STUB_EXIT = $ExitCode
  $all = @('-NoProfile', '-File', $script) + $Arguments + @(
    '-DockerCommand', $Docker, '-NpmCommand', $Npm,
    '-RepoRoot', $repo, '-PollSeconds', '1')
  $ErrorActionPreference = 'Continue'
  $out = & $ShellExe @all 2>&1 | Out-String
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

# 11. Native programs that write to stderr and still succeed (node's SSL
# warning). The stubs above are PowerShell scripts, which cannot do this: these
# are real native programs (a .cmd on Windows, a shell script elsewhere).
$onWindows = ($env:OS -eq 'Windows_NT')
if ($onWindows) {
  $nativeNpm = Join-Path $work 'npm-stderr.cmd'
  $nativeDocker = Join-Path $work 'docker-stderr.cmd'
  @'
@echo off
echo %* >> "%STUB_DIR%\npm.log"
echo (node) Warning: SSL mode is deprecated 1>&2
if defined STUB_EXIT exit /b %STUB_EXIT%
exit /b 0
'@ | Set-Content -Encoding Ascii $nativeNpm
  @'
@echo off
echo docker note on stderr 1>&2
if "%1"=="info" exit /b 0
echo %* >> "%STUB_DIR%\docker.log"
if defined STUB_EXIT exit /b %STUB_EXIT%
exit /b 0
'@ | Set-Content -Encoding Ascii $nativeDocker
} else {
  $nativeNpm = Join-Path $work 'npm-stderr.sh'
  $nativeDocker = Join-Path $work 'docker-stderr.sh'
  @'
#!/bin/sh
echo "$*" >> "$STUB_DIR/npm.log"
echo "(node) Warning: SSL mode is deprecated" >&2
exit "${STUB_EXIT:-0}"
'@ | Set-Content $nativeNpm
  @'
#!/bin/sh
echo "docker note on stderr" >&2
if [ "$1" = info ]; then exit 0; fi
echo "$*" >> "$STUB_DIR/docker.log"
exit "${STUB_EXIT:-0}"
'@ | Set-Content $nativeDocker
  & chmod +x $nativeNpm $nativeDocker
}

# Windows PowerShell 5.1 is where the bug was: run these cases under it too.
$shells = @($shell)
if ($onWindows -and (Get-Command powershell.exe -ErrorAction SilentlyContinue) -and $shell -ne 'powershell') { $shells += 'powershell.exe' }
foreach ($sh in $shells) {
  $r = Run @('-Job', 'sync-all') -ShellExe $sh -Npm $nativeNpm
  Check "[$sh] native stderr from npm does not stop the wrapper" (($r.Code -eq 0) -and ($r.Out -match 'end job=sync-all exit=0')) "code=$($r.Code) $($r.Out)"
  $r = Run @('-Job', 'sync-all') -ShellExe $sh -Npm $nativeNpm -ExitCode '5'
  Check "[$sh] a failing job with stderr keeps its exit code" (($r.Code -eq 5) -and ($r.Out -match 'end job=sync-all exit=5')) "code=$($r.Code) $($r.Out)"
  $r = Run @('-Job', 'backup-db') -ShellExe $sh -Docker $nativeDocker -Npm $nativeNpm
  Check "[$sh] docker info writing to stderr still counts as up" (($r.Code -eq 0) -and ($r.Out -notmatch 'waiting_for_docker') -and (($r.Npm -join '') -match 'run backup:db\s*$')) "code=$($r.Code) $($r.Out)"
  $r = Run @('-Job', 'sync-all', '-Mode', 'container') -ShellExe $sh -Docker $nativeDocker -ExitCode '4'
  Check "[$sh] container job with stderr keeps its exit code" (($r.Code -eq 4) -and ($r.Out -match 'end job=sync-all exit=4')) "code=$($r.Code) $($r.Out)"
}

# 12. The way Task Scheduler runs it: cmd.exe does the redirection (Windows only).
if ($onWindows) {
  function RunViaCmd([string]$ExitCode, [string]$Npm) {
    $dir = Join-Path $work ([guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $dir | Out-Null
    $env:STUB_DIR = $dir; $env:STUB_FAILS = '0'; $env:STUB_EXIT = $ExitCode
    $log = Join-Path $dir 'task.log'
    # The same form register-tasks.ps1 registers.
    $line = "/c powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$script`" -Job sync-all -Mode native -RepoRoot `"$repo`" -NpmCommand `"$Npm`" -DockerCommand `"$nativeDocker`" >> `"$log`" 2>&1"
    $p = Start-Process -FilePath 'cmd.exe' -ArgumentList $line -Wait -PassThru -WindowStyle Hidden
    $bytes = if (Test-Path $log) { [System.IO.File]::ReadAllBytes($log) } else { [byte[]]@() }
    @{ Code = $p.ExitCode; Bytes = $bytes; Text = [System.Text.Encoding]::ASCII.GetString($bytes) }
  }
  $r = RunViaCmd '' $nativeNpm
  Check 'cmd form: exit 0 when the job succeeds with stderr' ($r.Code -eq 0) "code=$($r.Code) $($r.Text)"
  Check 'cmd form: the log is plain text, not UTF-16' (($r.Bytes.Length -gt 0) -and ($r.Bytes -notcontains 0) -and -not (($r.Bytes[0] -eq 255) -and ($r.Bytes[1] -eq 254))) ''
  Check 'cmd form: the log has the wrapper lines and the program stderr' (($r.Text -match 'run-job: start job=sync-all') -and ($r.Text -match 'end job=sync-all exit=0') -and ($r.Text -match 'SSL mode is deprecated')) $r.Text
  $r = RunViaCmd '5' $nativeNpm
  Check 'cmd form: a job that exits 5 gives cmd exit code 5 (LastTaskResult)' ($r.Code -eq 5) "code=$($r.Code)"
  Check 'cmd form: the failing job is logged with exit=5' ($r.Text -match 'end job=sync-all exit=5') $r.Text

  # The form the first version of register-tasks.ps1 registered: PowerShell
  # redirects with *>>. Under 5.1 the old wrapper died on the first stderr line.
  # The wrapper must survive even that, and finish with the job's exit code.
  $dir = Join-Path $work ([guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $dir | Out-Null
  $env:STUB_DIR = $dir; $env:STUB_FAILS = '0'; $env:STUB_EXIT = ''
  $oldLog = Join-Path $dir 'old.log'
  $cmd = "& '$script' -Job sync-all -Mode native -RepoRoot '$repo' -NpmCommand '$nativeNpm' -DockerCommand '$nativeDocker' *>> '$oldLog'; exit `$LASTEXITCODE"
  $p = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', "`"$cmd`"") -Wait -PassThru -WindowStyle Hidden
  $oldText = if (Test-Path $oldLog) { ((Get-Content $oldLog -Raw) -replace "`0", '') } else { '' }
  Check 'old *>> form: the wrapper survives native stderr and ends with exit 0' (($p.ExitCode -eq 0) -and ($oldText -match 'end job=sync-all exit=0')) "code=$($p.ExitCode) $oldText"
} else {
  Write-Output 'Skipped: the cmd.exe cases run on Windows only.'
}

Remove-Item -Recurse -Force $work
Write-Output ("{0} of {1} checks passed." -f ($checks - $failures), $checks)
# An explicit exit: the CI step exits with $LASTEXITCODE, which would otherwise
# still hold the code of the last child process (a deliberate failure case).
if ($failures -ne 0) { exit 1 }
exit 0
