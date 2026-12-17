#!/usr/bin/env bash
# Fails if a deployment file has Windows (CRLF) line endings or .gitattributes
# lacks the LF rules. A shell script, Dockerfile, nginx config, or systemd unit
# with a carriage return breaks inside Linux containers ("bad interpreter",
# "unknown directive"), and Windows checkouts are where it would sneak in.
#
# Usage: lf-check.sh [repo root]   (default: the repository this script is in)
set -uo pipefail

ROOT="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
problems=0
problem() {
  echo "::error::$1"
  problems=$((problems + 1))
}

# Rules in .gitattributes (so a Windows checkout writes LF, whatever autocrlf says).
if [ -f "$ROOT/.gitattributes" ]; then
  for pattern in '*.sh' '*.conf' '*.json' '*.yml' '*.ps1' '*.service' '*.timer' 'Dockerfile*'; do
    grep -Eq "^$(sed 's/[.*]/\\&/g' <<<"$pattern")[[:space:]]+.*eol=lf" "$ROOT/.gitattributes" ||
      problem ".gitattributes needs an explicit rule: $pattern text eol=lf"
  done
else
  problem ".gitattributes is missing"
fi

# The files themselves.
while IFS= read -r -d '' file; do
  # tr, not grep: some grep builds (Git for Windows) hide the CR from patterns.
  if [ "$(tr -cd '\r' <"$file" | wc -c)" -gt 0 ]; then
    problem "${file#"$ROOT"/} has CRLF line endings; it must use LF"
  fi
done < <(
  {
    for dir in deploy be/docker fe/nginx .github/scripts; do
      [ -d "$ROOT/$dir" ] && find "$ROOT/$dir" -type f -print0
    done
    for f in be/Dockerfile fe/Dockerfile docker-compose.yml; do
      [ -f "$ROOT/$f" ] && printf '%s\0' "$ROOT/$f"
    done
  }
)

[ "$problems" -eq 0 ] || exit 1
echo "LF check passed."
