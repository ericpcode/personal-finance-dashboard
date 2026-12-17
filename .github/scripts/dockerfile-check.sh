#!/usr/bin/env bash
# Static check (no Docker, no network) that a Dockerfile takes its base images
# from build arguments, and that CI's values for those arguments are the same
# images and tags as the defaults (so the two cannot drift apart) and come from
# Amazon's public registry (so CI never pulls from Docker Hub).
#
# Usage: dockerfile-check.sh [Dockerfile] [workflow]
#   defaults: be/Dockerfile and .github/workflows/ci.yml
# Exits 1, with one ::error:: line per problem, if any rule is broken:
#   1. the first instruction is "ARG NODE_IMAGE=<default image>"; any other
#      base image argument (for example NGINX_IMAGE) is declared the same way,
#      before the first FROM
#   2. every FROM is "FROM ${NODE_IMAGE} ..." or uses another declared
#      argument (none names an image directly)
#   3. the workflow passes "--build-arg <ARG>=<image>" for every declared
#      argument, and each value's name and tag (the part after the last "/")
#      equal the default's
#   4. every value the workflow passes starts with public.ecr.aws/
#   5. the workflow never mentions tailscale (its image is not on that
#      registry and stays out of CI)
#   6. the Dockerfile downloads nothing, with ONE exception: the pinned
#      rclone release from downloads.rclone.org. That download is allowed only
#      over https, from a versioned URL (never a "current" alias), with
#      "ARG RCLONE_VERSION=<x.y.z>", a 64-hex SHA256 pinned for each of
#      RCLONE_SHA256_AMD64 and RCLONE_SHA256_ARM64, and a "sha256sum -c" in
#      the Dockerfile. ADD with a URL is never allowed. Any other host fails.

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

# Rule 1: the first instruction declares NODE_IMAGE and its default.
first="$(head -n 1 <<<"$instructions")"
declare -A defaults=()
if [[ "$first" =~ ^ARG[[:space:]]+NODE_IMAGE=([^[:space:]]+)$ ]]; then
  defaults[NODE_IMAGE]="${BASH_REMATCH[1]}"
else
  problem "the first instruction of the Dockerfile must be ARG NODE_IMAGE=<default image>, found: ${first:-nothing}"
fi
# Other base image arguments: ARG lines before the first FROM.
while IFS= read -r line; do
  [[ "$line" =~ ^FROM[[:space:]] ]] && break
  if [[ "$line" =~ ^ARG[[:space:]]+([A-Z][A-Z0-9_]*_IMAGE)=([^[:space:]]+)$ ]]; then
    defaults[${BASH_REMATCH[1]}]="${BASH_REMATCH[2]}"
  fi
done <<<"$instructions"

# Rule 2: every stage starts from a declared argument.
froms="$(grep -E '^FROM[[:space:]]' <<<"$instructions")"
[ -n "$froms" ] || problem "the Dockerfile has no FROM line"
while IFS= read -r line; do
  [ -n "$line" ] || continue
  if [[ "$line" =~ ^FROM[[:space:]]+\$\{([A-Z0-9_]+)\}([[:space:]]|$) ]] && [ -n "${defaults[${BASH_REMATCH[1]}]:-}" ]; then
    continue
  fi
  problem "every FROM must use \${NODE_IMAGE} (or another ARG declared before the first FROM), found: $line"
done <<<"$froms"

# Rules 3 and 4: the workflow's values.
code="$(grep -Ev '^[[:space:]]*#' "$WORKFLOW")"
shown=""
shown_node=""
for arg in NODE_IMAGE "${!defaults[@]}"; do
  [ "$arg" = NODE_IMAGE ] && [ -n "$shown_node" ] && continue
  [ "$arg" = NODE_IMAGE ] && shown_node=1
  default="${defaults[$arg]:-}"
  values="$(grep -oE -- "--build-arg[[:space:]]+${arg}=[^[:space:]]+" <<<"$code" | sed -E "s/^.*${arg}=//")"
  if [ -z "$values" ]; then
    problem "the workflow must pass --build-arg ${arg}=<image> at least once"
    continue
  fi
  while IFS= read -r value; do
    if [ -n "$default" ] && [ "${value##*/}" != "${default##*/}" ]; then
      problem "CI's ${arg} (${value##*/}) must be the same image and tag as the Dockerfile default (${default##*/})"
    fi
    case "$value" in
      public.ecr.aws/*) ;;
      *) problem "CI's ${arg} must come from public.ecr.aws, found: ${value}" ;;
    esac
    shown="$value"
  done <<<"$values"
done

# Rule 5: the Tailscale image never goes through CI.
if grep -qi 'tailscale' <<<"$code"; then
  problem "the workflow must not mention tailscale: its image is not pulled in CI"
fi

# Rule 6: downloads. Everything else in the build comes from a registry
# (base images) or apt; the one exception is named here and nowhere else.
ALLOWED_HOST="downloads.rclone.org"
if grep -Eq '^ADD[[:space:]]+(--[^[:space:]]+[[:space:]]+)*https?://' <<<"$instructions"; then
  problem "ADD with a URL is not allowed (it fetches without a checksum)"
fi
urls="$(grep -oE "https?://[^[:space:]\"'\\)]+" <<<"$instructions" | sort -u)"
allowed_used=0
while IFS= read -r url; do
  [ -n "$url" ] || continue
  rest="${url#*://}"
  host="${rest%%/*}"
  if [ "$host" != "$ALLOWED_HOST" ]; then
    problem "the Dockerfile downloads from ${host}; only ${ALLOWED_HOST} (pinned, with a SHA256) is allowed"
    continue
  fi
  allowed_used=1
  [[ "$url" == https://* ]] || problem "the ${ALLOWED_HOST} download must use https"
  if [[ "$url" == *current* ]] || [[ "$url" != *'${RCLONE_VERSION}'* && ! "$url" =~ /v[0-9]+\.[0-9]+\.[0-9]+/ ]]; then
    problem "the ${ALLOWED_HOST} download must use a pinned version (\${RCLONE_VERSION}), not a moving alias"
  fi
done <<<"$urls"
if [ "$allowed_used" -eq 1 ]; then
  grep -Eq '^ARG[[:space:]]+RCLONE_VERSION=[0-9]+\.[0-9]+\.[0-9]+$' <<<"$instructions" ||
    problem "the rclone download needs ARG RCLONE_VERSION=<x.y.z>"
  for arch in AMD64 ARM64; do
    grep -Eq "^ARG[[:space:]]+RCLONE_SHA256_${arch}=[0-9a-f]{64}$" <<<"$instructions" ||
      problem "the rclone download needs ARG RCLONE_SHA256_${arch}=<64 lower-case hex digits>"
  done
  grep -Eq 'sha256sum[[:space:]]+(-c|--check)' <<<"$instructions" ||
    problem "the rclone download must be checked with sha256sum -c"
fi

if [ "$problems" -ne 0 ]; then
  exit 1
fi
echo "Dockerfile check passed: ${DOCKERFILE##*/}, CI uses ${shown}."
