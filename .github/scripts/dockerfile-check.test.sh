#!/usr/bin/env bash
# Tests for dockerfile-check.sh, using small temporary Dockerfiles and
# workflows (no Docker, no network). Also checks the real be/Dockerfile and
# ci.yml. Run: bash .github/scripts/dockerfile-check.test.sh

set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/dockerfile-check.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

failures=0
checks=0

# expect <name> <pass|fail> <dockerfile text> <workflow text> [message needle]
expect() {
  local name="$1" want="$2" dockerfile="$3" workflow="$4" needle="${5:-}"
  printf '%s\n' "$dockerfile" >"$WORK/Dockerfile"
  printf '%s\n' "$workflow" >"$WORK/ci.yml"
  local out code
  out="$(bash "$SCRIPT" "$WORK/Dockerfile" "$WORK/ci.yml" 2>&1)"
  code=$?
  checks=$((checks + 1))
  if [ "$want" = pass ] && [ "$code" -ne 0 ]; then
    failures=$((failures + 1)); echo "FAIL: $name: expected a pass, got: $out"
  elif [ "$want" = fail ] && [ "$code" -ne 1 ]; then
    failures=$((failures + 1)); echo "FAIL: $name: expected exit 1, got $code"
  elif [ -n "$needle" ] && [[ "$out" != *"$needle"* ]]; then
    failures=$((failures + 1)); echo "FAIL: $name: output lacks '$needle': $out"
  fi
}

GOOD_DOCKERFILE='# comment

ARG NODE_IMAGE=node:26-slim

FROM ${NODE_IMAGE} AS build
RUN echo FROM node:1
# FROM node:26-slim
FROM ${NODE_IMAGE} AS runtime'
GOOD_WORKFLOW='      - run: >-
          bash script.sh
          --build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:26-slim
          --tag x .'

expect 'a correct pair passes' pass "$GOOD_DOCKERFILE" "$GOOD_WORKFLOW"
expect 'the same image on another ECR path passes' pass "$GOOD_DOCKERFILE" \
  '--build-arg NODE_IMAGE=public.ecr.aws/mirror/node:26-slim'
expect 'comments and RUN text mentioning FROM node are ignored' pass \
  "$GOOD_DOCKERFILE" "$GOOD_WORKFLOW"

# Dockerfile rules
expect 'no ARG' fail 'FROM ${NODE_IMAGE} AS build' "$GOOD_WORKFLOW" \
  'first instruction'
expect 'ARG after a FROM' fail 'FROM ${NODE_IMAGE} AS build
ARG NODE_IMAGE=node:26-slim' "$GOOD_WORKFLOW" 'first instruction'
expect 'ARG with no default' fail 'ARG NODE_IMAGE
FROM ${NODE_IMAGE} AS build' "$GOOD_WORKFLOW" 'first instruction'
expect 'a different ARG name' fail 'ARG BASE=node:26-slim
FROM ${BASE} AS build' "$GOOD_WORKFLOW" 'first instruction'
expect 'one stage names the image directly' fail 'ARG NODE_IMAGE=node:26-slim
FROM ${NODE_IMAGE} AS build
FROM node:26-slim AS runtime' "$GOOD_WORKFLOW" 'every FROM must use'
expect 'a stage built on another image' fail 'ARG NODE_IMAGE=node:26-slim
FROM ${NODE_IMAGE} AS build
FROM alpine:3 AS runtime' "$GOOD_WORKFLOW" 'every FROM must use'
expect 'no FROM at all' fail 'ARG NODE_IMAGE=node:26-slim' "$GOOD_WORKFLOW" \
  'no FROM line'
expect 'an empty Dockerfile' fail '' "$GOOD_WORKFLOW" 'first instruction'

# Workflow rules
expect 'workflow has no build arg' fail "$GOOD_DOCKERFILE" \
  '      - run: docker build .' 'at least once'
expect 'the build arg is only in a comment' fail "$GOOD_DOCKERFILE" \
  '      # --build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:26-slim' \
  'at least once'
expect 'several builds that all match' pass "$GOOD_DOCKERFILE" \
  "$GOOD_WORKFLOW
--build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:26-slim"
expect 'one of several values drifted' fail "$GOOD_DOCKERFILE" \
  "$GOOD_WORKFLOW
--build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:27-slim" 'same image and tag'
expect 'a value from Docker Hub' fail "$GOOD_DOCKERFILE" \
  '--build-arg NODE_IMAGE=node:26-slim' 'public.ecr.aws'
expect 'a value from another registry' fail "$GOOD_DOCKERFILE" \
  '--build-arg NODE_IMAGE=registry.example.com/mirror/node:26-slim' 'public.ecr.aws'
expect 'the workflow mentions tailscale' fail "$GOOD_DOCKERFILE" \
  "$GOOD_WORKFLOW
      - run: docker pull ghcr.io/tailscale/tailscale:stable" 'tailscale'
expect 'tailscale only in a comment' pass "$GOOD_DOCKERFILE" \
  "$GOOD_WORKFLOW
      # the tailscale image is not pulled here"
expect 'the tag drifted' fail "$GOOD_DOCKERFILE" \
  '--build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:27-slim' \
  'same image and tag'
expect 'the image name drifted' fail "$GOOD_DOCKERFILE" \
  '--build-arg NODE_IMAGE=public.ecr.aws/docker/library/alpine:26-slim' \
  'same image and tag'
expect 'the default changed but CI did not' fail 'ARG NODE_IMAGE=node:27-slim
FROM ${NODE_IMAGE} AS build' "$GOOD_WORKFLOW" 'same image and tag'

# A second base image argument (the web image)
WEB_DOCKERFILE='ARG NODE_IMAGE=node:26-slim
ARG NGINX_IMAGE=public.ecr.aws/nginx/nginx-unprivileged:stable-alpine

FROM ${NODE_IMAGE} AS build
FROM ${NGINX_IMAGE} AS web'
WEB_WORKFLOW="$GOOD_WORKFLOW
          --build-arg NGINX_IMAGE=public.ecr.aws/nginx/nginx-unprivileged:stable-alpine"
expect 'both arguments, both passed' pass "$WEB_DOCKERFILE" "$WEB_WORKFLOW"
expect 'the second argument is not passed' fail "$WEB_DOCKERFILE" "$GOOD_WORKFLOW" \
  'NGINX_IMAGE=<image> at least once'
expect 'the second argument drifted' fail "$WEB_DOCKERFILE" \
  "$GOOD_WORKFLOW
--build-arg NGINX_IMAGE=public.ecr.aws/nginx/nginx-unprivileged:mainline" 'same image and tag'
expect 'the second argument from Docker Hub' fail "$WEB_DOCKERFILE" \
  "$GOOD_WORKFLOW
--build-arg NGINX_IMAGE=nginxinc/nginx-unprivileged:stable-alpine" 'public.ecr.aws'
expect 'a FROM using an undeclared argument' fail 'ARG NODE_IMAGE=node:26-slim
FROM ${NODE_IMAGE} AS build
FROM ${NGINX_IMAGE} AS web' "$GOOD_WORKFLOW" 'every FROM must use'
expect 'a FROM naming the second image directly' fail "ARG NODE_IMAGE=node:26-slim
ARG NGINX_IMAGE=public.ecr.aws/nginx/nginx-unprivileged:stable-alpine
FROM \${NODE_IMAGE} AS build
FROM public.ecr.aws/nginx/nginx-unprivileged:stable-alpine AS web" "$WEB_WORKFLOW" 'every FROM must use'

# Rule 6: downloads. Only the pinned rclone release is allowed.
H64='76e009a1d5d9325eeec3f9e0f6140c48f7b06a8cc66cec4d8ce8f1024ffa6c31'
rclone_block() { # url [sha-amd64] [sha-arm64] [check line]
  local url="$1" amd="${2-$H64}" arm="${3-$H64}" check="${4-sha256sum -c -}"
  printf '%s\n' \
    'ARG RCLONE_VERSION=1.76.1' \
    "${amd:+ARG RCLONE_SHA256_AMD64=$amd}" \
    "${arm:+ARG RCLONE_SHA256_ARM64=$arm}" \
    "RUN curl -fsSL -o /tmp/r.zip \"$url\" \\" \
    " && echo \"x  /tmp/r.zip\" | $check"
}
RURL='https://downloads.rclone.org/v${RCLONE_VERSION}/rclone-v${RCLONE_VERSION}-linux-amd64.zip'
with() { printf '%s\n%s' "$GOOD_DOCKERFILE" "$1"; }

expect 'the pinned rclone download passes' pass "$(with "$(rclone_block "$RURL")")" "$GOOD_WORKFLOW"
expect 'a download from another host' fail \
  "$(with "$(rclone_block 'https://github.com/rclone/rclone/releases/download/v1.76.1/x.zip')")" "$GOOD_WORKFLOW" 'downloads from github.com'
expect 'a Docker Hub registry URL' fail \
  "$(with 'RUN curl -fsSL https://registry-1.docker.io/v2/')" "$GOOD_WORKFLOW" 'registry-1.docker.io'
expect 'a lookalike host' fail \
  "$(with "$(rclone_block 'https://downloads.rclone.org.example.net/v${RCLONE_VERSION}/x.zip')")" "$GOOD_WORKFLOW" 'downloads from downloads.rclone.org.example.net'
expect 'the allowed name only in the path' fail \
  "$(with "$(rclone_block 'https://example.net/downloads.rclone.org/v${RCLONE_VERSION}/x.zip')")" "$GOOD_WORKFLOW" 'downloads from example.net'
expect 'plain http' fail \
  "$(with "$(rclone_block 'http://downloads.rclone.org/v${RCLONE_VERSION}/x.zip')")" "$GOOD_WORKFLOW" 'must use https'
expect 'a moving "current" alias' fail \
  "$(with "$(rclone_block 'https://downloads.rclone.org/rclone-current-linux-amd64.zip')")" "$GOOD_WORKFLOW" 'pinned version'
expect 'an unpinned path with no version at all' fail \
  "$(with "$(rclone_block 'https://downloads.rclone.org/rclone-linux-amd64.zip')")" "$GOOD_WORKFLOW" 'pinned version'
expect 'a literal pinned version in the URL passes' pass \
  "$(with "$(rclone_block 'https://downloads.rclone.org/v1.76.1/rclone-v1.76.1-linux-amd64.zip')")" "$GOOD_WORKFLOW"
expect 'no amd64 checksum' fail "$(with "$(rclone_block "$RURL" '')")" "$GOOD_WORKFLOW" 'RCLONE_SHA256_AMD64'
expect 'no arm64 checksum' fail "$(with "$(rclone_block "$RURL" "$H64" '')")" "$GOOD_WORKFLOW" 'RCLONE_SHA256_ARM64'
expect 'a short checksum' fail "$(with "$(rclone_block "$RURL" "${H64:1}")")" "$GOOD_WORKFLOW" 'RCLONE_SHA256_AMD64'
expect 'an upper-case checksum' fail "$(with "$(rclone_block "$RURL" "${H64^^}")")" "$GOOD_WORKFLOW" 'RCLONE_SHA256_AMD64'
expect 'a checksum with a non-hex digit' fail "$(with "$(rclone_block "$RURL" "${H64/7/z}")")" "$GOOD_WORKFLOW" 'RCLONE_SHA256_AMD64'
expect 'the checksum is pinned but never checked' fail "$(with "$(rclone_block "$RURL" "$H64" "$H64" 'tee /dev/null')")" "$GOOD_WORKFLOW" 'sha256sum -c'
expect 'sha256sum --check is also accepted' pass "$(with "$(rclone_block "$RURL" "$H64" "$H64" 'sha256sum --check -')")" "$GOOD_WORKFLOW"
expect 'no pinned version argument' fail \
  "$(with "$(rclone_block "$RURL" | grep -v 'ARG RCLONE_VERSION')")" "$GOOD_WORKFLOW" 'ARG RCLONE_VERSION'
expect 'a floating version argument' fail \
  "$(with "$(rclone_block "$RURL" | sed 's/RCLONE_VERSION=1.76.1/RCLONE_VERSION=latest/')")" "$GOOD_WORKFLOW" 'ARG RCLONE_VERSION'
expect 'ADD from the allowed host' fail \
  "$(with "$(rclone_block "$RURL")
ADD https://downloads.rclone.org/v1.76.1/x.zip /tmp/")" "$GOOD_WORKFLOW" 'ADD with a URL'
expect 'ADD with a flag and another host' fail \
  "$(with 'ADD --chmod=755 https://example.net/x /usr/bin/x')" "$GOOD_WORKFLOW" 'ADD with a URL'
expect 'the allowed host plus another download' fail \
  "$(with "$(rclone_block "$RURL")
RUN wget https://example.net/tool")" "$GOOD_WORKFLOW" 'downloads from example.net'
expect 'a URL in a comment is not a download' pass \
  "$(with '# see https://example.net/docs')" "$GOOD_WORKFLOW"
expect 'ADD of a local file is fine' pass "$(with 'ADD docker/x.sh /usr/bin/x')" "$GOOD_WORKFLOW"
# The exception does not loosen the other rules.
expect 'the exception does not excuse a bad FROM' fail \
  "$(with "$(rclone_block "$RURL")
FROM alpine:3 AS other")" "$GOOD_WORKFLOW" 'every FROM must use'

# Every problem is reported, one error line each.
printf '%s\n' 'FROM node:26-slim' >"$WORK/Dockerfile"
printf '%s\n' 'nothing' >"$WORK/ci.yml"
out="$(bash "$SCRIPT" "$WORK/Dockerfile" "$WORK/ci.yml" 2>&1)"
checks=$((checks + 1))
if [ "$(grep -c '^::error::' <<<"$out")" -ne 3 ]; then
  failures=$((failures + 1)); echo "FAIL: expected 3 error lines, got: $out"
fi

# The real files, as CI will see them.
for real in be/Dockerfile fe/Dockerfile; do
  out="$(bash "$SCRIPT" "$HERE/../../$real" 2>&1)"
  code=$?
  checks=$((checks + 1))
  if [ "$code" -ne 0 ]; then
    failures=$((failures + 1)); echo "FAIL: the real $real and ci.yml: $out"
  fi
done

echo "$((checks - failures)) of $checks checks passed."
[ "$failures" -eq 0 ]
