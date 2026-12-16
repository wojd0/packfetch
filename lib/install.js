import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractArchive } from "./archive.js";
import { currentSystem, describeSystem, resolveTarget } from "./platform.js";

const MARKER = ".jsfetch-install.json";

export function loadManifest() {
  return JSON.parse(readFileSync(new URL("../fastfetch.json", import.meta.url), "utf8"));
}

export function cacheRoot(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.JSFETCH_CACHE_DIR) return path.resolve(env.JSFETCH_CACHE_DIR);
  if (platform === "win32") return path.join(env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "jsfetch", "Cache");
  if (platform === "darwin") return path.join(home, "Library", "Caches", "jsfetch");
  return path.join(env.XDG_CACHE_HOME || path.join(home, ".cache"), "jsfetch");
}

function findExecutable(root, name) {
  const pending = [root];
  while (pending.length) {
    const directory = pending.shift();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (entry.isFile() && entry.name === name) return full;
    }
  }
  return undefined;
}

function readInstalled(installDir) {
  try {
    const marker = JSON.parse(readFileSync(path.join(installDir, MARKER), "utf8"));
    const executable = path.join(installDir, marker.executable);
    if (statSync(executable).isFile()) return executable;
  } catch {}
  return undefined;
}

export function findOnPath(name, env = process.env, platform = process.platform) {
  const extensions = platform === "win32" ? (env.PATHEXT || ".EXE").split(";").filter(Boolean) : [""];
  const delimiter = platform === "win32" ? ";" : ":";
  for (const directory of (env.PATH || env.Path || "").split(delimiter)) {
    if (!directory) continue;
    for (const extension of extensions) {
      const candidate = path.join(directory, name + extension);
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch {}
    }
  }
  return undefined;
}

function formatSize(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

async function download(url) {
  let response;
  try {
    response = await fetch(url, { headers: { "user-agent": "jsfetch" }, redirect: "follow" });
  } catch (error) {
    throw new Error(`Cannot download ${url}: ${error.cause?.message ?? error.message}`);
  }
  if (!response.ok) throw new Error(`Cannot download ${url}: HTTP ${response.status} ${response.statusText}`);
  return Buffer.from(await response.arrayBuffer());
}

export async function ensureFastfetch({
  env = process.env,
  system = currentSystem(),
  manifest = loadManifest(),
  fetchArchive = download,
  log = (message) => process.stderr.write(`${message}\n`),
} = {}) {
  if (env.JSFETCH_BINARY) return path.resolve(env.JSFETCH_BINARY);

  const target = env.JSFETCH_TARGET || resolveTarget(system);
  const asset = target && manifest.assets[target];
  if (!asset) {
    const systemFastfetch = env.JSFETCH_TARGET ? undefined : findOnPath("fastfetch", env, system.platform);
    if (systemFastfetch) return systemFastfetch;
    throw new Error(
      `No prebuilt fastfetch ${manifest.version} is available for ${describeSystem(system)}. ` +
        "Install fastfetch with your package manager, or set JSFETCH_BINARY to a fastfetch executable.",
    );
  }

  const versionDir = path.join(cacheRoot(env), manifest.version);
  const installDir = path.join(versionDir, target);
  const installed = readInstalled(installDir);
  if (installed) return installed;

  const base = (env.JSFETCH_DOWNLOAD_BASE || manifest.downloadBase).replace(/\/+$/, "");
  const url = `${base}/${asset.file}`;
  log(`jsfetch: downloading fastfetch ${manifest.version} for ${target} (${formatSize(asset.size)})...`);
  const archive = await fetchArchive(url);
  const actual = sha256(archive);
  if (actual !== asset.sha256) {
    throw new Error(`Checksum mismatch for ${asset.file}: expected ${asset.sha256}, got ${actual}`);
  }

  mkdirSync(versionDir, { recursive: true });
  const staging = path.join(versionDir, `.${target}-${process.pid}-${randomBytes(4).toString("hex")}`);
  try {
    mkdirSync(staging);
    extractArchive(archive, asset.file, staging);
    const executableName = target.startsWith("windows-") ? "fastfetch.exe" : "fastfetch";
    const executable = findExecutable(staging, executableName);
    if (!executable) throw new Error(`${asset.file} does not contain ${executableName}`);
    const relative = path.relative(staging, executable);
    writeFileSync(path.join(staging, MARKER), JSON.stringify({ version: manifest.version, target, executable: relative }));

    if (existsSync(installDir)) rmSync(installDir, { recursive: true, force: true });
    try {
      renameSync(staging, installDir);
    } catch (error) {
      const winner = readInstalled(installDir);
      if (winner) return winner;
      throw error;
    }
    return path.join(installDir, relative);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
