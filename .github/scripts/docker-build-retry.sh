#!/usr/bin/env bash
# Runs `docker build "$@"` and retries it, up to 3 attempts in all, but ONLY
# when the failed attempt's output looks like a registry or network problem
# (for example Docker Hub rate limiting a shared CI runner's IP). Any other
# failure, such as a real Dockerfile or `npm ci` error, fails immediately: it
# would only fail the same way again.
#
# Usage: docker-build-retry.sh <docker build arguments>
#   e.g. docker-build-retry.sh --file be/Dockerfile --tag pfd-be:ci be
#
# Plain bash and docker only. No credentials, no third-party actions.
#
# Exit status: 0 if a build succeeded; otherwise the exit status of the last
# `docker build` itself.
#
# Settings (for tests; the defaults are what CI uses):
#   DOCKER_BUILD_RETRY_WAITS  seconds to wait before attempt 2 and 3 ("30 60")

# No `set -e`: each status is checked below on purpose. `set -o pipefail` is
# on, but the loop reads docker's own status from PIPESTATUS, never tee's.
set -uo pipefail

read -r -a WAITS <<<"${DOCKER_BUILD_RETRY_WAITS:-30 60}"
ATTEMPTS=$((${#WAITS[@]} + 1))

# Specific phrases only. A bare "429" or "503" would also match digits inside
# image hashes, timings and sizes in ordinary build output.
TRANSIENT='toomanyrequests|too many requests|status 429|failed to authorize|oauth token|TLS handshake timeout|connection reset|i/o timeout|status 503|503 service unavailable'

attempt=1
while true; do
  log="$(mktemp)"

  # The pipeline's own status would be tee's, so take docker's from PIPESTATUS
  # (read straight after the pipeline, before any other command runs).
  docker build "$@" 2>&1 | tee "$log"
  status="${PIPESTATUS[0]}"

  if [ "$status" -eq 0 ]; then
    rm -f "$log"
    exit 0
  fi

  # Only this attempt's own output decides whether to retry.
  if grep -Eiq "$TRANSIENT" "$log"; then
    transient=1
  else
    transient=0
  fi
  rm -f "$log"

  if [ "$transient" -eq 0 ]; then
    echo "::error::docker build failed (exit $status) and the output is not a registry or network error, so it is not retried."
    exit "$status"
  fi

  if [ "$attempt" -ge "$ATTEMPTS" ]; then
    echo "::error::docker build failed after $ATTEMPTS attempts with registry or network errors (exit $status). Re-run the job later."
    exit "$status"
  fi

  wait_seconds="${WAITS[$((attempt - 1))]}"
  echo "::warning::docker build attempt $attempt of $ATTEMPTS hit a registry or network error; retrying in ${wait_seconds}s."
  sleep "$wait_seconds"
  attempt=$((attempt + 1))
done
