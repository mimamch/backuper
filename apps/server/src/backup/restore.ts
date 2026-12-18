// Restores a backup into a database the user types in, with a live log and progress for the dashboard.
// Jobs live in memory: the dashboard follows one while it runs, the Activity page keeps the outcome.
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { now } from "../db/index.ts";
import { env } from "../env.ts";
import { log } from "../log.ts";
import { downloadObject, type Storage } from "../storage.ts";
import { describeTarget, restore, type PlanConfig } from "./handlers.ts";
import { run } from "./handlers/run.ts";

export type RestoreState = {
  id: string;
  backup: string;
  target: string;
  status: "running" | "success" | "failed";
  phase: "download" | "extract" | "restore";
  /** of the current phase; null = unknown */
  percent: number | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
};
export type RestoreEvent = { line: string } | { state: RestoreState };

type Job = { state: RestoreState; lines: string[]; partial: string; listeners: Set<(e: RestoreEvent) => void> };

const jobs = new Map<string, Job>();
const MAX_LINES = 2000;
const KEEP_JOBS = 20;
// ponytail: one restore at a time, server-wide; a per-target lock if parallel restores are ever needed
let busy = false;

const emit = (job: Job, e: RestoreEvent) => job.listeners.forEach((l) => l(e));
const setState = (job: Job, patch: Partial<RestoreState>) => {
  Object.assign(job.state, patch);
  emit(job, { state: { ...job.state } });
};
/** Tools write in arbitrary chunks: emit whole lines (\r too: progress bars redraw with it). */
const write = (job: Job, text: string) => {
  const parts = (job.partial + text).split(/\r?\n|\r/);
  job.partial = parts.pop()!;
  for (const line of parts.filter(Boolean)) {
    job.lines.push(line);
    if (job.lines.length > MAX_LINES) job.lines.shift();
    emit(job, { line });
  }
};
/** Our own lines, kept apart from a tool's unfinished one. */
const say = (job: Job, text: string) => write(job, `\nbackuper: ${text}\n`);
/** Percent of the current phase, sent only when the whole number changes. */
const setProgress = (job: Job, fraction: number) => {
  const percent = Math.floor(Math.min(fraction, 1) * 100);
  if (percent !== job.state.percent) setState(job, { percent });
};

/** Snapshot plus updates; null when the job is unknown (finished long ago, or the server restarted). */
export const watchRestore = (id: string, listener: (e: RestoreEvent) => void) => {
  const job = jobs.get(id);
  if (!job) return null;
  job.listeners.add(listener);
  return { state: { ...job.state }, lines: [...job.lines], stop: () => job.listeners.delete(listener) };
};

/** Starts a restore in the background and returns its id. Throws if another restore is running. */
export const startRestore = (backup: { key: string; storage: Storage; plan: string }, target: PlanConfig, actor: string) => {
  if (busy) throw new Error("Another restore is running; wait for it to finish");
  busy = true;
  const id = randomUUID();
  const job: Job = {
    state: { id, backup: backup.key, target: describeTarget(target), status: "running", phase: "download", percent: 0, error: null, started_at: now(), finished_at: null },
    lines: [],
    partial: "",
    listeners: new Set(),
  };
  jobs.set(id, job);
  for (const old of [...jobs.keys()].slice(0, -KEEP_JOBS)) if (jobs.get(old)!.state.status !== "running") jobs.delete(old);

  const what = `${backup.plan}: restore of ${backup.key} into ${job.state.target}`;
  log("info", "restore", `${what} started`, actor);
  let tmp: string | null = null;
  (async () => {
    try {
      tmp = await fs.mkdtemp(path.join(env.DATA_DIR, "tmp-"));
      const zip = path.join(tmp, "backup.zip");
      say(job, `downloading ${backup.key}`);
      const file = await downloadObject(backup.storage, backup.key);
      let got = 0;
      const body = Readable.fromWeb(file.body as never);
      body.on("data", (d: Buffer) => file.size && setProgress(job, (got += d.length) / file.size));
      await pipeline(body, createWriteStream(zip));

      setState(job, { phase: "extract", percent: null });
      say(job, "unzipping");
      const out = path.join(tmp, "out");
      // every database backup holds exactly one dump file
      const names = (await run("unzip", ["-Z1", zip], {})).split("\n").filter((n) => n && !n.endsWith("/"));
      if (names.length !== 1) throw new Error(`Expected one dump file in the zip, found ${names.length}`);
      await run("unzip", ["-q", "-o", zip, "-d", out], {});
      await fs.rm(zip); // halves the disk the restore needs

      setState(job, { phase: "restore", percent: 0 });
      say(job, `restoring ${names[0]} into ${job.state.target}`);
      await restore(target, {
        file: path.join(out, names[0]!),
        name: path.basename(names[0]!),
        tmp,
        output: (t) => write(job, t),
        progress: (f) => setProgress(job, f),
      });
      say(job, "restore finished");
      setState(job, { status: "success", percent: 100, finished_at: now() });
      log("info", "restore", `${what} finished`, actor);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      say(job, "restore failed"); // the tool's output above, or the error below, says why
      setState(job, { status: "failed", error: message, finished_at: now() });
      log("error", "restore", `${what} failed: ${message}`, actor);
    } finally {
      if (tmp) await fs.rm(tmp, { recursive: true, force: true });
      busy = false;
    }
  })();
  return id;
};
