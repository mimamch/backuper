# Backuper

Self-hosted, scheduled backups of PostgreSQL, MySQL/MariaDB, MongoDB and Redis databases and folders to any S3-compatible storage (AWS S3, Cloudflare R2, MinIO, DigitalOcean Spaces, …), managed from a web dashboard.

![Backuper dashboard: backup plans](docs/plans.png)

## Features

- **Dashboard:** create, edit, pause and run backup plans; browse, download and delete backups; restore a PostgreSQL, MySQL or MongoDB backup into any database you type in: it first shows what that database already holds, then restores with a live log and progress. PostgreSQL plans and restores can be limited to some schemas (e.g. `public` on Supabase).
- **Cron schedules** with next-run preview, **retention** per plan (`Keep last N`, older files are deleted from storage).
- **PostgreSQL** (`pg_dump -Fc`), **MySQL/MariaDB** (`mysqldump`), **MongoDB** (`mongodump --archive`, from a connection string, `mongodb+srv://` included), **Redis** (`redis-cli --rdb`) and **folder** backups, zipped and streamed straight to S3 (no full copy on disk for folders).
- **Multiple storages:** each plan picks its bucket; "Test" buttons check credentials before you save.
- **Internal database:** SQLite in `./data` by default, or PostgreSQL via `DATABASE_URL`. Holds plans, storages and the full backup history. No config file to edit.
- The Docker image ships every dump tool: `pg_dump`/`psql` from the official PostgreSQL repo, the MariaDB client (`mysqldump`, also for MySQL), `mongodump` and `redis-cli`.

## Quick start

```yaml
# docker-compose.yaml
services:
  backuper:
    container_name: backuper
    image: mimamch/backuper:latest
    restart: unless-stopped
    ports:
      - "5555:5555"
    environment:
      - TZ=Asia/Jakarta # timezone for cron schedules
    volumes:
      - ./data:/app/data
      # folders to back up (type: Folder plans), e.g.
      # - /path/on/host:/backup/assets:ro
```

```bash
docker compose up -d
```

Open http://localhost:5555, create your account, add a storage, then add a plan.

> Put the dashboard behind HTTPS (a reverse proxy) when it's reachable from the internet: it holds your database passwords and S3 keys.

### Upgrading from v1 (config.yaml)

Mount your old `config.yaml` and `logs/` once:

```yaml
    volumes:
      - ./data:/app/data
      - ./config.yaml:/app/config.yaml
      - ./logs:/app/logs
```

On first start the storage, plans and backup history (needed for retention) are imported into the database. After that the dashboard is the source of truth and both mounts can be removed.

### Switching from SQLite to PostgreSQL

Set `DATABASE_URL` (and optionally `DATABASE_SCHEMA`) and keep the `./data` volume mounted. On the next start, if that PostgreSQL schema is still empty, everything in `data/database.db` (users, storages, plans, backup history) is copied into it once. The SQLite file is left in place: remove `DATABASE_URL` to go back to it (changes made since then stay in PostgreSQL only).

### Forgot your password

```bash
docker compose exec -it backuper node apps/server/src/reset-password.ts
```

## Configuration

| Variable      | Default         | Description                                    |
| ------------- | --------------- | ---------------------------------------------- |
| `PORT`        | `5555`          | HTTP port                                      |
| `DATA_DIR`    | `./data`        | SQLite database and temporary files            |
| `DATABASE_URL` | empty          | `postgres://user:pass@host:5432/db` to store data in PostgreSQL instead of SQLite |
| `DATABASE_SCHEMA` | `public`    | PostgreSQL schema for backuper's tables, created if missing |
| `TZ`          | system          | Timezone for cron schedules                    |
| `CONFIG_FILE` | `./config.yaml` | v1 config, imported once into an empty database |

## Development

Requires Node.js 24 and pnpm.

```bash
pnpm install
pnpm dev        # server on :5555 + dashboard with hot reload on http://localhost:5173
pnpm typecheck
pnpm test
```

- `apps/server`: Hono API, Kysely + SQLite (`src/db`), scheduler and runner (`src/backup`).
- `apps/web`: React + Vite + shadcn/ui dashboard, typed API client from the server's routes.

To add a backup type (MySQL, Redis, …), add a handler in `apps/server/src/backup/handlers.ts` (config schema, `test`, `collect`) and its form fields in `apps/web/src/pages/plans.tsx`.
