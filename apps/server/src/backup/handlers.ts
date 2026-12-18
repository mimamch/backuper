// What a plan backs up. Each type (one file in ./handlers) validates its own config, can test it,
// and produces what goes in the zip. To add a type: write its file, then register it here twice.
import { z } from "zod";
import { dir } from "./handlers/dir.ts";
import { mongodb } from "./handlers/mongodb.ts";
import { mysql } from "./handlers/mysql.ts";
import { postgresql } from "./handlers/postgresql.ts";
import { redis } from "./handlers/redis.ts";
import type { Source } from "./handlers/run.ts";

export type { Source };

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
