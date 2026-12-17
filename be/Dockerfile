# Build context is be/ only: docker build -t pfd-be be
# Targets: api (the default, the last stage) and jobs (--target jobs).

# The Node base image. The default is the official image on Docker Hub. CI
# passes --build-arg NODE_IMAGE=<same image on another registry> to avoid
# Docker Hub's rate limit (see docs/CI.md). Every stage must use it.
ARG NODE_IMAGE=node:26-slim

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev && npm cache clean --force

# rclone, for the offsite backup copies. The official release zip from
# downloads.rclone.org, pinned to a version and checked against a SHA256 that
# is pinned here: the build fails if the download is not byte-for-byte the
# release that was reviewed. This is the one download in the build that is not
# a base image or an apt package (.github/scripts/dockerfile-check.sh allows
# exactly this host, and only with these pins). To upgrade, change the version
# and both checksums together, from that release's SHA256SUMS file.
FROM ${NODE_IMAGE} AS rclone
ARG RCLONE_VERSION=1.76.1
ARG RCLONE_SHA256_AMD64=76e009a1d5d9325eeec3f9e0f6140c48f7b06a8cc66cec4d8ce8f1024ffa6c31
ARG RCLONE_SHA256_ARM64=3eef4b7ed3f71f9d8c37ab63939caafb35f61441819bb91c53b4ce5c1181c698
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl unzip \
 && arch="$(dpkg --print-architecture)" \
 && case "$arch" in \
      amd64) sha="$RCLONE_SHA256_AMD64" ;; \
      arm64) sha="$RCLONE_SHA256_ARM64" ;; \
      *) echo "rclone: unsupported architecture $arch" >&2; exit 1 ;; \
    esac \
 && zip="rclone-v${RCLONE_VERSION}-linux-${arch}.zip" \
 && curl -fsSL --retry 3 -o "/tmp/$zip" "https://downloads.rclone.org/v${RCLONE_VERSION}/$zip" \
 && echo "$sha  /tmp/$zip" | sha256sum -c - \
 && unzip -j "/tmp/$zip" "rclone-v${RCLONE_VERSION}-linux-${arch}/rclone" -d /out \
 && chmod 0755 /out/rclone

# The scheduled jobs (compose service "jobs"): the same compiled code, plus
# pg_dump, which backup:db runs directly (PG_DUMP_MODE=local) because the
# container has no Docker. Build it with --target jobs. It must come before
# the api stage, which stays last so a plain "docker build" still builds it.
FROM ${NODE_IMAGE} AS jobs
# pg_dump must be at least as new as the Neon server (set PG_MAJOR to its
# major version). Debian's own repository only has an older client, so the
# Postgres project's apt repository is added with the script and signing key
# that Debian's postgresql-common package ships.
ARG PG_MAJOR=18
ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates postgresql-common \
 && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
 && apt-get install -y --no-install-recommends "postgresql-client-${PG_MAJOR}" \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir /backups && chown node:node /backups
# /rclone holds rclone's config (its login token). It is a volume in compose,
# empty in the image: the config is never baked in.
RUN mkdir /rclone && chown node:node /rclone
COPY --from=rclone /out/rclone /usr/local/bin/rclone
ENV NODE_ENV=production \
    PG_DUMP_MODE=local \
    BACKUP_DIR=/backups \
    OFFSITE_RCLONE_CONFIG=/rclone/rclone.conf
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node migrations ./dist/migrations
COPY --chown=node:node package.json ./
COPY --chmod=0555 docker/jobs-entrypoint.sh /usr/local/bin/jobs-entrypoint
USER node
ENTRYPOINT ["/usr/local/bin/jobs-entrypoint"]

FROM ${NODE_IMAGE} AS api
ENV NODE_ENV=production
# A container must listen on all interfaces; API_TOKEN is required in production.
ENV HOST=0.0.0.0
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
# Only the migration list (meta/_journal.json) is read, at startup, to say if
# the database is behind. The image never runs migrations. The compiled code
# looks for it two folders above its own (dist/src/db -> dist/migrations).
COPY --chown=node:node migrations ./dist/migrations
COPY --chown=node:node package.json ./
USER node
EXPOSE 3000
CMD ["node", "dist/src/index.js"]
