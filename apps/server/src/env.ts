import { fileURLToPath } from "node:url";
import { z } from "zod";

const emptyAsUndefined = (v: unknown) => (v === "" ? undefined : v);

export const env = z
  .object({
    NODE_ENV: z.enum(["development", "production"]).default("development"),
    PORT: z.coerce.number().default(5555),
    /** SQLite database + temporary files while a backup runs. */
    DATA_DIR: z.string().default("./data"),
    /** postgres://user:pass@host:5432/db — leave empty to use SQLite in DATA_DIR. */
    DATABASE_URL: z.preprocess(emptyAsUndefined, z.string().optional()),
    /** Postgres schema for backuper's tables, created if missing. */
    DATABASE_SCHEMA: z.preprocess(emptyAsUndefined, z.string().default("public")),
    /** v1 config.yaml (and its logs/ folder next to it), imported once into an empty database. */
    CONFIG_FILE: z.string().default("./config.yaml"),
    /** Built dashboard (apps/web/dist). */
    WEB_DIST: z.string().default(fileURLToPath(new URL("../../web/dist", import.meta.url))),
    /** Set by `pnpm dev`: browser visits are redirected to the Vite dev server (hot reload). */
    WEB_DEV_URL: z.preprocess(emptyAsUndefined, z.string().url().optional()),
  })
  .parse(process.env);
