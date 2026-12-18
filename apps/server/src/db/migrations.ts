import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

// Schema builder only, timestamps as ISO-8601 text (same conventions as wa-gateway).
export const migrations: Record<string, Migration> = {
  "001_init": {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable("users")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("email", "text", (c) => c.notNull().unique())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("password_hash", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .execute();

      await db.schema
        .createTable("auth_sessions")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
        .addColumn("expires_at", "text", (c) => c.notNull())
        .execute();

      await db.schema
        .createTable("storages")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("endpoint", "text", (c) => c.notNull())
        .addColumn("region", "text", (c) => c.notNull())
        .addColumn("bucket", "text", (c) => c.notNull())
        .addColumn("access_key", "text", (c) => c.notNull())
        .addColumn("secret_key", "text", (c) => c.notNull())
        .addColumn("prefix", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .execute();

      await db.schema
        .createTable("plans")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("name", "text", (c) => c.notNull().unique())
        .addColumn("type", "text", (c) => c.notNull())
        .addColumn("config", "text", (c) => c.notNull())
        .addColumn("schedule", "text", (c) => c.notNull())
        .addColumn("max_backups", "integer", (c) => c.notNull())
        // restrict: a storage still holding a plan's backups can't silently disappear
        .addColumn("storage_id", "text", (c) => c.notNull().references("storages.id").onDelete("restrict"))
        .addColumn("active", "integer", (c) => c.notNull().defaultTo(1))
        .addColumn("created_at", "text", (c) => c.notNull())
        .execute();

      await db.schema
        .createTable("backups")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("plan_id", "text", (c) => c.notNull().references("plans.id").onDelete("cascade"))
        .addColumn("storage_id", "text", (c) => c.notNull().references("storages.id").onDelete("restrict"))
        .addColumn("status", "text", (c) => c.notNull())
        .addColumn("trigger", "text", (c) => c.notNull())
        .addColumn("key", "text")
        .addColumn("size", "bigint") // int4 in Postgres would cap at 2 GB
        .addColumn("error", "text")
        .addColumn("started_at", "text", (c) => c.notNull())
        .addColumn("finished_at", "text")
        .execute();
      await db.schema.createIndex("backups_by_plan").on("backups").columns(["plan_id", "started_at"]).execute();
      await db.schema.createIndex("backups_recent").on("backups").column("started_at").execute();
    },
  },
  "002_logs": {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable("logs")
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("level", "text", (c) => c.notNull())
        .addColumn("scope", "text", (c) => c.notNull())
        .addColumn("message", "text", (c) => c.notNull())
        .addColumn("actor", "text")
        .addColumn("created_at", "text", (c) => c.notNull())
        .execute();
      await db.schema.createIndex("logs_recent").on("logs").column("created_at").execute();
    },
  },
};
