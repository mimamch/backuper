import fs from "node:fs";
import path from "node:path";
import SQLite from "better-sqlite3";
import { Kysely, SqliteDialect } from "kysely";
import { Migrator } from "kysely/migration";
import { env } from "../env.ts";
import { migrations } from "./migrations.ts";

export type PlanType = "postgresql" | "dir";
export type BackupStatus = "running" | "success" | "failed";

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
}

// ponytail: SQLite only; add a PostgresDialect behind DATABASE_URL (like wa-gateway) if someone needs it
fs.mkdirSync(env.DATA_DIR, { recursive: true });
const sqlite = new SQLite(path.join(env.DATA_DIR, "database.db"));
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");

export const db = new Kysely<DB>({ dialect: new SqliteDialect({ database: sqlite }) });

export const migrate = async () => {
  const { error, results } = await new Migrator({
    db,
    provider: { getMigrations: async () => migrations },
  }).migrateToLatest();
  for (const r of results ?? []) console.log(`[db] migration ${r.migrationName}: ${r.status}`);
  if (error) throw error;
};

export const now = () => new Date().toISOString();
