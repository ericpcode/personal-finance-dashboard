# Build context is be/ only: docker build -t pfd-be be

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

FROM ${NODE_IMAGE} AS runtime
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
