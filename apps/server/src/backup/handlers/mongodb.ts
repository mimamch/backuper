import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { run, type Source } from "./run.ts";

// a connection string covers Atlas (mongodb+srv), replica sets and authSource
const schema = z.object({
  // blank on edit = keep the saved one (mergeSecrets)
  uri: z.string().trim().regex(/^(mongodb(\+srv)?:\/\/|$)/, "must start with mongodb:// or mongodb+srv://"),
  database: z.string().trim().min(1),
});
type Config = z.infer<typeof schema>;

/** mongodump reads the URI from a config file, so its password stays out of the process list. */
const mongodump = async (c: Config, tmp: string, args: string[]) => {
  const config = path.join(tmp, "mongodump.yaml");
  await fs.writeFile(config, `uri: ${JSON.stringify(c.uri)}\n`, { mode: 0o600 }); // JSON string = valid YAML
  await run("mongodump", [`--config=${config}`, `--db=${c.database}`, ...args], {});
};

export const mongodb = {
  schema,
  secrets: ["uri"] as const,
  test: async (c: Config) => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "backuper-"));
    // dumping a collection that doesn't exist connects and authenticates, and copies nothing
    await mongodump(c, tmp, ["--collection=backuper_connection_test", "--archive=/dev/null"]).finally(() =>
      fs.rm(tmp, { recursive: true, force: true }),
    );
  },
  collect: async (c: Config, tmp: string): Promise<Source> => {
    const file = path.join(tmp, `${c.database}.archive`);
    await mongodump(c, tmp, [`--archive=${file}`]);
    return { file, name: `${c.database}.archive` };
  },
};
