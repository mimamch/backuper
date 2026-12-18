// What a plan backs up. Each type (one file in ./handlers) validates its own config, can test it,
// and produces what goes in the zip. To add a type: write its file, then register it here twice.
import { z } from "zod";
import { dir } from "./handlers/dir.ts";
import { mongodb } from "./handlers/mongodb.ts";
import { mysql } from "./handlers/mysql.ts";
import { postgresql } from "./handlers/postgresql.ts";
import { redis } from "./handlers/redis.ts";
import type { RestoreInput, Source, TargetTable } from "./handlers/run.ts";

export type { RestoreInput, Source, TargetTable };
export { ROW_CAP } from "./handlers/run.ts";

export const handlers = { postgresql, mysql, mongodb, redis, dir };

export type PlanType = keyof typeof handlers;

/** Plan input as the dashboard sends it: one config shape per type. */
export const planConfig = z.discriminatedUnion("type", [
  z.object({ type: z.literal("postgresql"), config: postgresql.schema }),
  z.object({ type: z.literal("mysql"), config: mysql.schema }),
  z.object({ type: z.literal("mongodb"), config: mongodb.schema }),
  z.object({ type: z.literal("redis"), config: redis.schema }),
  z.object({ type: z.literal("dir"), config: dir.schema }),
]);
export type PlanConfig = z.infer<typeof planConfig>;

/** Config without secrets, for the browser. */
export const publicConfig = (type: PlanType, config: Record<string, unknown>) => {
  const copy = { ...config };
  for (const k of handlers[type].secrets) delete copy[k];
  return copy;
};

/** A blank secret on edit means "keep the saved one". */
export const mergeSecrets = (p: PlanConfig, saved: Record<string, unknown> | null): PlanConfig => {
  if (!saved) return p;
  const config: Record<string, unknown> = { ...p.config };
  for (const k of handlers[p.type].secrets) if (!config[k]) config[k] = saved[k];
  return { ...p, config } as PlanConfig;
};

// planConfig ties each config to its type; TS can't follow that through handlers[p.type]
export const testPlan = async (p: PlanConfig) => void (await handlers[p.type].test(p.config as never));

export const collect = (p: PlanConfig, tmp: string): Promise<Source> => handlers[p.type].collect(p.config as never, tmp);

/** Types whose backups can be restored from the dashboard. Redis: an RDB file can only be loaded on the Redis host itself. */
export const restorable = (type: PlanType) => "restore" in handlers[type];

/** What the restore target already holds, so the user sees what they are about to overwrite. */
export const inspect = (p: PlanConfig): Promise<TargetTable[]> => {
  const h = handlers[p.type];
  if (!("inspect" in h)) throw new Error(`${p.type} targets can't be checked`);
  return h.inspect(p.config as never);
};

export const restore = (p: PlanConfig, input: RestoreInput) => {
  const h = handlers[p.type];
  if (!("restore" in h)) throw new Error(`${p.type} backups can't be restored from the dashboard`);
  return h.restore(p.config as never, input);
};

/** Where a restore goes, without secrets: for the log and the dashboard. */
export const describeTarget = (p: PlanConfig) => {
  const c = p.config as Record<string, string | number>;
  if (p.type === "mongodb") return `${String(c.uri).replace(/\/\/[^/]*@/, "//").split(/[/?]/, 3).join("/")}/${c.database}`;
  return `${c.username}@${c.host}:${c.port}/${c.database}`;
};
