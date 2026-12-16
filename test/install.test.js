import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { cacheRoot, ensureFastfetch, sha256 } from "../lib/install.js";
import { makeTarGz, makeZip } from "./helpers.js";

const pathExecutable = process.platform === "win32" ? "fastfetch.exe" : "fastfetch";
const samePath = (actual, expected) =>
  assert.equal(process.platform === "win32" ? actual.toLowerCase() : actual, process.platform === "win32" ? expected.toLowerCase() : expected);
const linux = { platform: "linux", arch: "x64", libc: "glibc", libcVersion: "2.39" };

function setup(t, archive, file = "fastfetch-linux-amd64.tar.gz", target = "linux-amd64") {
  const cache = mkdtempSync(path.join(os.tmpdir(), "packfetch-cache-"));
  t.after(() => rmSync(cache, { recursive: true, force: true }));
  const requests = [];
  const manifest = {
    version: "9.9.9",
    downloadBase: "https://example.test/releases/9.9.9",
    assets: { [target]: { file, size: archive.length, sha256: sha256(archive) } },
  };
  const fetchArchive = async (url) => {
    requests.push(url);
    return archive;
  };
  return { cache, requests, manifest, fetchArchive, env: { PACKFETCH_CACHE_DIR: cache }, log: () => {} };
}

test("downloads, verifies, extracts, and caches fastfetch", async (t) => {
  const archive = makeTarGz([{ name: "fastfetch-linux-amd64/usr/bin/fastfetch", data: "bin", mode: 0o755 }]);
  const context = setup(t, archive);
  const first = await ensureFastfetch({ ...context, system: linux });
  assert.equal(first, path.join(context.cache, "9.9.9", "linux-amd64", "fastfetch-linux-amd64", "usr", "bin", "fastfetch"));
  assert.equal(readFileSync(first, "utf8"), "bin");
  assert.deepEqual(context.requests, ["https://example.test/releases/9.9.9/fastfetch-linux-amd64.tar.gz"]);

  const second = await ensureFastfetch({ ...context, system: linux });
  assert.equal(second, first);
  assert.equal(context.requests.length, 1);
});

test("finds fastfetch.exe in a Windows zip archive", async (t) => {
  const archive = makeZip([{ name: "fastfetch.exe", data: "exe" }, { name: "flashfetch.exe", data: "other" }]);
  const context = setup(t, archive, "fastfetch-windows-amd64.zip", "windows-amd64");
  const executable = await ensureFastfetch({ ...context, system: { platform: "win32", arch: "x64" } });
  assert.equal(path.basename(executable), "fastfetch.exe");
  assert.equal(readFileSync(executable, "utf8"), "exe");
});

test("rejects an archive with a wrong checksum", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/fastfetch", data: "bin" }]);
  const context = setup(t, archive);
  context.manifest.assets["linux-amd64"].sha256 = "0".repeat(64);
  await assert.rejects(ensureFastfetch({ ...context, system: linux }), /Checksum mismatch/);
});

test("rejects an archive without the fastfetch executable", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/other", data: "bin" }]);
  const context = setup(t, archive);
  await assert.rejects(ensureFastfetch({ ...context, system: linux }), /does not contain fastfetch/);
});

test("uses PACKFETCH_DOWNLOAD_BASE as the download mirror", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/fastfetch", data: "bin" }]);
  const context = setup(t, archive);
  context.env.PACKFETCH_DOWNLOAD_BASE = "https://mirror.test/ff/";
  await ensureFastfetch({ ...context, system: linux });
  assert.deepEqual(context.requests, ["https://mirror.test/ff/fastfetch-linux-amd64.tar.gz"]);
});

test("uses PACKFETCH_BINARY without a download", async (t) => {
  const context = setup(t, Buffer.alloc(0));
  context.env.PACKFETCH_BINARY = "/opt/fastfetch";
  assert.equal(await ensureFastfetch({ ...context, system: linux }), path.resolve("/opt/fastfetch"));
  assert.equal(context.requests.length, 0);
});

test("reports an unsupported platform", async (t) => {
  const context = setup(t, Buffer.alloc(0));
  await assert.rejects(ensureFastfetch({ ...context, system: { platform: "aix", arch: "ppc64" } }), /No prebuilt fastfetch/);
});

test("uses fastfetch from PATH on a platform without a prebuilt build", async (t) => {
  const context = setup(t, Buffer.alloc(0));
  writeFileSync(path.join(context.cache, pathExecutable), "");
  context.env.PATH = context.cache;
  samePath(await ensureFastfetch({ ...context, system: { platform: "aix", arch: "ppc64" } }), path.join(context.cache, pathExecutable));
});

test("refuses a macOS build that needs a newer macOS", async (t) => {
  const context = setup(t, Buffer.alloc(0), "fastfetch-macos-universal.tar.gz", "macos-universal");
  context.manifest.assets["macos-universal"].minOs = "26.0";
  const oldMac = { platform: "darwin", arch: "arm64", macosVersion: "15.5" };
  await assert.rejects(ensureFastfetch({ ...context, system: oldMac }), /needs macOS 26\.0 or later.*brew install fastfetch/);
  assert.equal(context.requests.length, 0);

  writeFileSync(path.join(context.cache, pathExecutable), "");
  context.env.PATH = context.cache;
  samePath(await ensureFastfetch({ ...context, system: oldMac }), path.join(context.cache, pathExecutable));
});

test("selects a cache directory for each platform", () => {
  assert.equal(cacheRoot({ PACKFETCH_CACHE_DIR: "/c" }, "linux", "/h"), path.resolve("/c"));
  assert.equal(cacheRoot({}, "linux", "/h"), path.join("/h", ".cache", "packfetch"));
  assert.equal(cacheRoot({ XDG_CACHE_HOME: "/x" }, "linux", "/h"), path.join("/x", "packfetch"));
  assert.equal(cacheRoot({}, "darwin", "/h"), path.join("/h", "Library", "Caches", "packfetch"));
  assert.equal(cacheRoot({ LOCALAPPDATA: "C:\\L" }, "win32", "/h"), path.join("C:\\L", "packfetch", "Cache"));
});
