// Internal API for the dashboard (cookie auth). Typed client: `hc<RestApi>("/rest")` in apps/web.
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import cron from "node-cron";
import { z } from "zod";
import { hashPassword, verifyPassword } from "../auth/crypto.ts";
import { clearFailures, lockedFor, recordFailure } from "../auth/throttle.ts";
import { endLoginSession, getCurrentUser, requireUser, startLoginSession, type AuthEnv } from "../auth/index.ts";
import { inspect, mergeSecrets, ROW_CAP, planConfig, publicConfig, restorable, testPlan, type PlanConfig } from "../backup/handlers.ts";
import { startRestore, watchRestore, type RestoreEvent } from "../backup/restore.ts";
import { isRunning, nextRun, prune, runBackup, schedulePlan, unschedulePlan } from "../backup/runner.ts";
import { db, now } from "../db/index.ts";
import { log } from "../log.ts";
import { deleteObject, downloadObject, testStorage } from "../storage.ts";
import { validate } from "./validate.ts";

const email = z.string().trim().toLowerCase().email();
const password = z.string().min(8, "Password must be at least 8 characters");
const name = z.string().trim().min(1).max(100);

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/* ------------------------------ storages ------------------------------ */

const storageInput = z.object({
  name,
  endpoint: z.union([z.literal(""), z.string().trim().url()]),
  region: z.string().trim().default("auto"),
  bucket: z.string().trim().min(1),
  access_key: z.string().trim().min(1),
  secret_key: z.string(), // blank on edit = keep the saved one
  // "backups" → "backups/", "" stays "" (bucket root)
  prefix: z.string().trim().transform((p) => (p && !p.endsWith("/") ? `${p}/` : p)),
});

const findStorage = async (id: string) => {
  const s = await db.selectFrom("storages").selectAll().where("id", "=", id).executeTakeFirst();
  if (!s) throw new HTTPException(404, { message: "Storage not found" });
  return s;
};

/** Fills a blank secret from the saved storage when editing. */
const withSecret = async (input: z.infer<typeof storageInput>, id?: string) => {
  const secret_key = input.secret_key || (id ? (await findStorage(id)).secret_key : "");
  if (!secret_key) throw new HTTPException(400, { message: "Secret key is required" });
  return { ...input, secret_key };
};

/* -------------------------------- plans ------------------------------- */

const planInput = z.intersection(
  planConfig,
  z.object({
    // part of every backup's file name
    name: z.string().trim().regex(/^[\w.-]{1,64}$/, "Use letters, numbers, ., - or _ (max 64)"),
    schedule: z.string().trim().refine((s) => cron.validate(s), "Invalid cron expression"),
    max_backups: z.coerce.number().int().min(1).max(1000),
    storage_id: z.string(),
    active: z.boolean(),
  }),
);

const findPlan = async (id: string) => {
  const p = await db.selectFrom("plans").selectAll().where("id", "=", id).executeTakeFirst();
  if (!p) throw new HTTPException(404, { message: "Plan not found" });
  return p;
};

const savedConfig = async (id?: string) => (id ? (JSON.parse((await findPlan(id)).config) as Record<string, unknown>) : null);

export const rest = new Hono<AuthEnv>()
  .use(csrf())

  /* -------------------------------- auth -------------------------------- */
  .get("/status", async (c) => {
    const anyUser = await db.selectFrom("users").select("id").limit(1).executeTakeFirst();
    return c.json({
      setupRequired: !anyUser,
      user: (await getCurrentUser(c)) ?? null,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, // cron schedules run in this zone (TZ env)
    });
  })
  .post("/setup", validate("json", z.object({ name, email, password })), async (c) => {
    const p = c.req.valid("json");
    const id = randomUUID();
    const password_hash = await hashPassword(p.password);
    // only the very first user can be created here; the transaction closes the race between two tabs
    const created = await db.transaction().execute(async (trx) => {
      if (await trx.selectFrom("users").select("id").limit(1).executeTakeFirst()) return false;
      await trx.insertInto("users").values({ id, name: p.name, email: p.email, password_hash, created_at: now() }).execute();
      return true;
    });
    if (!created) throw new HTTPException(409, { message: "Setup already completed" });
    log("info", "auth", "Created the first account", p.email);
    await startLoginSession(c, id);
    return c.json({ ok: true });
  })
  .post("/login", validate("json", z.object({ email, password: z.string() })), async (c) => {
    const p = c.req.valid("json");
    const wait = lockedFor(p.email);
    if (wait) {
      c.header("Retry-After", String(Math.ceil(wait / 1000)));
      throw new HTTPException(429, { message: `Too many failed sign-ins. Try again in ${Math.ceil(wait / 60_000)} min.` });
    }
    const user = await db.selectFrom("users").selectAll().where("email", "=", p.email).executeTakeFirst();
    if (!user || !(await verifyPassword(p.password, user.password_hash))) {
      recordFailure(p.email);
      log("warn", "auth", "Failed sign-in", p.email);
      throw new HTTPException(401, { message: "Invalid email or password" });
    }
    clearFailures(p.email);
    await startLoginSession(c, user.id);
    log("info", "auth", "Signed in", p.email);
    return c.json({ ok: true });
  })
  .post("/logout", async (c) => {
    await endLoginSession(c);
    return c.json({ ok: true });
  })

  /* ------------------------------ logged in ----------------------------- */
  .use(requireUser)
  .patch("/me", validate("json", z.object({ name })), async (c) => {
    await db.updateTable("users").set({ name: c.req.valid("json").name }).where("id", "=", c.get("user").id).execute();
    return c.json({ ok: true });
  })
  .post("/me/password", validate("json", z.object({ currentPassword: z.string(), newPassword: password })), async (c) => {
    const p = c.req.valid("json");
    const me = c.get("user");
    const row = await db.selectFrom("users").select("password_hash").where("id", "=", me.id).executeTakeFirstOrThrow();
    if (!(await verifyPassword(p.currentPassword, row.password_hash))) {
      throw new HTTPException(400, { message: "Current password is wrong" });
    }
    await db.updateTable("users").set({ password_hash: await hashPassword(p.newPassword) }).where("id", "=", me.id).execute();
    log("info", "auth", "Changed password", me.email);
    return c.json({ ok: true });
  })

  /* ------------------------------ storages ------------------------------ */
  .get("/storages", async (c) => {
    const rows = await db
      .selectFrom("storages")
      .select(["id", "name", "endpoint", "region", "bucket", "access_key", "prefix", "created_at"])
      .select((eb) => eb.selectFrom("plans").select(eb.fn.countAll<number>().as("n")).whereRef("plans.storage_id", "=", "storages.id").as("plans"))
      .orderBy("created_at")
      .execute();
    return c.json(rows.map((r) => ({ ...r, plans: Number(r.plans) })));
  })
  .post("/storages", validate("json", storageInput), async (c) => {
    const s = await withSecret(c.req.valid("json"));
    const id = randomUUID();
    await db.insertInto("storages").values({ id, ...s, created_at: now() }).execute();
    log("info", "storage", `Created storage ${s.name}`, c.get("user").email);
    return c.json({ id });
  })
  .put("/storages/:id", validate("json", storageInput), async (c) => {
    const id = c.req.param("id");
    const s = await withSecret(c.req.valid("json"), id);
    await db.updateTable("storages").set(s).where("id", "=", id).execute();
    log("info", "storage", `Updated storage ${s.name}`, c.get("user").email);
    return c.json({ id });
  })
  .delete("/storages/:id", async (c) => {
    const id = c.req.param("id");
    const used = await db.selectFrom("plans").select("name").where("storage_id", "=", id).executeTakeFirst();
    if (used) throw new HTTPException(409, { message: `Plan "${used.name}" still uses this storage` });
    const kept = await db.selectFrom("backups").select("id").where("storage_id", "=", id).executeTakeFirst();
    if (kept) throw new HTTPException(409, { message: "Some backups are still stored here; delete them first" });
    const { name } = await findStorage(id);
    await db.deleteFrom("storages").where("id", "=", id).execute();
    log("info", "storage", `Deleted storage ${name}`, c.get("user").email);
    return c.json({ ok: true });
  })
  /** Tests unsaved settings from the form; `id` fills a blank secret when editing. */
  .post("/storages/test", validate("json", storageInput.extend({ id: z.string().optional() })), async (c) => {
    const { id, ...input } = c.req.valid("json");
    try {
      await testStorage(await withSecret(input, id));
      return c.json({ ok: true as const, message: "Connected: the bucket is writable" });
    } catch (e) {
      return c.json({ ok: false as const, message: errorMessage(e) });
    }
  })

  /* -------------------------------- plans ------------------------------- */
  .get("/plans", async (c) => {
    const plans = await db
      .selectFrom("plans")
      .innerJoin("storages", "storages.id", "plans.storage_id")
      .selectAll("plans")
      .select("storages.name as storage_name")
      .orderBy("plans.name")
      .execute();
    const last = await db
      .selectFrom("backups")
      .select(["plan_id", "status", "started_at", "finished_at", "size", "error"])
      .where("status", "!=", "running")
      .where("id", "in", (eb) =>
        // newest finished run per plan
        eb
          .selectFrom("backups as b")
          .select("b.id")
          .where("b.status", "!=", "running")
          .whereRef("b.plan_id", "=", "backups.plan_id")
          .orderBy("b.started_at", "desc")
          .limit(1),
      )
      .execute();
    const totals = await db
      .selectFrom("backups")
      .select(["plan_id", (eb) => eb.fn.countAll<number>().as("count"), (eb) => eb.fn.sum<number>("size").as("bytes")])
      .where("status", "=", "success")
      .groupBy("plan_id")
      .execute();
    return c.json(
      plans.map((p) => ({
        ...p,
        active: !!p.active,
        config: publicConfig(p.type, JSON.parse(p.config)),
        running: isRunning(p.id),
        nextRun: nextRun(p.id),
        lastBackup: last.find((b) => b.plan_id === p.id) ?? null,
        stored: { count: Number(totals.find((t) => t.plan_id === p.id)?.count ?? 0), bytes: Number(totals.find((t) => t.plan_id === p.id)?.bytes ?? 0) },
      })),
    );
  })
  .post("/plans", validate("json", planInput), async (c) => {
    const p = c.req.valid("json");
    await findStorage(p.storage_id);
    if (await db.selectFrom("plans").select("id").where("name", "=", p.name).executeTakeFirst()) {
      throw new HTTPException(409, { message: "A plan with this name already exists" });
    }
    const plan = {
      id: randomUUID(),
      name: p.name,
      type: p.type,
      config: JSON.stringify(p.config),
      schedule: p.schedule,
      max_backups: p.max_backups,
      storage_id: p.storage_id,
      active: p.active ? 1 : 0,
      created_at: now(),
    };
    await db.insertInto("plans").values(plan).execute();
    schedulePlan(plan);
    log("info", "plan", `Created plan ${plan.name} (${plan.schedule}${plan.active ? "" : ", paused"})`, c.get("user").email);
    return c.json({ id: plan.id });
  })
  .put("/plans/:id", validate("json", planInput), async (c) => {
    const id = c.req.param("id");
    const body = c.req.valid("json");
    const old = await findPlan(id);
    const p = mergeSecrets(body, old.type === body.type ? JSON.parse(old.config) : null);
    await findStorage(body.storage_id);
    if (await db.selectFrom("plans").select("id").where("name", "=", body.name).where("id", "!=", id).executeTakeFirst()) {
      throw new HTTPException(409, { message: "A plan with this name already exists" });
    }
    const plan = await db
      .updateTable("plans")
      .set({
        name: body.name,
        type: p.type,
        config: JSON.stringify(p.config),
        schedule: body.schedule,
        max_backups: body.max_backups,
        storage_id: body.storage_id,
        active: body.active ? 1 : 0,
      })
      .where("id", "=", id)
      .returningAll()
      .executeTakeFirstOrThrow();
    schedulePlan(plan);
    log("info", "plan", `Updated plan ${plan.name} (${plan.schedule}${plan.active ? "" : ", paused"})`, c.get("user").email);
    if (plan.max_backups < old.max_backups) await prune(plan); // lowered retention applies now, not at the next run
    return c.json({ id });
  })
  .patch("/plans/:id/active", validate("json", z.object({ active: z.boolean() })), async (c) => {
    const plan = await db
      .updateTable("plans")
      .set({ active: c.req.valid("json").active ? 1 : 0 })
      .where("id", "=", c.req.param("id"))
      .returningAll()
      .executeTakeFirst();
    if (!plan) throw new HTTPException(404, { message: "Plan not found" });
    schedulePlan(plan);
    log("info", "plan", `${plan.active ? "Resumed" : "Paused"} plan ${plan.name}`, c.get("user").email);
    return c.json({ active: !!plan.active });
  })
  /** Removes the plan and its history; files already in storage are left alone. */
  .delete("/plans/:id", async (c) => {
    const id = c.req.param("id");
    if (isRunning(id)) throw new HTTPException(409, { message: "Wait for the running backup to finish" });
    const { name } = await findPlan(id);
    unschedulePlan(id);
    await db.deleteFrom("plans").where("id", "=", id).execute();
    log("info", "plan", `Deleted plan ${name}`, c.get("user").email);
    return c.json({ ok: true });
  })
  .post("/plans/:id/run", async (c) => {
    const plan = await findPlan(c.req.param("id"));
    if (isRunning(plan.id)) throw new HTTPException(409, { message: "This plan is already running" });
    log("info", "plan", `Run now: ${plan.name}`, c.get("user").email);
    runBackup(plan.id, "manual").catch((e) => log("error", "backup", `${plan.name}: ${errorMessage(e)}`));
    return c.json({ ok: true });
  })
  /** Tests unsaved settings from the form; `id` fills blank secrets when editing. */
  .post("/plans/test", validate("json", z.intersection(planConfig, z.object({ id: z.string().optional() }))), async (c) => {
    const { id, ...input } = c.req.valid("json");
    try {
      await testPlan(mergeSecrets(input as PlanConfig, await savedConfig(id)));
      return c.json({ ok: true as const, message: "Connection works" });
    } catch (e) {
      return c.json({ ok: false as const, message: errorMessage(e) });
    }
  })

  /* ------------------------------- backups ------------------------------ */
  .get(
    "/backups",
    validate("query", z.object({ plan: z.string().optional(), before: z.string().optional() })),
    async (c) => {
      const { plan, before } = c.req.valid("query");
      let q = db
        .selectFrom("backups")
        .innerJoin("plans", "plans.id", "backups.plan_id")
        .innerJoin("storages", "storages.id", "backups.storage_id")
        .selectAll("backups")
        .select(["plans.name as plan_name", "plans.type as plan_type", "storages.name as storage_name"])
        .orderBy("started_at", "desc")
        .limit(50);
      if (plan) q = q.where("plan_id", "=", plan);
      if (before) q = q.where("started_at", "<", before); // ponytail: runs sharing the boundary millisecond can be skipped
      return c.json(await q.execute());
    },
  )
  .get("/backups/:id/download", async (c) => {
    const b = await db.selectFrom("backups").select(["key", "storage_id", "status"]).where("id", "=", c.req.param("id")).executeTakeFirst();
    if (!b?.key || b.status !== "success") throw new HTTPException(404, { message: "Backup not found" });
    const file = await downloadObject(await findStorage(b.storage_id), b.key);
    return c.body(file.body, 200, {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${b.key.split("/").pop()!.replace(/[^\w.-]/g, "_")}"`,
      ...(file.size ? { "content-length": String(file.size) } : {}),
    });
  })
  /** Restores into the database in the body (typed in by the user, never saved); follow it at /restores/:id. */
  .post("/backups/:id/restore", validate("json", planConfig), async (c) => {
    const b = await db
      .selectFrom("backups")
      .innerJoin("plans", "plans.id", "backups.plan_id")
      .select(["key", "backups.storage_id", "status", "plans.name", "plans.type"])
      .where("backups.id", "=", c.req.param("id"))
      .executeTakeFirst();
    if (!b?.key || b.status !== "success") throw new HTTPException(404, { message: "Backup not found" });
    const target = c.req.valid("json");
    if (!restorable(b.type)) throw new HTTPException(400, { message: `${b.type} backups can't be restored from the dashboard; download the zip instead` });
    if (target.type !== b.type) throw new HTTPException(400, { message: `This is a ${b.type} backup` });
    try {
      const id = startRestore({ key: b.key, storage: await findStorage(b.storage_id), plan: b.name }, target, c.get("user").email);
      return c.json({ id });
    } catch (e) {
      throw new HTTPException(409, { message: errorMessage(e) });
    }
  })
  /** Connects to a restore target and lists what it already holds; the dashboard shows it before the user confirms. */
  .post("/restores/inspect", validate("json", planConfig), async (c) => {
    try {
      return c.json({ ok: true as const, tables: await inspect(c.req.valid("json")), cap: ROW_CAP }); // rows above cap: "10,000+"
    } catch (e) {
      return c.json({ ok: false as const, message: errorMessage(e) });
    }
  })
  /** Server-sent events: "init" (state and the log so far), then "line" and "state" until it ends. */
  .get("/restores/:id", (c) => {
    const events: RestoreEvent[] = [];
    let wake = () => {};
    const watch = watchRestore(c.req.param("id"), (e) => {
      events.push(e);
      wake();
    });
    if (!watch) throw new HTTPException(404, { message: "This restore is no longer tracked; see Activity for how it ended" });
    c.header("X-Accel-Buffering", "no"); // nginx would otherwise hold the stream back
    return streamSSE(c, async (sse) => {
      let open = true;
      sse.onAbort(() => {
        open = false;
        wake();
      });
      try {
        await sse.writeSSE({ event: "init", data: JSON.stringify({ state: watch.state, lines: watch.lines }) });
        let status = watch.state.status;
        while (open && status === "running") {
          if (!events.length) await new Promise<void>((r) => (wake = r));
          for (const e of events.splice(0)) {
            if ("line" in e) await sse.writeSSE({ event: "line", data: e.line });
            else {
              status = e.state.status;
              await sse.writeSSE({ event: "state", data: JSON.stringify(e.state) });
            }
          }
        }
      } finally {
        watch.stop();
      }
    });
  })
  .delete("/backups/:id", async (c) => {
    const b = await db.selectFrom("backups").selectAll().where("id", "=", c.req.param("id")).executeTakeFirst();
    if (!b) throw new HTTPException(404, { message: "Backup not found" });
    if (b.status === "running") throw new HTTPException(409, { message: "This backup is still running" });
    if (b.key && b.status === "success") await deleteObject(await findStorage(b.storage_id), b.key);
    await db.deleteFrom("backups").where("id", "=", b.id).execute();
    log("info", "backup", `Deleted ${b.status} backup ${b.key ?? `from ${b.started_at}`}`, c.get("user").email);
    return c.json({ ok: true });
  })

  /* -------------------------------- logs -------------------------------- */
  .get(
    "/logs",
    validate("query", z.object({ level: z.enum(["info", "warn", "error"]).optional(), before: z.string().optional() })),
    async (c) => {
      const { level, before } = c.req.valid("query");
      let q = db.selectFrom("logs").selectAll().orderBy("created_at", "desc").limit(100);
      if (level === "warn") q = q.where("level", "in", ["warn", "error"]); // "warn" = warnings and up
      else if (level) q = q.where("level", "=", level);
      if (before) q = q.where("created_at", "<", before); // ponytail: same boundary-millisecond caveat as /backups
      return c.json(await q.execute());
    },
  );

export type RestApi = typeof rest;
