# CI

One GitHub Actions workflow, `.github/workflows/ci.yml`, runs on every pull request and on every push to `main`. It has no workflow-level `paths` filter, so it always reports a result. A `changes` job decides which project jobs run.

## Jobs

| Job (check name) | Runs when                    | What it does                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Detect changes` | Always                       | Lists the PR's changed files with `git diff --name-only` against the base branch and sets `fe`, `be`, and `deploy` flags. On a push to `main`, both are true                                                                                                                                                                                                                                     |
| `Frontend`       | `fe` flag                    | In `fe/`: `npm ci`, lint, format check, typecheck, test, build                                                                                                                                                                                                                                                                                                                                   |
| `Backend`        | `be` flag                    | In `be/`, with a Postgres service (fake local credentials, same as `docker-compose.yml`): `npm ci`, lint, format check, typecheck, test, build, then the migration drift check                                                                                                                                                                                                                   |
| `Docker build`   | `be`, `fe`, or `deploy` flag | Static and unit checks (retry script, Dockerfile check, LF check, jobs entrypoint, compose check, Windows job wrapper under `pwsh`), then builds the `api`, `jobs`, and `web` images (no push), runs `nginx -t` and a smoke test against the web image, and checks `pg_dump` and `rclone` are in the jobs image. Base images come only from Amazon's public registry, Debian, and apt; see below |
| `ci-passed`      | Always                       | Fails if any other job failed or was cancelled; skipped jobs count as success. **This is the one check to require in branch protection**                                                                                                                                                                                                                                                         |

## Which paths trigger which jobs

| Changed files                                                                                                        | Frontend | Backend | Docker build |
| -------------------------------------------------------------------------------------------------------------------- | -------- | ------- | ------------ |
| `fe/**`                                                                                                              | yes      |         | yes          |
| `be/**`                                                                                                              |          | yes     | yes          |
| `deploy/**`                                                                                                          |          |         | yes          |
| `.github/workflows/**`, `.github/scripts/**`, any `.npmrc` (including `fe/.npmrc` and `be/.npmrc`), `.gitattributes` | yes      | yes     | yes          |
| Anything else: `docs/**`, `README.md`, `CLAUDE.md`, `.claude/**`, `.github/dependabot.yml`, `docker-compose.yml`     |          |         |              |     |
| Push to `main` (safety net)                                                                                          | yes      | yes     | yes          |

A docs-only PR runs only `Detect changes` and `ci-passed`, and `ci-passed` succeeds. On a PR, the checkout is the merge commit, so the diff against its first parent (the base branch tip) is exactly the PR's changes.

## Docker build retries

The Docker Hub registry rate-limits anonymous pulls per IP address, and GitHub's runners share IPs, so the build can fail with `429 Too Many Requests` (or `toomanyrequests`, `failed to authorize`) before it runs a single Dockerfile line. That says nothing about the code, so the build step retries.

- **How:** `.github/scripts/docker-build-retry.sh` runs `docker build` up to 3 times, waiting 30 seconds and then 60 seconds between attempts. It is plain bash: no third-party action, no Docker Hub credentials, no secrets.
- **Only registry and network errors are retried.** After a failed attempt, the script looks for specific phrases in that attempt's output: `toomanyrequests`, `too many requests`, `status 429`, `failed to authorize`, `oauth token`, `TLS handshake timeout`, `connection reset`, `i/o timeout`, `status 503`, and `503 Service Unavailable` (case-insensitive). Anything else, such as a Dockerfile mistake or a failing `npm ci`, fails at once instead of repeating the same error three times. The phrases are deliberately specific: a bare `429` or `503` would also match digits inside image hashes and timings.
- **It fails clearly.** If all 3 attempts fail with registry errors, the job fails with `docker build failed after 3 attempts` and the exit status of the last `docker build`. The script reads docker's own exit status, not `tee`'s (the output is shown and saved through `tee`).
- **Limit:** about 90 seconds of waiting won't outlast every rate limit, and it didn't outlast Docker Hub's block on the shared runner IPs, which is why CI now pulls the base image from a mirror (next section). If the job still fails with a registry error, re-run it later ("Re-run failed jobs"). Docker Hub credentials are not set up, on purpose.
- **Tested:** `.github/scripts/docker-build-retry.test.sh` runs the script against a stub `docker` (success, retries, every pattern, no retry on other errors, and the exit-status rule) and runs as its own step before the build. Run it by hand with `bash .github/scripts/docker-build-retry.test.sh`.
- **No `# syntax=` line:** `be/Dockerfile` doesn't start with `# syntax=docker/dockerfile:1`. It uses no feature that needs it, and the line made every build pull an extra `docker/dockerfile` image from Docker Hub. If a Dockerfile feature that needs it is added later (cache mounts, heredocs), restore it and expect that extra pull.

## Only ECR, Debian, and apt (and one pinned rclone download)

The `Docker build` job pulls nothing from Docker Hub and never pulls the Tailscale image.

- **Node** comes from `public.ecr.aws/docker/library/node:26-slim` and **nginx** from `public.ecr.aws/nginx/nginx-unprivileged:stable-alpine`, both passed as build arguments (`NODE_IMAGE`, `NGINX_IMAGE`). The `jobs` image adds `pg_dump` from Debian's `postgresql-common` script and the Postgres project's apt repository.
- **The one exception: rclone.** Debian's rclone is too old, and the official Docker image is on Docker Hub (which CI does not use). So `be/Dockerfile` has a build stage that downloads the official release zip from `downloads.rclone.org` and checks it against a SHA256 pinned in the Dockerfile (`RCLONE_SHA256_AMD64` and `RCLONE_SHA256_ARM64`, from that release's `SHA256SUMS`). `dockerfile-check.sh` allows exactly that host, only over https, only from a versioned URL, only with `ARG RCLONE_VERSION` and both 64-hex checksums pinned and a `sha256sum -c` in the file. Any other download host, `ADD` with a URL, a missing or malformed checksum, or a moving "current" URL fails the check. To upgrade, change the version and both checksums together.
- `dockerfile-check.sh` enforces it for both Dockerfiles: every value the workflow passes must start with `public.ecr.aws/` and match the default's image and tag, and the workflow may not mention `tailscale`.
- `docker compose config` (used by `compose-check.mjs`) only renders the file; it pulls and builds nothing, so it needs no Tailscale image.
- The Tailscale sidecar is therefore tested only by hand (`docs/DEPLOYMENT.md`, "First run checks").
- The Backend job's `postgres:17-alpine` test service is not a build and is unchanged.

## The deployment checks

- **`compose-check.mjs`** renders `deploy/docker-compose.yml` for each profile (and the backups override) with `deploy/.env.example`, and fails on a published port outside `web-local` on `127.0.0.1`, the Docker socket, `privileged`, a missing `cap_drop: ALL` or `no-new-privileges`, `env_file`, a bind mount outside the two allowed, a jobs-only secret given to another service, and **Tailscale Funnel in any form** (`AllowFunnel: true`, `tailscale funnel`, `--funnel`). It also scans every file under `deploy/` for secret-looking values. Its tests (`compose-check.test.mjs`) break a good config one rule at a time.
- **`lf-check.sh`** fails on CRLF in the files that run in Linux (and if `.gitattributes` lacks the LF rules).
- **`jobs-entrypoint.test.sh`** checks the jobs entrypoint's closed list of job names.
- **`web-smoke.sh`** starts the built web image read-only with no capabilities and checks headers, caching, the single-page fallback, and that only safe methods work.
- **`run-job.test.ps1`** runs under `pwsh` with a stand-in `docker` that fails a set number of times, to test the wait for Docker, and with native stand-ins that write to stderr and exit with a chosen code. On Windows it also runs under Windows PowerShell 5.1 and through the `cmd.exe /c ... >> log 2>&1` form (exit code and plain-text log).
- **`register-tasks.test.ps1`** runs under `pwsh` in preview mode only (a test parameter replaces the Windows task list): the task command line, the old task names, `-Only`, and never replacing without `-Replace`.

## The Node base image build argument

`be/Dockerfile` takes its base image from a build argument: `ARG NODE_IMAGE=node:26-slim` comes before the first `FROM`, and every stage starts with `FROM ${NODE_IMAGE} AS <stage>`. The default is the official image on Docker Hub, so `docker build be` and any deployment build pull exactly what they always did.

CI overrides it: the `Docker build` step passes `--build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:26-slim`. That is the same official image (Docker's official-images program publishes it to Amazon's public registry; when this was set up, `node:26-slim` had the identical index digest on both registries). CI uses it because Docker Hub's rate limit applies per IP address and GitHub's runners share IPs, so even with retries the Docker Hub block outlasted the retry waits. The mirror needs no account, no secret, and no extra action.

- **Build against another registry yourself:** `docker build --build-arg NODE_IMAGE=<registry>/<name>:<tag> be`.
- **Keeping the two in step:** `.github/scripts/dockerfile-check.sh` runs in the job before the build, with no Docker and no network. It fails if the first Dockerfile instruction isn't `ARG NODE_IMAGE=<default>`, if any `FROM` names an image directly instead of `${NODE_IMAGE}`, or if the workflow doesn't pass `NODE_IMAGE` exactly once with the same image name and tag as the default (only the registry may differ). So bumping Node means changing the default and the workflow value together, or CI fails with a clear message. Its tests are `.github/scripts/dockerfile-check.test.sh`, which run as their own step.
- **Several builds:** CI builds three images from the two Dockerfiles, so `--build-arg NODE_IMAGE=` appears more than once; the check requires every value to match.
- **Why there is no CI build with the default:** building with the default image would pull from Docker Hub again, which is the dependency CI is avoiding. The static check covers the default instead, and the default has been built by hand.
- **Risks that remain:** a floating tag can differ between registries for a short time when a new patch release is published, so the mirror can briefly lag Docker Hub. The mirror has its own anonymous limits, which are not Docker Hub's but are not unlimited. The retry loop still applies to it. If the mirror ever causes trouble, set the workflow value back to `node:26-slim`.

## Migration drift check

After the build, the `Backend` job runs `npm run db:generate` on the clean checkout and fails if that creates or changes any file under `be/migrations/`. A failure means `be/src/db/schema.ts` changed without a migration. To fix it, run `npm --prefix be run db:generate`, review the SQL, and commit the new files. `drizzle-kit generate` doesn't connect to a database; the step sets `DATABASE_URL` to the fake local test URL only because `drizzle.config.ts` requires one.

## Hardening

- `permissions: contents: read` for the whole workflow, and `persist-credentials: false` on every checkout.
- Concurrency: one group per pull request, and a new push cancels the superseded run. Pushes to `main` are never cancelled.
- Only first-party actions (`actions/checkout`, `actions/setup-node`); no third-party actions, and no new ones were added for the Docker retry. Any third-party action added later must be pinned to a full commit SHA with the version in a comment, for example `uses: owner/action@<40-character sha> # v1.2.3`.
- Workflow expressions reach shell scripts through `env:`, not by being written into the script.

## Dependabot

`.github/dependabot.yml` checks weekly for npm updates in `/fe` and `/be` and for GitHub Actions. Commit messages start with `chore`. Minor and patch updates are grouped into one PR per npm project; majors arrive on their own. TypeScript major and minor updates are ignored while it's pinned to `~6.0` (see `CLAUDE.md`). Dependabot PRs go through the same CI. Merge them one at a time like any other PR.

## Branch protection

In the repository settings, add a branch protection rule (or ruleset) for `main` that requires the status check `ci-passed`. Don't require `Frontend`, `Backend`, or `Docker build` directly: they're skipped when their paths don't change, and `ci-passed` already covers their results.
