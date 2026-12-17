# Build context is fe/ only: docker build -t pfd-web fe

# The base images. Every stage must use one of them. The Node default is the
# official image on Docker Hub; the nginx default is NGINX's own image on
# Amazon's public registry, which CI also uses (see docs/CI.md). CI passes
# NODE_IMAGE from the same registry to avoid Docker Hub's rate limit.
ARG NODE_IMAGE=node:26-slim
ARG NGINX_IMAGE=public.ecr.aws/nginx/nginx-unprivileged:stable-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
# No VITE_API_BASE_URL: the app calls /api on its own origin. The CSP header
# file is written from the same policy as the <meta> tag.
RUN npm run build \
 && node scripts/writeCspHeader.ts /app/csp.conf

FROM ${NGINX_IMAGE} AS web
# The base image's own default site is replaced by ours.
COPY --from=build /app/dist /usr/share/nginx/html
COPY --from=build /app/csp.conf /etc/nginx/csp.conf
COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY nginx/security-headers.conf /etc/nginx/security-headers.conf
# The image already runs as the unprivileged nginx user (uid 101).
EXPOSE 8080
