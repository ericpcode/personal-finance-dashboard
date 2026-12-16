#!/usr/bin/env bash
# Static check (no Docker, no network) that be/Dockerfile takes its Node base
# image from a build argument, and that CI's value for that argument is the
# same image and tag as the default, so the two cannot drift apart.
#
# Usage: dockerfile-check.sh [Dockerfile] [workflow]
#   defaults: be/Dockerfile and .github/workflows/ci.yml
# Exits 1, with one ::error:: line per problem, if any rule is broken:
#   1. the first instruction is "ARG NODE_IMAGE=<default image>"
#   2. every FROM is "FROM ${NODE_IMAGE} ..." (none names an image directly)
#   3. the workflow passes exactly one "--build-arg NODE_IMAGE=<image>" and
#      its name and tag (the part after the last "/") equal the default's

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DOCKERFILE="${1:-$HERE/../../be/Dockerfile}"
WORKFLOW="${2:-$HERE/../workflows/ci.yml}"

problems=0
problem() {
  echo "::error::$1"
  problems=$((problems + 1))
}

# Instructions only: no comments, no blank lines.
instructions="$(grep -Ev '^[[:space:]]*(#|$)' "$DOCKERFILE")"

# Rule 1: the first instruction declares the argument and its default.
first="$(head -n 1 <<<"$instructions")"
default=""
if [[ "$first" =~ ^ARG[[:space:]]+NODE_IMAGE=([^[:space:]]+)$ ]]; then
  default="${BASH_REMATCH[1]}"
else
  problem "the first instruction of the Dockerfile must be ARG NODE_IMAGE=<default image>, found: ${first:-nothing}"
fi

# Rule 2: every stage starts from the argument.
froms="$(grep -E '^FROM[[:space:]]' <<<"$instructions")"
[ -n "$froms" ] || problem "the Dockerfile has no FROM line"
while IFS= read -r line; do
  [ -n "$line" ] || continue
  [[ "$line" =~ ^FROM[[:space:]]+\$\{NODE_IMAGE\}([[:space:]]|$) ]] ||
    problem "every FROM must use \${NODE_IMAGE}, found: $line"
done <<<"$froms"

# Rule 3: the workflow's value is the same image and tag as the default.
args="$(grep -Ev '^[[:space:]]*#' "$WORKFLOW" | grep -oE -- '--build-arg[[:space:]]+NODE_IMAGE=[^[:space:]]+')"
if [ -z "$args" ] || [ "$(wc -l <<<"$args")" -ne 1 ]; then
  problem "the workflow must pass --build-arg NODE_IMAGE=<image> exactly once"
elif [ -n "$default" ]; then
  value="${args##*NODE_IMAGE=}"
  if [ "${value##*/}" != "${default##*/}" ]; then
    problem "CI's NODE_IMAGE (${value##*/}) must be the same image and tag as the Dockerfile default (${default##*/})"
  fi
fi

if [ "$problems" -ne 0 ]; then
  exit 1
fi
echo "Dockerfile check passed: default ${default}, CI uses ${value}."
