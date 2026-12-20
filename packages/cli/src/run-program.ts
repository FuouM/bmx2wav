import { spawn } from "node:child_process";
import type { ProgramRunner } from "@bmx2wav/core";

/** Splits a Windows-style command line into arguments ("quoted parts" keep their spaces). */
export function splitCommandLine(line: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  let any = false;
  for (const c of line) {
    if (c === '"') {
      quoted = !quoted;
      any = true;
    } else if (!quoted && (c === " " || c === "\t")) {
      if (any) out.push(current);
      current = "";
      any = false;
    } else {
      current += c;
      any = true;
    }
  }
  if (any) out.push(current);
  return out;
}

/** The after-process: starts the program, optionally hidden and optionally waiting for it. */
export const runProgram: ProgramRunner = (file, args, cwd, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, splitCommandLine(args), {
      cwd: cwd === "" ? undefined : cwd,
      stdio: options.wait ? "inherit" : "ignore",
      detached: !options.wait,
      windowsHide: options.background,
    });
    child.on("error", reject);
    if (options.wait) {
      child.on("exit", () => resolve());
    } else {
      child.unref();
      resolve();
    }
  });
