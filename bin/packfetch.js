#!/usr/bin/env node
import { spawn } from "node:child_process";
import os from "node:os";
import { ensureFastfetch } from "../lib/install.js";

let executable;
try {
  executable = await ensureFastfetch();
} catch (error) {
  process.stderr.write(`packfetch: ${error.message}\n`);
  process.exit(1);
}

const child = spawn(executable, process.argv.slice(2), { stdio: "inherit", windowsHide: false });

const forward = (signal) => {
  if (!child.killed) child.kill(signal);
};
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => forward(signal));

child.on("error", (error) => {
  process.stderr.write(`packfetch: cannot start ${executable}: ${error.message}\n`);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) process.exit(128 + (os.constants.signals[signal] ?? 1));
  process.exit(code ?? 1);
});
