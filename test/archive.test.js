import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { extractArchive } from "../lib/archive.js";
import { makeTarGz, makeZip } from "./helpers.js";

function tempDir(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "packfetch-archive-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test("extracts a tar.gz archive with modes and long names", (t) => {
  const root = tempDir(t);
  const longName = `pkg/${"deep/".repeat(25)}file.txt`;
  const archive = makeTarGz([
    { name: "pkg/usr/bin/", directory: true },
    { name: "pkg/usr/bin/fastfetch", data: "binary", mode: 0o755 },
    { name: longName, data: "long" },
  ]);
  extractArchive(archive, "fastfetch-test.tar.gz", root);
  const executable = path.join(root, "pkg/usr/bin/fastfetch");
  assert.equal(readFileSync(executable, "utf8"), "binary");
  assert.equal(readFileSync(path.join(root, longName), "utf8"), "long");
  if (process.platform !== "win32") assert.equal(statSync(executable).mode & 0o777, 0o755);
});

test("extracts a zip archive with stored and deflated entries", (t) => {
  const root = tempDir(t);
  const archive = makeZip([
    { name: "presets/", data: "" },
    { name: "fastfetch.exe", data: "x".repeat(4096) },
    { name: "presets/all.jsonc", data: "{}", store: true },
  ]);
  extractArchive(archive, "fastfetch-test.zip", root);
  assert.equal(readFileSync(path.join(root, "fastfetch.exe"), "utf8"), "x".repeat(4096));
  assert.equal(readFileSync(path.join(root, "presets/all.jsonc"), "utf8"), "{}");
});

test("rejects archive entries outside the target directory", (t) => {
  const root = tempDir(t);
  assert.throws(() => extractArchive(makeTarGz([{ name: "../evil", data: "x" }]), "a.tar.gz", root), /Unsafe/);
  assert.throws(() => extractArchive(makeZip([{ name: "/abs/evil", data: "x" }]), "a.zip", root), /Unsafe/);
  assert.throws(() => extractArchive(makeZip([{ name: "a/../../evil", data: "x" }]), "a.zip", root), /Unsafe/);
});

test("rejects an unknown archive format", (t) => {
  assert.throws(() => extractArchive(Buffer.alloc(0), "a.7z", tempDir(t)), /Unsupported archive format/);
});
