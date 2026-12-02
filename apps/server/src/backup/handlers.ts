// What a plan backs up. Each type validates its own config, can test it, and produces what goes in the zip.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

/** A folder (zipped as-is) or a single file to put in the zip. */
export type Source = { dir: string } | { file: string; name: string };

const run = (cmd: string, args: string[], extraEnv: Record<string, string>) =>
  new Promise<void>((resolve, reject) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...extraEnv }, stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    p.stderr.on("data", (d) => (stderr = (stderr + d).slice(-2000)));
    p.on("error", (e: NodeJS.ErrnoException) =>
      reject(new Error(e.code === "ENOENT" ? `${cmd} is not installed on the server` : e.message)),
    );
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(stderr.trim() || `${cmd} exited with code ${code}`))));
  });

const postgresql = z.object({
  host: z.string().trim().min(1),
  port: z.coerce.number().int().min(1).max(65535).default(5432),
  database: z.string().trim().min(1),
  username: z.string().trim().min(1),
  password: z.string().default(""),
});
type Pg = z.infer<typeof postgresql>;
const pgArgs = (c: Pg) => ["-h", c.host, "-p", String(c.port), "-U", c.username, "-w"];
// PGCONNECT_TIMEOUT: an unreachable host fails in 10s instead of hanging the run
const pgEnv = (c: Pg) => ({ PGPASSWORD: c.password, PGCONNECT_TIMEOUT: "10" });

const dir = z.object({ path: z.string().trim().min(1) });

export const handlers = {
  postgresql: {
    schema: postgresql,
    secrets: ["password"] as const,
    test: (c: Pg) => run("psql", [...pgArgs(c), "-d", c.database, "-c", "select 1"], pgEnv(c)),
    collect: async (c: Pg, tmp: string): Promise<Source> => {
      const file = path.join(tmp, `${c.database}.dump`);
      await run("pg_dump", [...pgArgs(c), "-Fc", "-f", file, c.database], pgEnv(c));
      return { file, name: `${c.database}.dump` };
    },
  },
  dir: {
    schema: dir,
    secrets: [] as const,
    test: async (c: z.infer<typeof dir>) => {
      const stat = await fs.stat(c.path).catch(() => null);
      if (!stat?.isDirectory()) throw new Error(`${c.path} is not a folder on the server`);
    },
    collect: async (c: z.infer<typeof dir>): Promise<Source> => ({ dir: c.path }),
  },
};

export type PlanType = keyof typeof handlers;

/** Plan input as the dashboard sends it: one config shape per type. */
export const planConfig = z.discriminatedUnion("type", [
  z.object({ type: z.literal("postgresql"), config: postgresql }),
  z.object({ type: z.literal("dir"), config: dir }),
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

export const testPlan = (p: PlanConfig) =>
  p.type === "postgresql" ? handlers.postgresql.test(p.config) : handlers.dir.test(p.config);

export const collect = (p: PlanConfig, tmp: string) =>
  p.type === "postgresql" ? handlers.postgresql.collect(p.config, tmp) : handlers.dir.collect(p.config);
