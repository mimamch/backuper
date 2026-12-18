// MySQL and MariaDB, through the MariaDB client tools
import path from "node:path";
import { z } from "zod";
import { port, ROW_CAP, run, type RestoreInput, type Source, type TargetTable } from "./run.ts";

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
  inspect: async (c: Config): Promise<TargetTable[]> => {
    // -r: names come back raw, as the backtick quoting below expects
    const query = async (sql: string) => {
      let out = ""; // run() keeps only the tail of the output
      await run("mysql", [...args(c), "--connect-timeout=10", "-NBr", "-e", sql, c.database], env(c), { output: (t) => (out += t) });
      return out.split("\n").filter(Boolean);
    };
    const tables = await query("select table_name from information_schema.tables where table_schema = database() and table_type = 'BASE TABLE' order by 1");
    if (!tables.length) return [];
    // information_schema's table_rows is an estimate that can say 0 for a full table: count, capped
    const counts = await query(
      tables.map((t, i) => `select ${i}, count(*) from (select 1 from \`${t.replaceAll("`", "``")}\` limit ${ROW_CAP + 1}) s`).join(" union all "),
    );
    const rows = new Map(counts.map((l) => l.split("\t").map(Number) as [number, number]));
    return tables.map((name, i) => ({ name, rows: rows.get(i) ?? null }));
  },
  collect: async (c: Config, tmp: string): Promise<Source> => {
    const file = path.join(tmp, `${c.database}.sql`);
    // --no-tablespaces: MySQL 8 otherwise demands the PROCESS privilege
    const opts = ["--single-transaction", "--routines", "--triggers", "--no-tablespaces", `--result-file=${file}`];
    await run("mysqldump", [...args(c), ...opts, c.database], env(c));
    return { file, name: `${c.database}.sql` };
  },
  /** Replays the dump into an existing database; it stops at the first error (not transactional). */
  // no --verbose: it echoes every statement, and one INSERT can be megabytes
  restore: (c: Config, r: RestoreInput) =>
    run("mysql", [...args(c), c.database], env(c), { output: r.output, input: { file: r.file, progress: r.progress } }),
};
