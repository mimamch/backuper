// MySQL and MariaDB, through the MariaDB client tools
import path from "node:path";
import { z } from "zod";
import { port, run, type Source } from "./run.ts";

const schema = z.object({
  host: z.string().trim().min(1),
  port: port(3306),
  database: z.string().trim().min(1),
  username: z.string().trim().min(1),
  password: z.string().default(""),
});
type Config = z.infer<typeof schema>;

const args = (c: Config) => ["-h", c.host, "-P", String(c.port), "-u", c.username, "--protocol=TCP"];
const env = (c: Config) => ({ MYSQL_PWD: c.password });

export const mysql = {
  schema,
  secrets: ["password"] as const,
  // only the mysql client has --connect-timeout, mysqldump doesn't
  test: (c: Config) => run("mysql", [...args(c), "--connect-timeout=10", "-e", "select 1", c.database], env(c)),
  collect: async (c: Config, tmp: string): Promise<Source> => {
    const file = path.join(tmp, `${c.database}.sql`);
    // --no-tablespaces: MySQL 8 otherwise demands the PROCESS privilege
    const opts = ["--single-transaction", "--routines", "--triggers", "--no-tablespaces", `--result-file=${file}`];
    await run("mysqldump", [...args(c), ...opts, c.database], env(c));
    return { file, name: `${c.database}.sql` };
  },
};
