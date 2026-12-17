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
