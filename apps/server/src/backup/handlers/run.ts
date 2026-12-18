// Shared by the handlers: what they hand to the zip, and running the dump tools.
import { spawn } from "node:child_process";
import { z } from "zod";

/** A folder (zipped as-is) or a single file to put in the zip. */
export type Source = { dir: string } | { file: string; name: string };

export const port = (fallback: number) => z.coerce.number().int().min(1).max(65535).default(fallback);

/**
 * Resolves with the command's output (stdout and stderr, last 2000 chars): dumps go to files, so it stays small.
 * timeout (ms) kills the command: for tests of tools with no connect timeout of their own.
 */
export const run = (cmd: string, args: string[], extraEnv: Record<string, string>, timeout?: number) =>
  new Promise<string>((resolve, reject) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...extraEnv }, stdio: ["ignore", "pipe", "pipe"], timeout });
    let output = "";
    const keep = (d: Buffer) => (output = (output + d).slice(-2000));
    p.stdout.on("data", keep);
    p.stderr.on("data", keep);
    p.on("error", (e: NodeJS.ErrnoException) =>
      reject(new Error(e.code === "ENOENT" ? `${cmd} is not installed on the server` : e.message)),
    );
    p.on("close", (code, signal) => {
      if (code === 0) return resolve(output);
      if (signal && timeout) return reject(new Error(`${cmd} timed out after ${timeout / 1000}s`));
      reject(new Error(output.trim() || `${cmd} exited with code ${code}`));
    });
  });
