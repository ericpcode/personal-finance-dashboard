#!/usr/bin/env bash
# Tests for lf-check.sh on small temporary trees. Run: bash .github/scripts/lf-check.test.sh
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/lf-check.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
failures=0; checks=0

GOOD_ATTRS='* text=auto eol=lf
*.sh text eol=lf
*.conf text eol=lf
*.json text eol=lf
*.yml text eol=lf
*.ps1 text eol=lf
*.service text eol=lf
*.timer text eol=lf
Dockerfile* text eol=lf'

# tree <attributes text> -> a fresh tree with one LF file in each place
tree() {
  rm -rf "$WORK/t"; mkdir -p "$WORK/t/deploy/linux" "$WORK/t/be/docker" "$WORK/t/fe/nginx" "$WORK/t/.github/scripts"
  printf '%s\n' "$1" >"$WORK/t/.gitattributes"
  printf 'a\nb\n' >"$WORK/t/deploy/docker-compose.yml"
  printf 'a\n' >"$WORK/t/deploy/linux/x.timer"
  printf 'a\n' >"$WORK/t/be/docker/e.sh"
  printf 'a\n' >"$WORK/t/fe/nginx/nginx.conf"
  printf 'a\n' >"$WORK/t/be/Dockerfile"
}
expect() { # name want(pass|fail) needle
  local out code; out="$(bash "$SCRIPT" "$WORK/t" 2>&1)"; code=$?; checks=$((checks + 1))
  if [ "$2" = pass ] && [ "$code" -ne 0 ]; then failures=$((failures + 1)); echo "FAIL: $1: $out"
  elif [ "$2" = fail ] && [ "$code" -ne 1 ]; then failures=$((failures + 1)); echo "FAIL: $1: exit $code"
  elif [ -n "${3:-}" ] && [[ "$out" != *"$3"* ]]; then failures=$((failures + 1)); echo "FAIL: $1: lacks '$3': $out"; fi
}

tree "$GOOD_ATTRS"; expect 'a clean tree passes' pass
for f in deploy/docker-compose.yml deploy/linux/x.timer be/docker/e.sh fe/nginx/nginx.conf be/Dockerfile; do
  tree "$GOOD_ATTRS"; printf 'a\r\nb\r\n' >"$WORK/t/$f"; expect "CRLF in $f" fail "$f has CRLF"
done
tree "$GOOD_ATTRS"; printf 'a\r\n' >"$WORK/t/deploy/new.ps1"; expect 'CRLF in a new file' fail 'new.ps1'
tree "$GOOD_ATTRS"; printf 'a\rb\n' >"$WORK/t/.github/scripts/s.sh"; expect 'a lone CR' fail 's.sh'
for p in '*.sh' '*.conf' '*.json' '*.yml' '*.ps1' '*.service' '*.timer' 'Dockerfile*'; do
  tree "$(grep -vF -- "$p text" <<<"$GOOD_ATTRS")"; expect "missing rule $p" fail "$p"
done
tree '* text=auto eol=lf'; expect 'only the catch-all rule is not enough' fail 'explicit rule'
tree "$GOOD_ATTRS"; rm "$WORK/t/.gitattributes"; expect 'no .gitattributes' fail 'missing'
tree "$GOOD_ATTRS"; out="$(bash "$SCRIPT" 2>&1)"; checks=$((checks + 1))
echo "$out" | grep -q 'LF check passed\|::error::' || { failures=$((failures + 1)); echo "FAIL: default root did not run: $out"; }

echo "$((checks - failures)) of $checks checks passed."
[ "$failures" -eq 0 ]
