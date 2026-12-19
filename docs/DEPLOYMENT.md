# Deployment

How to run the dashboard on an always-on machine with Docker, reachable **only on your Tailscale tailnet**. The files are in `deploy/`; this page is the procedure. It names no host and no tailnet: replace every `<placeholder>` with your own value, and never paste real values anywhere public.

**The dashboard is tailnet-only. It is never public.** Nothing in this stack publishes a port to the internet or to your local network, and Tailscale Funnel (which would make a service public) is never enabled: `deploy/tailscale/serve.json` does not mention it, and CI fails if any file under `deploy/` turns it on. Do not run `tailscale funnel` on this device.

## Two stages

| Stage | What runs in Docker                        | What stays as it is today                                                         | Jobs cutover?                 |
| ----- | ------------------------------------------ | --------------------------------------------------------------------------------- | ----------------------------- |
| 1     | `tailscale`, `web`, `api` (on this PC)     | The scheduled jobs stay native Windows tasks. The active runner stays `local`.    | **No.** Nothing to switch.    |
| 2     | Stage 1, plus the `jobs` service on demand | `backup:tokens` stays a native task on the PC (the token files exist only there). | Yes, see [Stage 2](#stage-2). |

**Do Stage 1 first.** Do not start Stage 2 on a server until offsite copies are set up and a restore from one has worked (`docs/OFFSITE.md`, see [Backups](#backups)).

## What runs where

| Service     | Profile   | What it is                                                                                      | Network                          |
| ----------- | --------- | ----------------------------------------------------------------------------------------------- | -------------------------------- |
| `tailscale` | `tailnet` | Official Tailscale image. Its own device on your tailnet. Terminates HTTPS and proxies to `web` | `internal` + `egress`, no ports  |
| `web`       | `tailnet` | nginx: the built frontend, and `/api` proxied to `api` (one origin, so no CORS)                 | `internal` only (no route out)   |
| `web-local` | `local`   | The same web image on `127.0.0.1` only, for testing without Tailscale                           | `internal` + `egress`, localhost |
| `api`       | always    | The read-only API. Gets only `DATABASE_URL`, `API_TOKEN`, and the time zone                     | `internal` + `egress` (to Neon)  |
| `jobs`      | `jobs`    | One scheduled job per run (`sync-all`, `backup-db`, `alerts-check-stale`)                       | `egress` only                    |

The database stays on Neon. Every service drops all capabilities and cannot gain privileges; none mounts the Docker socket or is privileged. All but `tailscale` run as non-root on a read-only root filesystem. `tailscale` keeps its image's defaults for those two settings (its documentation does not cover them); see [If the sidecar won't start](#if-the-sidecar-wont-start).

## Prerequisites

- Docker with Compose 2.24 or newer (Docker Desktop on Windows, with the WSL 2 engine).
- A Tailscale account and the Tailscale admin console, plus Tailscale on the devices you will browse from.
- A Neon database with the schema migrated (`npm --prefix be run db:migrate`, run from this repository, never from the containers).
- The repository checked out on the machine, with LF line endings (`.gitattributes` makes Git do that).

## Tailscale admin setup

Do this once, in the Tailscale admin console. The exact menu names change over time; the settings are what matter.

1. **MagicDNS on.** Under DNS, enable MagicDNS. The dashboard's name will be `<TS_HOSTNAME>.<your-tailnet>.ts.net`.
2. **HTTPS certificates on.** Under DNS, enable HTTPS Certificates. `tailscale serve` needs it for `https://`. (Enabling it publishes your tailnet's name, and the names of devices that request certificates, in the public certificate transparency logs. That is a property of the feature; the dashboard itself is still unreachable from outside.)
3. **A tag for this device.** In the access controls (policy file), declare an owner for a tag, for example `tag:pfd`:

   ```json
   "tagOwners": { "tag:pfd": ["autogroup:admin"] }
   ```

4. **An access rule limited to your own devices.** The point is that only you can reach the tagged device, and only on port 443. Replace the example user with yours, and review any default "allow all" rule your policy already has: leaving one in place defeats this.

   ```json
   "acls": [
     { "action": "accept", "src": ["<you>@<example.com>"], "dst": ["tag:pfd:443"] }
   ]
   ```

   The tagged device itself needs no rule that lets it reach your other devices, and should not get one.

5. **A tagged auth key.** Under Settings, Keys, generate an auth key with these options:
   - **Reusable: off.** A one-time key can be used once, so a stolen copy is useless after the first start.
   - **Ephemeral: off.** The PC is often off; an ephemeral device would be deleted when it goes offline.
   - **Pre-approved: on**, if your tailnet requires device approval (otherwise approve the device by hand in Machines).
   - **Tags: `tag:pfd`.**

   Copy the key once, straight into `deploy/.env` as `TS_AUTHKEY`. It is a secret: never paste it into chat, a ticket, a shell history you share, or any file in the repository. It expires on its own (1 to 90 days); it only needs to live until the first successful start, after which you clear it.

6. **Key expiry off for the tagged device.** A tagged device's node key does not expire by default. After the first start, open the device in Machines and confirm it says key expiry is disabled. If it is enabled, disable it, or the dashboard will drop off your tailnet when the key lapses.

## First-time setup (Windows PC, Stage 1)

1. Copy `deploy/.env.example` to `deploy/.env` and fill it in (`DATABASE_URL`, `API_TOKEN`, `TS_AUTHKEY`, `TS_HOSTNAME`). Leave the Stage 2 variables empty.
2. Lock the file down to your account (see [Secrets](#secrets)).
3. From `deploy/`: `docker compose build`. This builds the `api` and `web` images from this checkout. If the machine has little memory, see [Building on a small host](#building-on-a-small-host).
4. Start it: `docker compose up -d` (the `tailnet` profile comes from `COMPOSE_PROFILES` in `.env`).
5. Do the [first run checks](#first-run-checks).
6. Clear `TS_AUTHKEY` from `.env` (set it to empty) and run `docker compose up -d` again. The login lives in the `ts_state` volume now.

To try the app without Tailscale, set `COMPOSE_PROFILES=local` and open `http://127.0.0.1:8080`. Do not run both profiles at once.

## Secrets

- Secrets live in `deploy/.env` on the host and nowhere else. It is ignored by Git. Each service is given only the variables it uses (the `api` never sees the encryption keys, Plaid keys, or the webhook).
- Linux: `chmod 600 deploy/.env`. Windows: `icacls deploy\.env /inheritance:r /grant:r "%USERNAME%:R"` (read for you only, nobody else).
- **`docker compose config` prints every secret in plain text.** Never paste its output. CI renders it only with `deploy/.env.example`.
- Keep `BACKUP_ENCRYPTION_KEY` and `TOKEN_ENCRYPTION_KEY` in a password manager too. Nothing in the repository can recover them.
- Not for secrets: `deploy/.env.example` holds placeholders only, and CI rejects a real-looking value in it.

## First run checks

Some of this stack cannot be tested without a real tailnet, so check it yourself the first time. Run these from `deploy/`.

1. **The containers are healthy.** `docker compose ps` shows `api`, `web`, and `tailscale` as `healthy` (give `tailscale` up to a minute).
2. **The device joined.** `docker compose logs tailscale` ends with the node being up and, in the admin console, a machine named `<TS_HOSTNAME>` appears with your tag.
3. **The serve config applied.** Run:

   ```
   docker compose exec tailscale tailscale serve status
   ```

   It should list `https://<TS_HOSTNAME>.<your-tailnet>.ts.net` with the marking **tailnet only**, and a `/` entry proxying to `http://web:8080`. If it says nothing, the config was not applied (see the next section). If anything mentions Funnel, or says it is public, **stop**: run `docker compose down` and check `deploy/tailscale/serve.json` and your tailnet policy.

4. **The dashboard URL.** From another device on your tailnet (not through a public network), open `https://<TS_HOSTNAME>.<your-tailnet>.ts.net/`. You should see the unlock screen; paste your `API_TOKEN`. From a device that is **not** on your tailnet the address must not load at all.
5. **Headers.** In the browser's developer tools, a response from `/` has `Content-Security-Policy` (ending with `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
6. **Nothing published.** `docker compose ps` shows no `0.0.0.0:` or `127.0.0.1:` ports for the `tailnet` services.

## If the sidecar won't start

Look first: `docker compose logs tailscale`. Common causes are a missing or expired `TS_AUTHKEY` on the first start, a key that was one-time and is already used, or HTTPS certificates not enabled for the tailnet.

The sidecar ships with all capabilities dropped, no new privileges, and userspace networking. That should work, but it is the least tested part. If the logs point at permissions, loosen one thing at a time, and put your changes in an untracked `deploy/docker-compose.override.yml` (Compose reads it automatically when you run `docker compose` from `deploy/`; it is in `.gitignore`), not in the tracked file:

1. **Relax `cap_drop` first.** To learn whether capabilities are the cause, remove the drop for this service only:

   ```yaml
   services:
     tailscale:
       cap_drop: !reset []
   ```

   If it starts now, put the drop back and add back only the capability the logs name, one at a time (for example `cap_drop: [ALL]` with `cap_add: [NET_ADMIN]`). Keep the narrowest set that works.

2. **Then the non-root and read-only settings.** These are already commented out in `docker-compose.yml`, because Tailscale's documentation does not cover them for the container. They are the _tightening_ to try once it works, not the thing to loosen: `read_only: true` with `tmpfs` for `/tmp` and `/run`, and a non-root `user`. If a start fails after you add them, remove them again.

Tell the owner of the repository what you had to relax; the tracked compose file and `compose-check` should then be updated deliberately.

## Run on my Windows PC

- **Docker Desktop** must start with you: Settings, General, "Start Docker Desktop when you sign in". Containers use `restart: unless-stopped`, so they return with it.
- **The gap:** if the PC reboots and nobody signs in, Docker Desktop is not running and the dashboard is down. Turn on Windows automatic sign-in if you want it available after a reboot, knowing that has its own security cost. The stack is only up while the PC is on; the staleness alerts remain the safety net.
- **Volumes, not folders.** Data lives in named Docker volumes (`ts_state`, `backups`), not Windows bind mounts, which are slow and have permission quirks. The one exception is the optional backups override, below.
- **Time zone.** Windows tasks run on the PC's local time. The schedule is for US Eastern: set the PC to Eastern, or convert the times with the `-SyncTime`, `-BackupTime`, `-TokensTime`, and `-AlertsTime` parameters of the registration script.
- **Git Bash:** Git Bash rewrites POSIX paths in `docker` arguments into Windows paths. Prefix such commands with `MSYS_NO_PATHCONV=1`.

### Scheduled tasks

`deploy/windows/run-job.ps1` runs one job and, for jobs that need Docker, waits up to five minutes for Docker Desktop to be ready first (it polls `docker info`). If Docker never comes up it writes one clear line (`docker_not_ready`) and exits 3, and the job is not run. Output goes to stdout with UTC timestamps.

`deploy/windows/register-tasks.ps1` **previews by default**. It creates only tasks that do not exist yet and never overwrites an existing task unless you add `-Replace`.

```powershell
powershell -NoProfile -File deploy\windows\register-tasks.ps1          # preview
powershell -NoProfile -File deploy\windows\register-tasks.ps1 -Apply    # create missing tasks
```

- **How a task runs:** `cmd.exe /c powershell.exe -NoProfile -ExecutionPolicy Bypass -File run-job.ps1 ... >> <log> 2>&1`. `cmd` does the redirection, so the log is plain text and a native program's warning on stderr (for example node's SSL warning) cannot stop the wrapper. The exit code of the job is the task's last result. The log is `%USERPROFILE%\finance-backups\<job>.log`.
- **Older tasks count as existing.** If this PC already has `pfd-daily-sync`, `pfd-weekly-db-backup` or `pfd-weekly-tokens-backup`, the script treats them as `finance-sync-all`, `finance-backup-db` and `finance-backup-tokens`, skips them, and says so in the preview, so no job runs twice. With `-Replace`, such a task is re-registered under its old name.
- **`-Only <task name>[,<task name>]`** registers just those tasks (new or old names), for example `-Only finance-backup-offsite`. An unknown name stops with the list of valid ones.
- **A log written as UTF-16 by an older task:** delete that log file once (for example `%USERPROFILE%\finance-backups\backup-offsite.log`). New lines are plain text, and appending them to a UTF-16 file leaves a file that looks garbled.
- **rclone on Windows:** a `winget` install is a shortcut that the job cannot find. Set `OFFSITE_RCLONE_BIN` to the real `rclone.exe` in `be/.env` (`docs/OFFSITE.md`).

In Stage 1 the tasks run natively (`-Mode native`), the same commands as before; only `backup-db` waits for Docker (it runs `pg_dump` in a container). Stage 2 uses `-Mode container`.

### Schedules

All times are America/New_York. Use the same times everywhere.

| Job                  | When          | Where it runs                   |
| -------------------- | ------------- | ------------------------------- |
| `sync-all`           | daily 06:00   | PC native (Stage 1), `jobs` (2) |
| `backup-db`          | Sundays 03:00 | PC native (Stage 1), `jobs` (2) |
| `backup-tokens`      | Sundays 03:05 | **PC native, always**           |
| `alerts-check-stale` | daily 19:00   | PC native (Stage 1), `jobs` (2) |

`backup-tokens` is never run in a container: it backs up the plaintext Plaid token files that exist only on the PC.

## On a Linux host

The same compose file works. Use systemd timers (`deploy/linux/*.timer`, with the `pfd-job@.service` template; the `OnCalendar` lines name `America/New_York`, so the server's own zone does not matter) or cron (`deploy/linux/crontab.example`, which needs `CRON_TZ` support). Copy the units to `/etc/systemd/system`, edit `WorkingDirectory` in `pfd-job@.service`, then `systemctl daemon-reload` and `systemctl enable --now pfd-sync-all.timer pfd-backup-db.timer pfd-alerts-check-stale.timer`. No `backup-tokens` timer exists on purpose.

## Backups

- `backup-db` writes encrypted files to `BACKUP_DIR`. In the container that is the named volume `backups`, mounted at `/backups`. In Stage 1 the native task keeps writing to the PC's own backup folder, as before.
- To keep container backups in a folder you can open on the host, add the optional override: `docker compose -f docker-compose.yml -f docker-compose.backups-bind.yml ...`, with `BACKUPS_HOST_DIR` set in `.env`. This is the one bind mount the stack allows, for the `jobs` service only, and it is off by default.
- **Offsite copies.** `backup-offsite` uploads new backup files to storage outside the machine with rclone (Google Drive, or any S3-compatible provider). Setup, the first upload, and the checklists are in `docs/OFFSITE.md`. Until it is set up, the only copies are on the same machine and disk as the stack, plus Neon's own point-in-time restore window: a dead disk, a stolen PC, or ransomware could take the backups with it.
- In the container the job is `docker compose --profile jobs run --rm jobs backup-offsite`. Its rclone config lives in the named volume `rclone_config`, never in `.env` or the repository.

## Update procedure

From a fresh checkout of `main`:

1. If the release has migrations, apply them first from the PC: `npm --prefix be run db:migrate`. Migrations are additive, so the running (old) containers keep working while it runs.
2. `docker compose build`, then `docker compose up -d`. Compose replaces only the services whose image changed.
3. `docker compose ps`, and open the dashboard.

## Stage 2

**Set up offsite copies, and run `restore:check -- --offsite` successfully, before cutting the jobs over to a server.** On a server, the container's `backups` volume would otherwise be the only copy next to the machine it is on (`docs/OFFSITE.md`).

When you do move the jobs, use the active runner guard (`docs/DATABASE.md`, "Active runner"). The guard is the reason there is no moment when both places run, or neither:

1. Build the image (`docker compose build jobs`) and fill in the Stage 2 variables in `.env` (`TOKEN_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY`, `PLAID_*`, `DISCORD_*`, `STORAGE_LIMIT_MB`, `PLAID_ITEM_LIMIT`). Keep `BACKUP_KINDS_EXPECTED=db`. Settings you leave empty count as unset, but the jobs check their configuration as a whole: `TOKEN_ENCRYPTION_KEY` and `BACKUP_ENCRYPTION_KEY` must be real, and a Discord URL, if given, must be a real one. A job that finds a missing or invalid variable names it (never its value) and stops.
2. **Schedule the container jobs first, while the runner is still `local`.** The staleness check is guarded too, so its container task must exist before you switch. Register them with `-Mode container` (or add the Linux timers). They will print a skip line and do nothing until the switch.
3. **Prove the container works with a forced run:** `docker compose --profile jobs run --rm jobs sync-all --force`, then `backup-db --force`, and check the result (a new encrypted file in the `backups` volume; a successful sync).
4. **Switch:** `npm --prefix be run jobs:runner -- --set container`, and `-- --show` to confirm.
5. **Only then disable the PC's old tasks** for `sync-all`, `backup-db`, and `alerts-check-stale`. Leave `backup-tokens` on the PC.
6. **Rollback:** `npm --prefix be run jobs:runner -- --set local`, and re-enable the PC tasks.

Known gap (also in the roadmap): after the cutover nothing alerts if the PC's `backup:tokens` task stops running; a failed run still alerts.

## Building on a small host

Building the `web` image on a 1 GB host may run out of memory. Build on the PC and move the image: `docker save pfd-web:local | ssh <host> docker load` (or push to a registry you control). Set `PFD_WEB_IMAGE` and friends in `.env` to use prebuilt names. Publishing images from CI is a later change. If Docker Hub rate-limits your builds, set `NODE_IMAGE=public.ecr.aws/docker/library/node:26-slim` in `.env`.

## Troubleshooting

- **The API accepts an empty token on a server:** it should not. The development-only empty-token setting (`docs/API.md`, "Development only: an empty token") cannot be turned on in production or when the server listens beyond loopback, and the compose check refuses it in any deployment file. If you see a startup warning that says the API is open on loopback, you are running a development server, not this stack.
- **`docker compose` says a variable is missing:** `DATABASE_URL` and `API_TOKEN` are required for the `api`. Fill them in `deploy/.env`.
- **The dashboard says it cannot reach the API:** `docker compose logs api` and `docker compose logs web`. A `502` from `/api` means `web` cannot reach `api`; check `docker compose ps`.
- **A job failed:** the output line carries an error reference or an alert id; look it up in `docs/ALERTS.md`. Never paste job output that contains real data into a public place.
- **A job printed a skip line:** the active runner is the other place. `npm --prefix be run jobs:runner -- --show`.
- **`docker_not_ready`** from the Windows wrapper: Docker Desktop was not up within five minutes. Start it, and run the task again (`schtasks /Run /TN <name>`).

## What I could not test

These need a real tailnet, a real host, or real credentials, so they were not run when this was written. Treat the first run as the test.

- The Tailscale sidecar starting, the serve configuration being applied, `${TS_CERT_DOMAIN}` being filled in, HTTPS, MagicDNS, tags, ACLs, and key expiry.
- The sidecar with `read_only`, a non-root user, or fewer capabilities than the defaults used here.
- Windows Task Scheduler registration (`-Apply`), Docker Desktop autostart, and waiting for Docker after a real sign-in.
- A Linux host: the systemd units were only checked with `systemd-analyze verify`, and cron was not run.
- `pg_dump` against the real Neon database, and a real 1 GB host's memory.
- Tested here with fake credentials against the local test database: the `api` and `web` containers (`local` profile), headers and caching through nginx, the `jobs` guard skip, a forced `backup-db` with a real `pg_dump` 18 into the volume, `alerts-check-stale`, container hardening and memory, and `systemd-analyze verify` for the Linux units.
