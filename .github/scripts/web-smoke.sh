#!/usr/bin/env bash
# Smoke test of the built web image: starts it the way compose does (read-only,
# no capabilities, no new privileges) with no api behind it, then checks
# headers, caching, the single-page fallback, and that only safe methods work.
# Nothing real is involved. /api answers 502 here because there is no api.
#
# Usage: web-smoke.sh <image> [host port]
set -uo pipefail

IMAGE="${1:?usage: web-smoke.sh <image> [port]}"
PORT="${2:-18080}"
NAME="pfd-web-smoke-$$"
failures=0
checks=0

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1; }
trap cleanup EXIT

docker run -d --name "$NAME" --read-only --tmpfs /tmp --cap-drop ALL \
  --security-opt no-new-privileges:true -p "127.0.0.1:$PORT:8080" "$IMAGE" >/dev/null || {
  echo "::error::could not start $IMAGE"
  exit 1
}

for _ in $(seq 1 30); do
  curl -fsS -o /dev/null "http://127.0.0.1:$PORT/" 2>/dev/null && break
  sleep 1
done

URL="http://127.0.0.1:$PORT"
# check <name> <want> <got>
check() {
  checks=$((checks + 1))
  if [ "$2" != "$3" ]; then
    failures=$((failures + 1))
    echo "::error::$1: expected '$2', got '$3'"
  fi
}
# header <path> <name> -> the value, lower-cased header name, CR removed
header() { curl -s -o /dev/null -D - "$URL$1" | tr -d '\r' | awk -v h="$(tr '[:upper:]' '[:lower:]' <<<"$2"):" 'tolower($1)==h { sub(/^[^:]*: */, ""); print; exit }'; }
status() { curl -s -o /dev/null -w '%{http_code}' "${@:2}" "$URL$1"; }

check 'GET / is 200' 200 "$(status /)"
check 'index.html is never cached' 'no-cache' "$(header / Cache-Control)"
check 'a deep link falls back to the app' 200 "$(status /holdings/some-page)"
check 'the fallback is the index page' 'no-cache' "$(header /holdings/some-page Cache-Control)"

asset="$(curl -s "$URL/" | grep -oE '/assets/[A-Za-z0-9._-]+\.js' | head -n 1)"
check 'the page links a hashed asset' yes "$([ -n "$asset" ] && echo yes || echo no)"
check 'hashed assets are cached for a year' 'public, max-age=31536000, immutable' "$(header "${asset:-/assets/none.js}" Cache-Control)"
check 'a missing asset is 404, not the app' 404 "$(status /assets/missing-file.js)"

for path in / /assets/x /api/health; do
  check "nosniff on $path" nosniff "$(header "$path" X-Content-Type-Options)"
  check "referrer policy on $path" no-referrer "$(header "$path" Referrer-Policy)"
  check "frame denial on $path" DENY "$(header "$path" X-Frame-Options)"
done
csp="$(header / Content-Security-Policy)"
check 'CSP forbids framing' yes "$([[ "$csp" == *"frame-ancestors 'none'"* ]] && echo yes || echo no)"
check "CSP defaults to 'none'" yes "$([[ "$csp" == "default-src 'none'"* ]] && echo yes || echo no)"
check 'CSP allows no unsafe sources' no "$([[ "$csp" == *unsafe* || "$csp" == *http* || "$csp" == *'*'* ]] && echo yes || echo no)"

check 'POST is refused' 405 "$(status / -X POST -d x=1)"
check 'DELETE is refused' 405 "$(status /api/x -X DELETE)"
check 'dotfiles are not served' 404 "$(status /.env)"
check 'the API path is proxied (502 with no api behind it)' 502 "$(status /api/health)"
check 'API responses are never cached' no-store "$(header /api/health Cache-Control)"
check 'the server does not announce its version' no "$(header / Server | grep -Eq '[0-9]\.[0-9]' && echo yes || echo no)"

if [ "$failures" -ne 0 ]; then
  docker logs "$NAME" 2>&1 | tail -n 20
  echo "$failures of $checks web smoke checks failed."
  exit 1
fi
echo "$checks of $checks web smoke checks passed."
