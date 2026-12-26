import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { cacheRoot, ensureFastfetch, loadManifest, parseChecksums, parseTagFromLocation, sha256 } from "../lib/install.js";
import { assetFileName } from "../lib/platform.js";
import { makeTarGz, makeZip } from "./helpers.js";

const pathExecutable = process.platform === "win32" ? "fastfetch.exe" : "fastfetch";
const samePath = (actual, expected) =>
  assert.equal(process.platform === "win32" ? actual.toLowerCase() : actual, process.platform === "win32" ? expected.toLowerCase() : expected);
const linux = { platform: "linux", arch: "x64", libc: "glibc", libcVersion: "2.39" };

function thinMacho(major, minor = 0) {
  const slice = Buffer.alloc(64);
  slice.writeUInt32LE(0xfeedfacf, 0);
  slice.writeUInt32LE(1, 16);
  slice.writeUInt32LE(0x32, 32);
  slice.writeUInt32LE(24, 36);
  slice.writeUInt32LE((major << 16) | (minor << 8), 44);
  return slice;
}

function setup(t, archive, { file = "fastfetch-linux-amd64.tar.gz", version = "9.9.9", includeChecksums = true, pinned = "2.72.0" } = {}) {
  const cache = mkdtempSync(path.join(os.tmpdir(), "packfetch-cache-"));
  t.after(() => rmSync(cache, { recursive: true, force: true }));
  const requests = [];
  let resolveCount = 0;
  let currentVersion = version;
  const resolveLatest = async () => {
    resolveCount += 1;
    return currentVersion;
  };
  const fetchArchive = async (url) => {
    requests.push(url);
    return archive;
  };
  const fetchChecksums = async () => (includeChecksums ? new Map([[file, sha256(archive)]]) : undefined);
  const target = file.replace(/^fastfetch-/, "").replace(/\.(tar\.gz|zip)$/, "");
  return {
    cache,
    requests,
    get resolveCount() {
      return resolveCount;
    },
    setVersion(next) {
      currentVersion = next;
    },
    resolveLatest,
    fetchArchive,
    fetchChecksums,
    manifest: { version: pinned, releasesUrl: "https://releases.test", assets: { [target]: { file, sha256: sha256(archive) } } },
    env: { PACKFETCH_CACHE_DIR: cache },
    log: () => {},
  };
}

test("downloads the pinned release, verifies the pinned hash, and never asks for the latest release", async (t) => {
  const archive = makeTarGz([{ name: "fastfetch-linux-amd64/usr/bin/fastfetch", data: "bin", mode: 0o755 }]);
  const context = setup(t, archive, { includeChecksums: false });
  const first = await ensureFastfetch({ ...context, system: linux });
  assert.equal(first, path.join(context.cache, "2.72.0", "linux-amd64", "fastfetch-linux-amd64", "usr", "bin", "fastfetch"));
  assert.equal(readFileSync(first, "utf8"), "bin");
  assert.deepEqual(context.requests, ["https://releases.test/download/2.72.0/fastfetch-linux-amd64.tar.gz"]);

  const second = await ensureFastfetch({ ...context, system: linux });
  assert.equal(second, first);
  assert.equal(context.requests.length, 1);
  assert.equal(context.resolveCount, 0);
});

test("rejects a download that does not match the pinned hash, even if SHA256SUMS.txt agrees with it", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/fastfetch", data: "bin" }]);
  const context = setup(t, archive);
  context.manifest.assets["linux-amd64"].sha256 = "0".repeat(64);
  await assert.rejects(ensureFastfetch({ ...context, system: linux }), /Checksum mismatch/);
});

test("replaces a cached newer release once the pinned release catches up", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/fastfetch", data: "bin", mode: 0o755 }]);
  const context = setup(t, archive, { version: "2.73.1" });
  await ensureFastfetch({ ...context, env: { ...context.env, PACKFETCH_UPDATE: "1" }, system: linux });

  const upgraded = await ensureFastfetch({ ...context, manifest: { ...context.manifest, version: "2.74.0" }, system: linux });
  assert.ok(upgraded.includes(path.join("2.74.0", "linux-amd64")));
});

test("does not go below the pinned release when the latest release is older", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/fastfetch", data: "bin", mode: 0o755 }]);
  const context = setup(t, archive, { version: "2.70.0" });
  const updated = await ensureFastfetch({ ...context, env: { ...context.env, PACKFETCH_UPDATE: "1" }, system: linux });
  assert.ok(updated.includes(path.join("2.72.0", "linux-amd64")));
});

test("refuses a release without a checksum", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/fastfetch", data: "bin" }]);
  const context = setup(t, archive, { includeChecksums: false });
  context.env.PACKFETCH_VERSION = "2.70.0";
  await assert.rejects(ensureFastfetch({ ...context, system: linux }), /No SHA-256 checksum/);
});

test("ships a pinned hash for each release asset", () => {
  const manifest = loadManifest();
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.releasesUrl, "https://github.com/fastfetch-cli/fastfetch/releases");
  for (const [target, asset] of Object.entries(manifest.assets)) {
    assert.equal(asset.file, assetFileName(target));
    assert.match(asset.sha256, /^[0-9a-f]{64}$/);
  }
});

test("updates cached version when PACKFETCH_UPDATE=1", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/fastfetch", data: "bin", mode: 0o755 }]);
  const context = setup(t, archive, { version: "2.72.0" });
  const first = await ensureFastfetch({ ...context, system: linux });
  assert.ok(first.includes(path.join("2.72.0", "linux-amd64")));

  context.setVersion("2.73.1");
  const updated = await ensureFastfetch({ ...context, env: { ...context.env, PACKFETCH_UPDATE: "1" }, system: linux });
  assert.ok(updated.includes(path.join("2.73.1", "linux-amd64")));
  assert.equal(context.resolveCount, 1);

  const cached = await ensureFastfetch({ ...context, system: linux });
  assert.equal(cached, updated);
  assert.equal(context.resolveCount, 1);
});

test("does not auto-update by default on a new day", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/fastfetch", data: "bin", mode: 0o755 }]);
  const context = setup(t, archive, { version: "2.72.0" });
  let day = new Date("2026-12-20T10:00:00");
  const now = () => day;

  const first = await ensureFastfetch({ ...context, system: linux, now });
  context.setVersion("2.73.1");
  day = new Date("2026-12-21T10:00:00");

  const nextDay = await ensureFastfetch({ ...context, system: linux, now });
  assert.equal(nextDay, first);
  assert.equal(context.resolveCount, 0);
});

test("checks for updates once per day when PACKFETCH_AUTO_UPDATE=1", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/fastfetch", data: "bin", mode: 0o755 }]);
  const context = setup(t, archive, { version: "2.72.0" });
  const env = { ...context.env, PACKFETCH_AUTO_UPDATE: "1" };
  let day = new Date("2026-12-20T10:00:00");
  const now = () => day;

  const first = await ensureFastfetch({ ...context, env, system: linux, now });
  assert.ok(first.includes(path.join("2.72.0", "linux-amd64")));
  assert.equal(context.resolveCount, 1);

  // Same day: does not re-check
  context.setVersion("2.73.1");
  const sameDay = await ensureFastfetch({ ...context, env, system: linux, now });
  assert.equal(sameDay, first);
  assert.equal(context.resolveCount, 1);

  // Next day: checks and updates to 2.73.1
  day = new Date("2026-12-21T08:00:00");
  const nextDay = await ensureFastfetch({ ...context, env, system: linux, now });
  assert.ok(nextDay.includes(path.join("2.73.1", "linux-amd64")));
  assert.equal(context.resolveCount, 2);

  // Later on that same next day: does not re-check
  const laterNextDay = await ensureFastfetch({ ...context, env, system: linux, now });
  assert.equal(laterNextDay, nextDay);
  assert.equal(context.resolveCount, 2);

  // Third day, no newer version: checks once, then caches the check for the rest of the day
  day = new Date("2026-12-22T09:00:00");
  const thirdDay = await ensureFastfetch({ ...context, env, system: linux, now });
  assert.equal(thirdDay, nextDay);
  assert.equal(context.resolveCount, 3);
  assert.equal(context.requests.length, 2);

  const laterThirdDay = await ensureFastfetch({ ...context, env, system: linux, now });
  assert.equal(laterThirdDay, nextDay);
  assert.equal(context.resolveCount, 3);
});

test("falls back to cached binary if daily auto-update check fails, unless PACKFETCH_UPDATE=1", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/fastfetch", data: "bin", mode: 0o755 }]);
  const context = setup(t, archive, { version: "2.72.0" });
  const env = { ...context.env, PACKFETCH_AUTO_UPDATE: "1" };
  let day = new Date("2026-12-20T10:00:00");
  const now = () => day;

  const first = await ensureFastfetch({ ...context, env, system: linux, now });
  assert.ok(first.includes(path.join("2.72.0", "linux-amd64")));

  day = new Date("2026-12-21T10:00:00");
  const offline = {
    ...context,
    resolveLatest: async () => {
      throw new Error("network down");
    },
  };
  const fallback = await ensureFastfetch({ ...offline, env, system: linux, now });
  assert.equal(fallback, first);

  await assert.rejects(
    ensureFastfetch({ ...offline, env: { ...env, PACKFETCH_UPDATE: "1" }, system: linux, now }),
    /network down/,
  );
});

test("falls back to the pinned release if the first auto-update check fails", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/fastfetch", data: "bin", mode: 0o755 }]);
  const context = setup(t, archive);
  const resolveLatest = async () => {
    throw new Error("network down");
  };
  const executable = await ensureFastfetch({ ...context, resolveLatest, env: { ...context.env, PACKFETCH_AUTO_UPDATE: "1" }, system: linux });
  assert.ok(executable.includes(path.join("2.72.0", "linux-amd64")));
});

test("uses PACKFETCH_VERSION with SHA256SUMS.txt without asking for the latest release or changing the default", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/fastfetch", data: "bin", mode: 0o755 }]);
  const context = setup(t, archive);
  const standard = await ensureFastfetch({ ...context, system: linux });

  const requested = await ensureFastfetch({ ...context, env: { ...context.env, PACKFETCH_VERSION: "2.70.0" }, system: linux });
  assert.ok(requested.includes("2.70.0"));
  assert.equal(context.resolveCount, 0);

  assert.equal(await ensureFastfetch({ ...context, system: linux }), standard);
});

test("finds fastfetch.exe in a Windows zip archive", async (t) => {
  const archive = makeZip([
    { name: "fastfetch.exe", data: "exe" },
    { name: "flashfetch.exe", data: "other" },
  ]);
  const context = setup(t, archive, { file: "fastfetch-windows-amd64.zip" });
  const executable = await ensureFastfetch({ ...context, system: { platform: "win32", arch: "x64" } });
  assert.equal(path.basename(executable), "fastfetch.exe");
  assert.equal(readFileSync(executable, "utf8"), "exe");
});

test("rejects an archive without the fastfetch executable", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/other", data: "bin" }]);
  const context = setup(t, archive);
  await assert.rejects(ensureFastfetch({ ...context, system: linux }), /does not contain fastfetch/);
});

test("downloads the pinned release from PACKFETCH_DOWNLOAD_BASE and verifies the pinned hash", async (t) => {
  const archive = makeTarGz([{ name: "x/usr/bin/fastfetch", data: "bin" }]);
  const context = setup(t, archive, { includeChecksums: false });
  context.env.PACKFETCH_DOWNLOAD_BASE = "https://mirror.test/ff/";
  await ensureFastfetch({ ...context, system: linux });
  assert.deepEqual(context.requests, ["https://mirror.test/ff/fastfetch-linux-amd64.tar.gz"]);
  assert.equal(context.resolveCount, 0);
});

test("uses PACKFETCH_BINARY without a download", async (t) => {
  const context = setup(t, Buffer.alloc(0));
  context.env.PACKFETCH_BINARY = "/opt/fastfetch";
  assert.equal(await ensureFastfetch({ ...context, system: linux }), path.resolve("/opt/fastfetch"));
  assert.equal(context.requests.length, 0);
  assert.equal(context.resolveCount, 0);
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
  samePath(await ensureFastfetch({ ...context, system: { platform: "win32", arch: "ia32" } }), path.join(context.cache, pathExecutable));
});

test("refuses a macOS build that needs a newer macOS and falls back to PATH", async (t) => {
  const archive = makeTarGz([{ name: "ff/usr/bin/fastfetch", data: thinMacho(26, 0), mode: 0o755 }]);
  const context = setup(t, archive, { file: "fastfetch-macos-universal.tar.gz" });
  const oldMac = { platform: "darwin", arch: "arm64", macosVersion: "15.5" };
  await assert.rejects(ensureFastfetch({ ...context, system: oldMac }), /needs macOS 26\.0 or later.*brew install fastfetch/);

  writeFileSync(path.join(context.cache, pathExecutable), "");
  context.env.PATH = context.cache;
  samePath(await ensureFastfetch({ ...context, system: oldMac }), path.join(context.cache, pathExecutable));
});

test("parses release tags and SHA256SUMS.txt", () => {
  assert.equal(parseTagFromLocation("https://github.com/fastfetch-cli/fastfetch/releases/tag/2.73.1"), "2.73.1");
  assert.equal(parseTagFromLocation("https://github.com/fastfetch-cli/fastfetch/releases/latest"), undefined);
  const sums = parseChecksums(`${"a".repeat(64)}  fastfetch-linux-amd64.tar.gz\n${"B".repeat(64)} *dir/fastfetch-windows-amd64.zip\n`);
  assert.equal(sums.get("fastfetch-linux-amd64.tar.gz"), "a".repeat(64));
  assert.equal(sums.get("fastfetch-windows-amd64.zip"), "b".repeat(64));
});

test("selects a cache directory for each platform", () => {
  assert.equal(cacheRoot({ PACKFETCH_CACHE_DIR: "/c" }, "linux", "/h"), path.resolve("/c"));
  assert.equal(cacheRoot({}, "linux", "/h"), path.join("/h", ".cache", "packfetch"));
  assert.equal(cacheRoot({ XDG_CACHE_HOME: "/x" }, "linux", "/h"), path.join("/x", "packfetch"));
  assert.equal(cacheRoot({}, "darwin", "/h"), path.join("/h", "Library", "Caches", "packfetch"));
  assert.equal(cacheRoot({ LOCALAPPDATA: "C:\\L" }, "win32", "/h"), path.join("C:\\L", "packfetch", "Cache"));
});
