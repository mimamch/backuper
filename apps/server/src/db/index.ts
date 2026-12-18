import fs from "node:fs";
import path from "node:path";
import SQLite from "better-sqlite3";
import { Kysely, PostgresDialect, SqliteDialect } from "kysely";
import { Migrator } from "kysely/migration";
import pg from "pg";
import type { PlanType } from "../backup/handlers.ts";
import { env } from "../env.ts";
import { migrations } from "./migrations.ts";

export type BackupStatus = "running" | "success" | "failed";
export type LogLevel = "info" | "warn" | "error";

export interface DB {
  users: { id: string; email: string; name: string; password_hash: string; created_at: string };
  auth_sessions: { id: string; user_id: string; expires_at: string };
  storages: {
    id: string;
    name: string;
    endpoint: string; // "" = AWS S3 in `region`
    region: string;
    bucket: string;
    access_key: string;
    secret_key: string;
    prefix: string; // folder inside the bucket, e.g. "backuper/"
    created_at: string;
  };
  plans: {
    id: string;
    name: string;
    type: PlanType;
    config: string; // JSON, shape depends on type (see backup/handlers.ts)
    schedule: string; // cron expression
    max_backups: number;
    storage_id: string;
    active: number;
    created_at: string;
  };
  backups: {
    id: string;
    plan_id: string;
    storage_id: string; // where this file went, even if the plan later moves to another storage
    status: BackupStatus;
    trigger: "schedule" | "manual" | "import";
    key: string | null; // object key in the storage
    size: number | null; // bytes
    error: string | null;
    started_at: string;
    finished_at: string | null;
  };
  // audit log: what the server did (runs, retention, startup) and who changed what
  logs: {
    id: string;
    level: LogLevel;
    scope: string; // "backup", "system", "auth", "plan", "storage"
    message: string;
    actor: string | null; // user email, null = the server itself
    created_at: string;
  };
}

export const openSqlite = () => {
  const file = new SQLite(path.join(env.DATA_DIR, "database.db"));
  file.pragma("journal_mode = WAL");
  file.pragma("foreign_keys = ON");
  return file;
};

// bigint (backup size) and sum() come back from pg as strings; bytes fit a JS number
pg.types.setTypeParser(pg.types.builtins.INT8, Number);
pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);

fs.mkdirSync(env.DATA_DIR, { recursive: true }); // also holds temp files while a backup runs
const kysely = new Kysely<DB>({
  dialect: env.DATABASE_URL
    ? new PostgresDialect({ pool: new pg.Pool({ connectionString: env.DATABASE_URL }) })
    : new SqliteDialect({ database: openSqlite() }),
});
// Postgres only: every query and migration goes to this schema (created if missing). Always explicit:
// Kysely's migrator otherwise finds kysely_migration in another schema of the same database and breaks.
const schema = env.DATABASE_URL ? env.DATABASE_SCHEMA : undefined;
export const db = schema ? kysely.withSchema(schema) : kysely;

export const runMigrations = async (target: Kysely<any>, migrationTableSchema: string | undefined) => {
  const { error, results } = await new Migrator({
    db: target,
    provider: { getMigrations: async () => migrations },
    migrationTableSchema,
  }).migrateToLatest();
  for (const r of results ?? []) console.log(`[db] migration ${r.migrationName}: ${r.status}`);
  if (error) throw error;
};
export const migrate = () => runMigrations(db, schema);

export const now = () => new Date().toISOString();
