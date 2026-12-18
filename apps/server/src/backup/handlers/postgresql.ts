import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { port, ROW_CAP, run, type RestoreInput, type Source, type TargetTable } from "./run.ts";

const schema = z.object({
  host: z.string().trim().min(1),
  port: port(5432),
  database: z.string().trim().min(1),
  username: z.string().trim().min(1),
  password: z.string().default(""),
  /** "public, app": only these schemas. Blank = all. For hosted Postgres (Supabase) whose system schemas aren't yours. */
  schemas: z.string().trim().default(""),
});
type Config = z.infer<typeof schema>;

/** Plans saved before `schemas` existed have none. */
const schemaNames = (c: Config) => (c.schemas ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const only = (c: Config) => schemaNames(c).flatMap((s) => ["-n", s]);
/** A schema's own archive entries: "7; 2615 16452 SCHEMA - app_data app", "3434; 0 0 COMMENT - SCHEMA public owner" (ACL too) */
const SCHEMA_ENTRY = /^\d+; \d+ \d+ (?:SCHEMA - |(?:COMMENT|ACL) - SCHEMA )(\S+) /;
// schema names arrive as the psql variable :'schemas', which psql quotes: they never reach the SQL as raw text
const CREATE_SCHEMAS = `select format('create schema %I', s) from unnest(string_to_array(:'schemas', ',')) s
where not exists (select 1 from pg_namespace where nspname = s) \\gexec`;
/** Tables in the chosen schemas (all but the system ones when none), rows counted up to ROW_CAP + 1; null = no read access. */
const LIST_TABLES = `select format('%I.%I', n.nspname, c.relname), case when has_table_privilege(c.oid, 'select') then
  (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from (select 1 from %I.%I limit ${ROW_CAP + 1}) s', n.nspname, c.relname), false, true, '')))[1]::text end
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p') and not c.relispartition and n.nspname <> 'information_schema' and n.nspname not like 'pg\\_%'
  and (:'schemas' = '' or n.nspname = any(string_to_array(:'schemas', ',')))
order by 1`;

const args = (c: Config) => ["-h", c.host, "-p", String(c.port), "-U", c.username, "-w"];
// PGCONNECT_TIMEOUT: an unreachable host fails in 10s instead of hanging the run
const env = (c: Config) => ({ PGPASSWORD: c.password, PGCONNECT_TIMEOUT: "10" });

/** Runs SQL that uses :'schemas' (psql variables only work from a file); resolves with its rows, tab-separated. */
const psql = async (c: Config, sql: string, schemas: string[], output?: (t: string) => void) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "backuper-"));
  try {
    const file = path.join(tmp, "query.sql");
    await fs.writeFile(file, `\\set ON_ERROR_STOP on\n${sql}\n`);
    let out = ""; // run() keeps only the tail of the output
    await run("psql", [...args(c), "-d", c.database, "-AtqF", "\t", "-v", `schemas=${schemas.join(",")}`, "-f", file], env(c), {
      output: (t) => {
        out += t;
        output?.(t);
      },
    });
    return out.split("\n").filter(Boolean).map((l) => l.split("\t"));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
};

export const postgresql = {
  schema,
  secrets: ["password"] as const,
  test: (c: Config) => run("psql", [...args(c), "-d", c.database, "-c", "select 1"], env(c)),
  inspect: async (c: Config): Promise<TargetTable[]> =>
    (await psql(c, LIST_TABLES, schemaNames(c))).map(([name, rows]) => ({ name: name!, rows: rows ? Number(rows) : null })),
  collect: async (c: Config, tmp: string): Promise<Source> => {
    const file = path.join(tmp, `${c.database}.dump`);
    await run("pg_dump", [...args(c), ...only(c), "-Fc", "-f", file, c.database], env(c));
    return { file, name: `${c.database}.dump` };
  },
  /**
   * Objects are restored all or nothing (one transaction); owners and grants are skipped, the target may not have
   * those roles. --clean drops only the objects the backup (or its chosen schemas) holds. Schemas themselves (and their
   * comments) are left alone: hosted Postgres (Supabase) doesn't let you drop public; missing ones are created first.
   */
  restore: async (c: Config, r: RestoreInput) => {
    let toc = ""; // run() keeps only the tail of the output
    await run("pg_restore", ["-l", ...only(c), r.file], {}, { output: (t) => (toc += t) });
    const lines = toc.split("\n");
    // -n already leaves schema entries out of the listing
    const schemas = [...new Set(schemaNames(c).length ? schemaNames(c) : lines.flatMap((l) => l.match(SCHEMA_ENTRY)?.[1] ?? []))];
    const entries = lines.filter((l) => /^\d+;/.test(l) && !SCHEMA_ENTRY.test(l));
    const list = path.join(r.tmp, "restore.list");
    await fs.writeFile(list, entries.join("\n"));
    // ponytail: outside the restore's transaction, so a failed restore can leave an empty new schema behind
    if (schemas.length) await psql(c, CREATE_SCHEMAS, schemas, r.output);

    // progress = archive entries done; --verbose prints a "creating …" or "processing data …" line per entry
    // ponytail: approximate (some entries print nothing), so it may jump from ~90% to done
    let done = 0;
    const output = (text: string) => {
      r.output(text);
      done += text.match(/^pg_restore: (creating|processing data)/gm)?.length ?? 0;
      if (entries.length) r.progress(Math.min(done / entries.length, 0.99));
    };
    const opts = ["--verbose", "--clean", "--if-exists", "--no-owner", "--no-privileges", "--single-transaction", "--exit-on-error"];
    await run("pg_restore", [...args(c), "-d", c.database, "-L", list, ...opts, r.file], env(c), { output }).catch((e: Error) => {
      // hosted Postgres: the backup holds system schemas (Supabase's auth, storage, …) this user doesn't own
      if (/must be owner/.test(e.message) && !schemaNames(c).length) e.message += "\nHint: list only your own schemas in Schemas, e.g. public";
      throw e;
    });
  },
};
