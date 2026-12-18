// Upgrading from v1: config.yaml (storage + plans) and logs/backup_<plan>.json (history, needed for retention)
// are imported once, into an empty database. After that the dashboard is the source of truth.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import { env } from "../env.ts";
import { log } from "../log.ts";
import { db, now } from "./index.ts";

const v1 = z.object({
  storage: z.object({
    s3: z.object({
      region: z.string().default("auto"),
      access_key: z.string(),
      secret_key: z.string(),
      endpoint: z.string().default(""),
      bucket: z.string(),
    }),
  }),
  plans: z
    .array(
      z.object({
        name: z.string(),
        active: z.boolean().default(true),
        schedule: z.string(),
        max_backups: z.number(),
        type: z.enum(["dir", "postgresql"]),
        postgresql: z.record(z.string(), z.unknown()).optional(),
        dir: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .default([]),
});

const v1Log = z.array(
  z.object({ timestamp: z.string(), status: z.enum(["success", "failed"]), path: z.string(), size: z.number() }),
);

export const importV1Config = async () => {
  if (!fs.existsSync(env.CONFIG_FILE)) return;
  if (await db.selectFrom("storages").select("id").limit(1).executeTakeFirst()) return; // already set up

  const parsed = v1.safeParse(YAML.parse(fs.readFileSync(env.CONFIG_FILE, "utf8")));
  if (!parsed.success) {
    console.warn(`[import] ${env.CONFIG_FILE} is not a valid v1 config, skipped:`, parsed.error.issues[0]?.message);
    return;
  }
  const { storage, plans } = parsed.data;
  const logsDir = path.join(path.dirname(env.CONFIG_FILE), "logs");

  await db.transaction().execute(async (trx) => {
    const storageId = randomUUID();
    await trx
      .insertInto("storages")
      .values({ id: storageId, name: storage.s3.bucket, ...storage.s3, prefix: "backuper/", created_at: now() })
      .execute();

    for (const p of plans) {
      const planId = randomUUID();
      await trx
        .insertInto("plans")
        .values({
          id: planId,
          name: p.name,
          type: p.type,
          config: JSON.stringify(p[p.type] ?? {}),
          schedule: p.schedule,
          max_backups: p.max_backups,
          storage_id: storageId,
          active: p.active ? 1 : 0,
          created_at: now(),
        })
        .execute();

      const logFile = path.join(logsDir, `backup_${p.name}.json`);
      const logs = fs.existsSync(logFile) ? v1Log.safeParse(JSON.parse(fs.readFileSync(logFile, "utf8"))) : null;
      if (logs?.success && logs.data.length) {
        await trx
          .insertInto("backups")
          .values(
            logs.data.map((l) => ({
              id: randomUUID(),
              plan_id: planId,
              storage_id: storageId,
              status: l.status,
              trigger: "import" as const,
              key: l.path,
              size: l.size,
              error: null,
              started_at: l.timestamp,
              finished_at: l.timestamp,
            })),
          )
          .execute();
      }
    }
  });
  log("info", "system", `Import: ${plans.length} plan(s) from ${env.CONFIG_FILE}; manage them in the dashboard from now on`);
};
