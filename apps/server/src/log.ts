// Audit log: console + the `logs` table, shown on the dashboard's Activity page.
import { randomUUID } from "node:crypto";
import { db, now, type LogLevel } from "./db/index.ts";

const KEEP_DAYS = 30;

/** Never throws: a log that can't be saved must not break the work it describes. */
export const log = (level: LogLevel, scope: string, message: string, actor: string | null = null) => {
  const print = level === "error" ? console.error : level === "warn" ? console.warn : console.log;
  print(`[${scope}] ${actor ? `${actor}: ` : ""}${message}`);
  db.insertInto("logs")
    .values({ id: randomUUID(), level, scope, message, actor, created_at: now() })
    .execute()
    .catch((e) => console.error("[log] could not save:", e.message));
};

export const pruneLogs = () =>
  db
    .deleteFrom("logs")
    .where("created_at", "<", new Date(Date.now() - KEEP_DAYS * 864e5).toISOString())
    .execute()
    .catch((e) => console.error("[log] could not prune:", e.message));
