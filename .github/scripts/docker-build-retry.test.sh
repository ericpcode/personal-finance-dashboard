#!/usr/bin/env bash
# Tests for docker-build-retry.sh, with a stub `docker` (no real Docker, no
# network). Run: bash .github/scripts/docker-build-retry.test.sh
# CI runs this before the real build. Exits 1 if any check fails.

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/docker-build-retry.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

failures=0
checks=0

pass() { checks=$((checks + 1)); }
fail() {
  checks=$((checks + 1))
  failures=$((failures + 1))
  echo "FAIL: $1"
}
expect_eq() { # name expected actual
  if [ "$2" = "$3" ]; then pass; else fail "$1: expected '$2', got '$3'"; fi
}
expect_contains() { # name text needle
  if [[ "$2" == *"$3"* ]]; then pass; else fail "$1: output does not contain '$3'"; fi
}
expect_lacks() { # name text needle
  if [[ "$2" != *"$3"* ]]; then pass; else fail "$1: output unexpectedly contains '$3'"; fi
}

# A fake `docker`. Each call takes the next line of $STUB_DIR/scenario, which
# is "<exit status> <output text>"; the last line repeats if there are more
# calls than lines. It counts calls and records its arguments.
STUB_BIN="$WORK/bin"
mkdir -p "$STUB_BIN"
cat >"$STUB_BIN/docker" <<'STUB'
#!/usr/bin/env bash
n=$(( $(cat "$STUB_DIR/count" 2>/dev/null || echo 0) + 1 ))
echo "$n" >"$STUB_DIR/count"
echo "$*" >>"$STUB_DIR/args"
line="$(sed -n "${n}p" "$STUB_DIR/scenario")"
[ -n "$line" ] || line="$(tail -n 1 "$STUB_DIR/scenario")"
printf '%s\n' "${line#* }"
exit "${line%% *}"
STUB
chmod +x "$STUB_BIN/docker"

# run_case <scenario lines...>: sets OUT (script output), CODE (its exit
# status) and CALLS (how many times docker ran). No waiting between attempts.
run_case() {
  export STUB_DIR="$WORK/case"
  rm -rf "$STUB_DIR"
  mkdir -p "$STUB_DIR"
  printf '%s\n' "$@" >"$STUB_DIR/scenario"
  OUT="$(PATH="$STUB_BIN:$PATH" DOCKER_BUILD_RETRY_WAITS="0 0" \
    bash "$SCRIPT" --file be/Dockerfile --tag pfd-be:ci be 2>&1)"
  CODE=$?
  CALLS="$(cat "$STUB_DIR/count" 2>/dev/null || echo 0)"
}

RATE_LIMIT='ERROR: failed to fetch oauth token: unexpected status from POST request to https://auth.docker.io/token: 429 Too Many Requests'

# --- success and passing arguments through ---------------------------------

run_case '0 #12 DONE 1.2s'
expect_eq 'success: exit status' 0 "$CODE"
expect_eq 'success: one attempt' 1 "$CALLS"
expect_lacks 'success: no warning' "$OUT" '::warning::'
expect_contains 'success: docker output is shown' "$OUT" '#12 DONE 1.2s'
expect_eq 'arguments are passed to docker build' \
  'build --file be/Dockerfile --tag pfd-be:ci be' "$(cat "$STUB_DIR/args")"

# --- retrying registry and network errors ----------------------------------

run_case "1 $RATE_LIMIT" "1 $RATE_LIMIT" '0 done'
expect_eq 'two rate limits then success: exit status' 0 "$CODE"
expect_eq 'two rate limits then success: three attempts' 3 "$CALLS"
expect_contains 'warns before a retry' "$OUT" 'attempt 1 of 3 hit a registry or network error'
expect_contains 'warns before the last retry' "$OUT" 'attempt 2 of 3 hit a registry or network error'

run_case "1 $RATE_LIMIT"
expect_eq 'rate limit on every attempt: stops after 3' 3 "$CALLS"
expect_eq 'rate limit on every attempt: exits with docker status' 1 "$CODE"
expect_contains 'rate limit on every attempt: clear error' "$OUT" '::error::docker build failed after 3 attempts'

run_case "9 $RATE_LIMIT"
expect_eq 'exit status is docker status, not a fixed 1' 9 "$CODE"

# --- not retrying other failures -------------------------------------------

run_case '1 ERROR: process "/bin/sh -c npm run build" did not complete successfully: exit code: 2'
expect_eq 'real build error: one attempt only' 1 "$CALLS"
expect_eq 'real build error: fails' 1 "$CODE"
expect_contains 'real build error: says why' "$OUT" 'not a registry or network error'

# --- exit status of docker, not of tee --------------------------------------

# tee succeeds even when docker fails: if the script took the pipeline's
# status it would call this a success.
run_case '5 ERROR: some ordinary build failure'
expect_eq 'a failing build is a failure, not tee success (status)' 5 "$CODE"
expect_eq 'a failing build is a failure, not tee success (no retry)' 1 "$CALLS"

# A registry-looking message with exit 0 is still a success: no retry.
run_case "0 $RATE_LIMIT"
expect_eq 'exit 0 with a matching message is a success' 0 "$CODE"
expect_eq 'exit 0 with a matching message is not retried' 1 "$CALLS"

# And a matching message on a failing build is retried even though tee exits 0.
run_case "1 $RATE_LIMIT" '0 ok'
expect_eq 'failing build with a matching message is retried' 2 "$CALLS"
expect_eq 'then succeeds' 0 "$CODE"

# --- each pattern retries; a bare number does not ---------------------------

for text in \
  'toomanyrequests: You have reached your pull rate limit' \
  'Too Many Requests' \
  'unexpected status 429 from registry' \
  'failed to authorize: failed to fetch anonymous token' \
  'error getting credentials - oauth token request failed' \
  'net/http: TLS handshake timeout' \
  'read tcp 10.0.0.1:1234: connection reset by peer' \
  'dial tcp 1.2.3.4:443: i/o timeout' \
  'unexpected status 503 from registry' \
  'received 503 Service Unavailable'; do
  run_case "1 $text" '0 ok'
  expect_eq "retries on: $text" 2 "$CALLS"
done

for text in \
  '#8 sha256:ab429cd0503ef0 DONE 4.29s' \
  'downloaded 5032 kB in 4290ms' \
  'ERROR: exit code: 503' \
  'step 429 of 1000 failed'; do
  run_case "1 $text"
  expect_eq "does not retry on: $text" 1 "$CALLS"
done

# --- only the latest attempt's output counts --------------------------------

run_case "1 $RATE_LIMIT" '1 ERROR: ordinary failure on the second try'
expect_eq 'a real error after a rate limit stops at once' 2 "$CALLS"
expect_contains 'and says it is not retried' "$OUT" 'not a registry or network error'

# --- waits ------------------------------------------------------------------

export STUB_DIR="$WORK/case"
rm -rf "$STUB_DIR"
mkdir -p "$STUB_DIR"
printf '%s\n' "1 $RATE_LIMIT" '0 ok' >"$STUB_DIR/scenario"
OUT="$(PATH="$STUB_BIN:$PATH" DOCKER_BUILD_RETRY_WAITS="7 9" bash "$SCRIPT" build x 2>&1)"
expect_contains 'the first wait is the first configured one' "$OUT" 'retrying in 7s'

echo "$((checks - failures)) of $checks checks passed."
[ "$failures" -eq 0 ]
