# Alpine is pinned: from 3.25 on it no longer ships postgresql16-client (see stage 3).
# Stage 1: Build dependencies
FROM node:24-alpine3.24 AS builder
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
# Install ALL dependencies (including devDependencies needed for build)
RUN npm ci
COPY . .
RUN npx prisma generate
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# Stage 2: Production dependencies
FROM node:24-alpine3.24 AS prod-deps
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
# Install ONLY production dependencies to keep image small
RUN npm ci --omit=dev
COPY prisma ./prisma
RUN npx prisma generate

# Stage 3: Runner
FROM node:24-alpine3.24 AS runner
# Keep dump/restore tools on the same major as the supported database. A newer
# pg_dump may emit settings that PostgreSQL 16 cannot restore.
RUN apk add --no-cache openssl postgresql16-client
WORKDIR /app
ARG APP_VERSION=0.0.0-dev
ARG APP_COMMIT_SHA=unknown
ENV NODE_ENV=production
ENV APP_VERSION=${APP_VERSION}
ENV APP_COMMIT_SHA=${APP_COMMIT_SHA}

LABEL org.opencontainers.image.version=${APP_VERSION}
LABEL org.opencontainers.image.revision=${APP_COMMIT_SHA}

# node:24-alpine already ships an unprivileged "node" user (uid/gid 1000).
# Own the app directory so it (and everything copied into it below) is
RUN mkdir -p /app/private-uploads/signatures /app/public/uploads /app/demo-work && chown -R node:node /app

# Copy necessary files from builder and prod-deps, owned by the unprivileged
# "node" user so the container does not run as root.
COPY --from=builder --chown=node:node /app/.next ./.next
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/next.config.ts ./next.config.ts
COPY --from=builder --chown=node:node /app/scripts/recover-schulamt-account.mjs ./scripts/recover-schulamt-account.mjs
COPY --from=builder --chown=node:node /app/scripts/migrate-private-signatures.mjs ./scripts/migrate-private-signatures.mjs
COPY --from=builder --chown=node:node /app/scripts/demo-seed.mjs ./scripts/demo-seed.mjs
COPY --from=builder --chown=node:node /app/scripts/demo-data.mjs ./scripts/demo-data.mjs
COPY --from=builder --chown=node:node /app/scripts/demo-instance.mjs ./scripts/demo-instance.mjs
COPY --from=builder --chown=node:node /app/scripts/full-backup-format.mjs ./scripts/full-backup-format.mjs
COPY --from=builder --chown=node:node /app/scripts/full-backup-runtime.mjs ./scripts/full-backup-runtime.mjs
COPY --from=builder --chown=node:node /app/scripts/restore-full-backup.mjs ./scripts/restore-full-backup.mjs
COPY --from=builder --chown=node:node /app/scripts/guided-full-backup.mjs ./scripts/guided-full-backup.mjs
COPY --from=builder --chown=node:node /app/scripts/recovery-*.mjs ./scripts/
COPY --from=builder --chown=node:node /app/scripts/setup-instance.mjs ./scripts/setup-instance.mjs
COPY --from=builder --chown=node:node /app/scripts/check-installation.mjs ./scripts/check-installation.mjs
COPY --from=builder --chown=node:node /app/scripts/routing-bbox.mjs ./scripts/routing-bbox.mjs
COPY --from=builder --chown=node:node /app/src/app/icon.png ./scripts/recovery-logo.png
COPY --from=builder --chown=node:node /app/docker-compose.prod.yml ./docker-compose.prod.yml
COPY --from=builder --chown=node:node /app/docker-compose.managed.yml ./docker-compose.managed.yml
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=prod-deps --chown=node:node /app/prisma ./prisma

# Drop root privileges before running the app / migrations.
USER node

EXPOSE 3000
CMD ["sh", "-c", "npx prisma migrate deploy && npm start"]
