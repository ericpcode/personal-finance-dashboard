<#
.SYNOPSIS
  Runs one scheduled job from Windows Task Scheduler, waiting for Docker first.

.DESCRIPTION
  Task Scheduler can fire right after sign-in, before Docker Desktop's engine
  is up. For a job that needs Docker, this waits (polling `docker info`) for up
  to -WaitSeconds, says clearly if it never comes up, then runs the job.

  -Mode native     runs the repo's npm script on this PC (Stage 1). Only
                   backup-db needs Docker (it runs pg_dump in a container), so
                   the other jobs, including backup-offsite (which needs
                   rclone, not Docker), start at once.
  -Mode container  runs `docker compose run --rm jobs <job>` (Stage 2). Needs
                   Docker for every job. backup-tokens is never run this way:
                   the Plaid token files exist only on this PC.

  Output is plain text on stdout, one fixed line per step, no secrets. The
  exit code is the job's own; 3 means Docker never came up, 2 a bad argument.

  A native program (node, npm, docker) may write warnings to stderr and still
  succeed. Windows PowerShell 5.1 turns that into a terminating error when the
  stream is redirected inside PowerShell, so this script never redirects a
  native program's stderr itself and runs it with errors set to Continue: only
  the program's exit code decides. Run it with the redirection done by cmd.exe
  (register-tasks.ps1 does): `cmd /c powershell ... -File run-job.ps1 >> log 2>&1`.

.EXAMPLE
  powershell -NoProfile -File deploy\windows\run-job.ps1 -Job sync-all
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('sync-all', 'backup-db', 'backup-tokens', 'backup-offsite', 'alerts-check-stale')]
  [string]$Job,
  [ValidateSet('native', 'container')]
  [string]$Mode = 'native',
  # The repository folder. Defaults to two levels above this script.
  [string]$RepoRoot = '',
  [int]$WaitSeconds = 300,
  [int]$PollSeconds = 5,
  # Extra arguments for the job, for example --force.
  [string[]]$JobArgs = @(),
  # Replaceable so tests can use stand-ins.
  [string]$DockerCommand = 'docker',
  [string]$NpmCommand = 'npm'
)

$ErrorActionPreference = 'Stop'

# Windows PowerShell 5.1 leaves $PSScriptRoot empty in a parameter default, so
# the default is worked out here.
if (-not $RepoRoot) {
  $RepoRoot = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path))
}

function Write-Log([string]$Message) {
  $stamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
  Write-Output "$stamp run-job: $Message"
}

$npmScripts = @{
  'sync-all'           = 'sync:all'
  'backup-db'          = 'backup:db'
  'backup-tokens'      = 'backup:tokens'
  'backup-offsite'     = 'backup:offsite'
  'alerts-check-stale' = 'alerts:check-stale'
}

if ($Mode -eq 'container' -and $Job -eq 'backup-tokens') {
  Write-Log 'backup-tokens is not run in a container: its files exist only on this PC (use -Mode native)'
  exit 2
}

$needsDocker = ($Mode -eq 'container') -or ($Job -eq 'backup-db')

if ($needsDocker) {
  $deadline = (Get-Date).AddSeconds($WaitSeconds)
  $announced = $false
  while ($true) {
    $up = $false
    $previous = $ErrorActionPreference
    try {
      # Continue, and no redirection here: stderr from docker is not an error.
      $ErrorActionPreference = 'Continue'
      $null = & $DockerCommand info
      $up = ($LASTEXITCODE -eq 0)
    } catch {
      $up = $false
    } finally {
      $ErrorActionPreference = $previous
    }
    if ($up) { break }
    if ((Get-Date) -ge $deadline) {
      Write-Log "docker_not_ready job=$Job waited=${WaitSeconds}s: Docker did not come up, the job was not run"
      exit 3
    }
    if (-not $announced) {
      Write-Log "waiting_for_docker job=$Job (up to ${WaitSeconds}s)"
      $announced = $true
    }
    Start-Sleep -Seconds $PollSeconds
  }
  if ($announced) { Write-Log 'docker_ready' }
}

Write-Log "start job=$Job mode=$Mode"
# From here on, native programs run with errors set to Continue: a warning on
# stderr must not stop the wrapper before it logs the end line and exits with
# the job's own code.
$ErrorActionPreference = 'Continue'
if ($Mode -eq 'container') {
  $compose = Join-Path $RepoRoot 'deploy/docker-compose.yml'
  $envFile = Join-Path $RepoRoot 'deploy/.env'
  & $DockerCommand compose --env-file $envFile -f $compose --profile jobs run --rm jobs $Job @JobArgs
} else {
  $script = $npmScripts[$Job]
  $backend = Join-Path $RepoRoot 'be'
  if ($JobArgs.Count -gt 0) {
    # A quoted '--' reaches npm as an argument; a bare one is eaten by PowerShell.
    $separator = '--'
    & $NpmCommand --prefix $backend run $script $separator @JobArgs
  } else {
    & $NpmCommand --prefix $backend run $script
  }
}
$code = $LASTEXITCODE
if ($null -eq $code) { $code = 0 }
Write-Log "end job=$Job exit=$code"
exit $code
