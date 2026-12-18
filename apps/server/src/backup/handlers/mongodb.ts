import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MongoClient } from "mongodb";
import { z } from "zod";
import { ROW_CAP, run, type RestoreInput, type Source, type TargetTable } from "./run.ts";

// a connection string covers Atlas (mongodb+srv), replica sets and authSource
const schema = z.object({
  // blank on edit = keep the saved one (mergeSecrets)
  uri: z.string().trim().regex(/^(mongodb(\+srv)?:\/\/|$)/, "must start with mongodb:// or mongodb+srv://"),
  database: z.string().trim().min(1),
});
type Config = z.infer<typeof schema>;

/** The tools read the URI from a config file, so its password stays out of the process list. */
const mongo = async (cmd: "mongodump" | "mongorestore", c: Config, tmp: string, args: string[], opts?: Parameters<typeof run>[3]) => {
  const config = path.join(tmp, `${cmd}.yaml`);
  await fs.writeFile(config, `uri: ${JSON.stringify(c.uri)}\n`, { mode: 0o600 }); // JSON string = valid YAML
  await run(cmd, [`--config=${config}`, ...args], {}, opts);
};

export const mongodb = {
  schema,
  secrets: ["uri"] as const,
  test: async (c: Config) => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "backuper-"));
    // dumping a collection that doesn't exist connects and authenticates, and copies nothing
    await mongo("mongodump", c, tmp, [`--db=${c.database}`, "--collection=backuper_connection_test", "--archive=/dev/null"]).finally(() =>
      fs.rm(tmp, { recursive: true, force: true }),
    );
  },
  // the database tools can't list or count collections: the driver can
  inspect: async (c: Config): Promise<TargetTable[]> => {
    const client = new MongoClient(c.uri, { serverSelectionTimeoutMS: 10_000 });
    try {
      const db = client.db(c.database);
      const collections = await db.listCollections({ type: "collection" }, { nameOnly: true }).toArray();
      const names = collections.map((col) => col.name).filter((n) => !n.startsWith("system.")).sort();
      return await Promise.all(names.map(async (name) => ({ name, rows: await db.collection(name).countDocuments({}, { limit: ROW_CAP + 1 }) })));
    } finally {
      await client.close();
    }
  },
  collect: async (c: Config, tmp: string): Promise<Source> => {
    const file = path.join(tmp, `${c.database}.archive`);
    await mongo("mongodump", c, tmp, [`--db=${c.database}`, `--archive=${file}`]);
    return { file, name: `${c.database}.archive` };
  },
  /** Replaces the collections in the backup (--drop); the archive's database is renamed to the target's. */
  restore: async (c: Config, r: RestoreInput) => {
    const from = r.name.replace(/\.archive$/, ""); // collect() names it <database>.archive
    const ns = [`--nsInclude=${from}.*`, `--nsFrom=${from}.*`, `--nsTo=${c.database}.*`];
    // --archive with no file reads stdin, which lets us count progress
    await mongo("mongorestore", c, r.tmp, ["--archive", "--drop", ...ns], { output: r.output, input: { file: r.file, progress: r.progress } });
  },
};
