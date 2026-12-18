// Runs backups: cron schedules, zip → S3 upload, history rows and retention.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { PassThrough } from "node:stream";
import archiver from "archiver";
import cron, { type ScheduledTask } from "node-cron";
import { db, now, type DB } from "../db/index.ts";
import { env } from "../env.ts";
import { log, pruneLogs } from "../log.ts";
import { deleteObject, startUpload, type Storage } from "../storage.ts";
import { collect, type PlanConfig, type Source } from "./handlers.ts";

type Plan = DB["plans"];

const tasks = new Map<string, ScheduledTask>();
const running = new Set<string>();
/** Failed runs kept per plan; successful ones follow the plan's max_backups. */
const KEEP_FAILED = 20;

export const isRunning = (planId: string) => running.has(planId);
export const nextRun = (planId: string) => tasks.get(planId)?.getNextRun()?.toISOString() ?? null;

/** (Re)schedules a plan after it was created, edited or toggled. Cron runs in the server's TZ. */
export const schedulePlan = (plan: Pick<Plan, "id" | "name" | "schedule" | "active">) => {
  unschedulePlan(plan.id);
  if (!plan.active) return;
  tasks.set(
    plan.id,
    // a tick while the last run is still going is skipped and logged: frequent ones mean the schedule is too tight
    cron.schedule(plan.schedule, () => runBackup(plan.id, "schedule").catch((e) => log("warn", "backup", `${plan.name}: scheduled run skipped: ${e.message}`)), {
      name: plan.name,
    }),
  );
};

export const unschedulePlan = (planId: string) => {
  tasks.get(planId)?.destroy();
  tasks.delete(planId);
};

export const startScheduler = async () => {
  // a run that was in progress when the process died will never finish
  const interrupted = await db
    .updateTable("backups")
    .set({ status: "failed", error: "Interrupted: the server restarted during this backup", finished_at: now() })
    .where("status", "=", "running")
    .executeTakeFirst();
  if (interrupted.numUpdatedRows) log("warn", "system", `${interrupted.numUpdatedRows} backup(s) interrupted by a restart, marked failed`);
  const plans = await db.selectFrom("plans").selectAll().execute();
  plans.forEach(schedulePlan);
  log("info", "system", `Server started, ${plans.filter((p) => p.active).length} active plan(s) scheduled`);
  await pruneLogs();
  setInterval(pruneLogs, 864e5).unref();
};

/** Zips `source` while uploading it; resolves with the zip size in bytes. */
const uploadZip = async (storage: Storage, key: string, source: Source) => {
  const archive = archiver("zip");
  const failed = new Promise<never>((_, reject) => archive.on("error", reject));
  failed.catch(() => {}); // handled by the race below; don't crash the process if it fires after
  if ("dir" in source) archive.directory(source.dir, false);
  else archive.file(source.file, { name: source.name });
  archive.finalize().catch(() => {}); // errors arrive through the "error" event
  // archiver's stream comes from readable-stream, which the S3 SDK doesn't accept as a Readable
  const upload = startUpload(storage, key, archive.pipe(new PassThrough()));
  try {
    await Promise.race([upload.done(), failed]);
  } catch (error) {
    await upload.abort().catch(() => {});
    throw error;
  }
  return archive.pointer();
};

/** Deletes successful backups beyond max_backups (file first, then the row) and old failed rows. */
export const prune = async (plan: Plan) => {
  const rows = await db
    .selectFrom("backups")
    .innerJoin("storages", "storages.id", "backups.storage_id")
    .select(["backups.id", "backups.status", "key", "endpoint", "region", "bucket", "access_key", "secret_key", "prefix"])
    .where("plan_id", "=", plan.id)
    .where("status", "!=", "running")
    .orderBy("started_at", "desc")
    .execute();
  const extra = [
    ...rows.filter((r) => r.status === "success").slice(plan.max_backups),
    ...rows.filter((r) => r.status === "failed").slice(KEEP_FAILED),
  ];
  for (const r of extra) {
    try {
      if (r.key && r.status === "success") await deleteObject(r, r.key);
      await db.deleteFrom("backups").where("id", "=", r.id).execute();
      if (r.status === "success") log("info", "backup", `${plan.name}: retention deleted old backup ${r.key}`);
    } catch (error) {
      // the row stays, so the next run tries again
      log("error", "backup", `${plan.name}: could not delete old backup ${r.key}: ${error instanceof Error ? error.message : error}`);
    }
  }
};

/**
 * One backup of a plan. Resolves when it's done (failures are recorded on the row, not thrown).
 * Throws right away only when the plan doesn't exist or is already running.
 */
export const runBackup = async (planId: string, trigger: "schedule" | "manual") => {
  if (running.has(planId)) throw new Error("This plan is already running");
  running.add(planId);
  let tmp: string | null = null;
  let backupId: string | null = null;
  try {
    // read fresh, so an edit made since scheduling applies
    const plan = await db.selectFrom("plans").selectAll().where("id", "=", planId).executeTakeFirst();
    if (!plan) throw new Error("Plan not found");
    const storage = await db.selectFrom("storages").selectAll().where("id", "=", plan.storage_id).executeTakeFirstOrThrow();

    const startedAt = now();
    backupId = randomUUID();
    const key = `${storage.prefix}${plan.name}-${startedAt}.zip`;
    await db
      .insertInto("backups")
      .values({ id: backupId, plan_id: plan.id, storage_id: storage.id, status: "running", trigger, key, size: null, error: null, started_at: startedAt, finished_at: null })
      .execute();
    log("info", "backup", `${plan.name}: started (${trigger})`);

    try {
      tmp = await fs.mkdtemp(path.join(env.DATA_DIR, "tmp-"));
      const source = await collect({ type: plan.type, config: JSON.parse(plan.config) } as PlanConfig, tmp);
      const size = await uploadZip(storage, key, source);
      await db.updateTable("backups").set({ status: "success", size, finished_at: now() }).where("id", "=", backupId).execute();
      log("info", "backup", `${plan.name}: uploaded ${key} (${size} bytes)`);
      await prune(plan);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log("error", "backup", `${plan.name}: failed: ${message}`);
      await db.updateTable("backups").set({ status: "failed", key: null, error: message, finished_at: now() }).where("id", "=", backupId).execute();
    }
    return backupId;
  } finally {
    if (tmp) await fs.rm(tmp, { recursive: true, force: true });
    running.delete(planId);
  }
};
