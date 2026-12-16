# CI

One GitHub Actions workflow, `.github/workflows/ci.yml`, runs on every pull request and on every push to `main`. It has no workflow-level `paths` filter, so it always reports a result. A `changes` job decides which project jobs run.

## Jobs

| Job (check name) | Runs when | What it does                                                                                                                                                                   |
| ---------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Detect changes` | Always    | Lists the PR's changed files with `git diff --name-only` against the base branch and sets `fe` and `be` flags. On a push to `main`, both are true                              |
| `Frontend`       | `fe` flag | In `fe/`: `npm ci`, lint, format check, typecheck, test, build                                                                                                                 |
| `Backend`        | `be` flag | In `be/`, with a Postgres service (fake local credentials, same as `docker-compose.yml`): `npm ci`, lint, format check, typecheck, test, build, then the migration drift check |
| `Docker build`   | `be` flag | `docker build` of `be/Dockerfile` with `be/` as the context. Nothing is pushed                                                                                                 |
| `ci-passed`      | Always    | Fails if any other job failed or was cancelled; skipped jobs count as success. **This is the one check to require in branch protection**                                       |

## Which paths trigger which jobs

| Changed files                                                                                                    | Frontend | Backend + Docker build |
| ---------------------------------------------------------------------------------------------------------------- | -------- | ---------------------- |
| `fe/**`                                                                                                          | yes      |                        |
| `be/**`                                                                                                          |          | yes                    |
| `.github/workflows/**`, any `.npmrc` (including `fe/.npmrc` and `be/.npmrc`), `.gitattributes`                   | yes      | yes                    |
| Anything else: `docs/**`, `README.md`, `CLAUDE.md`, `.claude/**`, `.github/dependabot.yml`, `docker-compose.yml` |          |                        |
| Push to `main` (safety net)                                                                                      | yes      | yes                    |

A docs-only PR runs only `Detect changes` and `ci-passed`, and `ci-passed` succeeds. On a PR, the checkout is the merge commit, so the diff against its first parent (the base branch tip) is exactly the PR's changes.

## Migration drift check

After the build, the `Backend` job runs `npm run db:generate` on the clean checkout and fails if that creates or changes any file under `be/migrations/`. A failure means `be/src/db/schema.ts` changed without a migration. To fix it, run `npm --prefix be run db:generate`, review the SQL, and commit the new files. `drizzle-kit generate` doesn't connect to a database; the step sets `DATABASE_URL` to the fake local test URL only because `drizzle.config.ts` requires one.

## Hardening

- `permissions: contents: read` for the whole workflow, and `persist-credentials: false` on every checkout.
- Concurrency: one group per pull request, and a new push cancels the superseded run. Pushes to `main` are never cancelled.
- Only first-party actions (`actions/checkout`, `actions/setup-node`); no third-party actions. Any third-party action added later must be pinned to a full commit SHA with the version in a comment, for example `uses: owner/action@<40-character sha> # v1.2.3`.
- Workflow expressions reach shell scripts through `env:`, not by being written into the script.

## Dependabot

`.github/dependabot.yml` checks weekly for npm updates in `/fe` and `/be` and for GitHub Actions. Commit messages start with `chore`. Minor and patch updates are grouped into one PR per npm project; majors arrive on their own. TypeScript major and minor updates are ignored while it's pinned to `~6.0` (see `CLAUDE.md`). Dependabot PRs go through the same CI. Merge them one at a time like any other PR.

## Branch protection

In the repository settings, add a branch protection rule (or ruleset) for `main` that requires the status check `ci-passed`. Don't require `Frontend`, `Backend`, or `Docker build` directly: they're skipped when their paths don't change, and `ci-passed` already covers their results.
