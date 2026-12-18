import fs from "node:fs/promises";
import { z } from "zod";
import type { Source } from "./run.ts";

const schema = z.object({ path: z.string().trim().min(1) });
type Config = z.infer<typeof schema>;

export const dir = {
  schema,
  secrets: [] as const,
  test: async (c: Config) => {
    const stat = await fs.stat(c.path).catch(() => null);
    if (!stat?.isDirectory()) throw new Error(`${c.path} is not a folder on the server`);
  },
  collect: async (c: Config): Promise<Source> => ({ dir: c.path }),
};
