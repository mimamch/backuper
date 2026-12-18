import path from "node:path";
import { z } from "zod";
import { port, run, type Source } from "./run.ts";

const schema = z.object({
  host: z.string().trim().min(1),
  port: port(5432),
  database: z.string().trim().min(1),
  username: z.string().trim().min(1),
  password: z.string().default(""),
});
type Config = z.infer<typeof schema>;

const args = (c: Config) => ["-h", c.host, "-p", String(c.port), "-U", c.username, "-w"];
// PGCONNECT_TIMEOUT: an unreachable host fails in 10s instead of hanging the run
const env = (c: Config) => ({ PGPASSWORD: c.password, PGCONNECT_TIMEOUT: "10" });

export const postgresql = {
  schema,
  secrets: ["password"] as const,
  test: (c: Config) => run("psql", [...args(c), "-d", c.database, "-c", "select 1"], env(c)),
  collect: async (c: Config, tmp: string): Promise<Source> => {
    const file = path.join(tmp, `${c.database}.dump`);
    await run("pg_dump", [...args(c), "-Fc", "-f", file, c.database], env(c));
    return { file, name: `${c.database}.dump` };
  },
};
