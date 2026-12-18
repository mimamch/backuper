FROM node:24-slim AS base
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/

# production dependencies of the server only
FROM base AS deps
# build tools only matter if better-sqlite3 has no prebuilt binary for this platform
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
RUN pnpm install --frozen-lockfile --prod --filter server

# build the dashboard
FROM base AS web
RUN pnpm install --frozen-lockfile --filter web
COPY apps/web apps/web
COPY apps/server/src apps/server/src
RUN pnpm --filter web build

FROM node:24-slim
# Dump tools: pg_dump / psql from the official PostgreSQL repo, so dumps of newer servers work;
# mysqldump (MariaDB client, also dumps MySQL); redis-cli; mongodump from MongoDB's own builds;
# unzip, to restore from the dashboard
# (no Debian arm64 build: the Ubuntu 22.04 one runs on bookworm)
ARG MONGO_TOOLS=100.20.1
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates gnupg \
  && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/keyrings/postgresql.gpg \
  && echo "deb [signed-by=/usr/share/keyrings/postgresql.gpg] http://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
  && case "$(dpkg --print-architecture)" in arm64) mongo=ubuntu2204-arm64 ;; *) mongo=debian12-x86_64 ;; esac \
  && curl -fsSL -o /tmp/mongo-tools.deb "https://fastdl.mongodb.org/tools/db/mongodb-database-tools-$mongo-$MONGO_TOOLS.deb" \
  && apt-get update && apt-get install -y --no-install-recommends postgresql-client default-mysql-client redis-tools unzip /tmp/mongo-tools.deb \
  && rm /tmp/mongo-tools.deb && apt-get purge -y curl gnupg && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/server/node_modules ./apps/server/node_modules
COPY apps/server/package.json apps/server/
COPY apps/server/src apps/server/src
COPY --from=web /app/apps/web/dist ./apps/web/dist
EXPOSE 5555
CMD ["node", "apps/server/src/index.ts"]
