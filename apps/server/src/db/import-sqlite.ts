// Switching to Postgres: the SQLite database in DATA_DIR is copied once into an empty Postgres database.
// The SQLite file is kept (only brought up to the latest migration), so removing DATABASE_URL goes back to it.
import fs from "node:fs";
import path from "node:path";
import { Kysely, SqliteDialect } from "kysely";
import { env } from "../env.ts";
import { log } from "../log.ts";
import { db, openSqlite, runMigrations, type DB } from "./index.ts";

// parents before children, for the foreign keys
const TABLES = ["users", "auth_sessions", "storages", "plans", "backups", "logs"] as const;
const CHUNK = 500; // rows per insert: Postgres allows 65535 parameters per query

export const importSqlite = async () => {
  if (!env.DATABASE_URL || !fs.existsSync(path.join(env.DATA_DIR, "database.db"))) return;
  const used =
    (await db.selectFrom("users").select("id").limit(1).executeTakeFirst()) ??
    (await db.selectFrom("storages").select("id").limit(1).executeTakeFirst());
  if (used) return; // Postgres already has data

  const sqlite = new Kysely<DB>({ dialect: new SqliteDialect({ database: openSqlite() }) });
  try {
    await runMigrations(sqlite, undefined); // same columns as Postgres, even if the file is from an older version
    await db.transaction().execute(async (trx) => {
      for (const table of TABLES) {
        const rows = await sqlite.selectFrom(table).selectAll().execute();
        for (let i = 0; i < rows.length; i += CHUNK) await trx.insertInto(table).values(rows.slice(i, i + CHUNK) as never).execute();
        log("info", "system", `Import: ${table}: ${rows.length} row(s) copied from SQLite`);
      }
    });
  } finally {
    await sqlite.destroy();
  }
};
