// Shared by the handlers: what they hand to the zip, and running the dump/restore tools.
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { z } from "zod";

/** A folder (zipped as-is) or a single file to put in the zip. */
export type Source = { dir: string } | { file: string; name: string };

/** A backup file unzipped for a restore, and where to report what happens. */
export type RestoreInput = {
  file: string;
  /** its name in the zip, e.g. "app.archive" */
  name: string;
  /** a scratch folder, removed afterwards */
  tmp: string;
  output: (text: string) => void;
  /** 0..1 */
  progress: (fraction: number) => void;
};

/** What a restore target already holds: one table or collection and its rows, counted up to ROW_CAP + 1. */
export type TargetTable = { name: string; rows: number | null };
export const ROW_CAP = 10_000;

export const port = (fallback: number) => z.coerce.number().int().min(1).max(65535).default(fallback);

type RunOptions = {
  /** ms; kills the command: for tests of tools with no connect timeout of their own */
  timeout?: number;
  /** every chunk of stdout/stderr, as it arrives */
  output?: (text: string) => void;
  /** a file fed to stdin, with how much of it was read so far (0..1) */
  input?: { file: string; progress: (fraction: number) => void };
};

/** Resolves with the command's output (stdout and stderr, last 2000 chars): dumps go to files, so it stays small. */
export const run = async (cmd: string, args: string[], extraEnv: Record<string, string>, opts: RunOptions = {}) => {
  const inputSize = opts.input ? (await stat(opts.input.file)).size : 0;
  return new Promise<string>((resolve, reject) => {
    const { timeout, input } = opts;
    const p = spawn(cmd, args, { env: { ...process.env, ...extraEnv }, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"], timeout });
    let output = "";
    const keep = (d: Buffer) => {
      output = (output + d).slice(-2000);
      opts.output?.(String(d));
    };
    p.stdout!.on("data", keep);
    p.stderr!.on("data", keep);
    if (input) {
      let read = 0;
      const file = createReadStream(input.file);
      file.on("data", (d) => input.progress(inputSize ? (read += d.length) / inputSize : 1));
      // a tool that exits early closes stdin (EPIPE): its exit code and output say why
      p.stdin!.on("error", () => {});
      file.on("error", (e) => {
        p.kill();
        reject(e);
      });
      file.pipe(p.stdin!);
    }
    p.on("error", (e: NodeJS.ErrnoException) =>
      reject(new Error(e.code === "ENOENT" ? `${cmd} is not installed on the server` : e.message)),
    );
    p.on("close", (code, signal) => {
      if (code === 0) return resolve(output);
      if (signal && timeout) return reject(new Error(`${cmd} timed out after ${timeout / 1000}s`));
      reject(new Error(output.trim() || `${cmd} exited with code ${code}`));
    });
  });
};
