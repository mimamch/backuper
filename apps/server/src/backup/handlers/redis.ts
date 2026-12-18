import path from "node:path";
import { z } from "zod";
import { port, run, type Source } from "./run.ts";

const schema = z.object({
  host: z.string().trim().min(1),
  port: port(6379),
  username: z.string().trim().default(""), // Redis 6+ ACL user, blank = default user
  password: z.string().default(""),
});
type Config = z.infer<typeof schema>;

const args = (c: Config) => ["-h", c.host, "-p", String(c.port), ...(c.username ? ["--user", c.username] : [])];
const env = (c: Config): Record<string, string> => (c.password ? { REDISCLI_AUTH: c.password } : {});

export const redis = {
  schema,
  secrets: ["password"] as const,
  test: async (c: Config) => {
    // redis-cli has no connect timeout, and exits 0 on error replies (NOAUTH, WRONGPASS): check the answer
    const reply = (await run("redis-cli", [...args(c), "ping"], env(c), { timeout: 15_000 })).trim();
    if (!reply.endsWith("PONG")) throw new Error(reply || "No reply to PING");
  },
  collect: async (c: Config, tmp: string): Promise<Source> => {
    const file = path.join(tmp, "dump.rdb");
    await run("redis-cli", [...args(c), "--rdb", file], env(c));
    return { file, name: "dump.rdb" };
  },
};
