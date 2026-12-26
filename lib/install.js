import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractArchive } from "./archive.js";
import { assetFileName, compareVersions, currentSystem, describeSystem, machoMinimumOs, meetsMinimumOs, resolveTarget } from "./platform.js";

const MARKER = ".packfetch-install.json";
const RELEASES_BASE = "https://github.com/fastfetch-cli/fastfetch/releases";

export function loadManifest() {
  return JSON.parse(readFileSync(new URL("../fastfetch.json", import.meta.url), "utf8"));
}

export function cacheRoot(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.PACKFETCH_CACHE_DIR) return path.resolve(env.PACKFETCH_CACHE_DIR);
  if (platform === "win32") return path.join(env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "packfetch", "Cache");
  if (platform === "darwin") return path.join(home, "Library", "Caches", "packfetch");
  return path.join(env.XDG_CACHE_HOME || path.join(home, ".cache"), "packfetch");
}

function isTruthy(value) {
  return /^(1|true|yes)$/i.test(String(value ?? "").trim());
}

function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function currentMarkerPath(root, target) {
  return path.join(root, `current-${target}.json`);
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

function readCurrent(root, target) {
  try {
    const pointer = JSON.parse(readFileSync(currentMarkerPath(root, target), "utf8"));
    if (typeof pointer.version !== "string" || !pointer.version) return undefined;
    const executable = readInstalled(path.join(root, pointer.version, target));
    if (!executable) return undefined;
    return {
      version: pointer.version,
      executable,
      checkedDate: typeof pointer.checkedDate === "string" ? pointer.checkedDate : undefined,
    };
  } catch {}
  return undefined;
}

function writeCurrent(root, target, version, checkedDate) {
  mkdirSync(root, { recursive: true });
  const temp = path.join(root, `.current-${target}-${process.pid}-${randomBytes(4).toString("hex")}.json`);
  try {
    writeFileSync(temp, JSON.stringify({ version, target, checkedDate }));
    renameSync(temp, currentMarkerPath(root, target));
  } finally {
    rmSync(temp, { force: true });
  }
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

export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function parseChecksums(text) {
  const checksums = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const match = line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
    if (match) checksums.set(match[2].replace(/^.*\//, ""), match[1].toLowerCase());
  }
  return checksums;
}

export function parseTagFromLocation(location) {
  if (!location) return undefined;
  const match = String(location).match(/\/releases\/tag\/([^/?#]+)/);
  return match ? decodeURIComponent(match[1]) : undefined;
}

export async function resolveLatestVersion() {
  const url = `${RELEASES_BASE}/latest`;
  let response;
  try {
    response = await fetch(url, { method: "HEAD", headers: { "user-agent": "packfetch" }, redirect: "manual" });
  } catch (error) {
    throw new Error(`Cannot resolve latest fastfetch release from ${url}: ${error.cause?.message ?? error.message}`);
  }
  const location = response.headers.get("location") || response.url;
  const tag = parseTagFromLocation(location);
  if (!tag) {
    throw new Error(`Cannot resolve latest fastfetch release from ${url}: HTTP ${response.status} ${response.statusText}`);
  }
  return tag;
}

async function download(url) {
  let response;
  try {
    response = await fetch(url, { headers: { "user-agent": "packfetch" }, redirect: "follow" });
  } catch (error) {
    throw new Error(`Cannot download ${url}: ${error.cause?.message ?? error.message}`);
  }
  if (!response.ok) throw new Error(`Cannot download ${url}: HTTP ${response.status} ${response.statusText}`);
  return Buffer.from(await response.arrayBuffer());
}

async function downloadChecksums(url) {
  let response;
  try {
    response = await fetch(url, { headers: { "user-agent": "packfetch" }, redirect: "follow" });
  } catch (error) {
    throw new Error(`Cannot download ${url}: ${error.cause?.message ?? error.message}`);
  }
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Cannot download ${url}: HTTP ${response.status} ${response.statusText}`);
  return parseChecksums(await response.text());
}

export async function ensureFastfetch({
  env = process.env,
  system = currentSystem(),
  resolveLatest = resolveLatestVersion,
  fetchArchive = download,
  fetchChecksums = downloadChecksums,
  log = (message) => process.stderr.write(`${message}\n`),
  now = () => new Date(),
  manifest = loadManifest(),
} = {}) {
  if (env.PACKFETCH_BINARY) return path.resolve(env.PACKFETCH_BINARY);

  const target = env.PACKFETCH_TARGET || resolveTarget(system);
  if (!target) {
    const systemFastfetch = env.PACKFETCH_TARGET ? undefined : findOnPath("fastfetch", env);
    if (systemFastfetch) return systemFastfetch;
    const hint = system.platform === "darwin" ? " (brew install fastfetch)" : "";
    throw new Error(
      `No prebuilt fastfetch is available for ${describeSystem(system)}. Install fastfetch with your package manager${hint}, or set PACKFETCH_BINARY to a fastfetch executable.`,
    );
  }

  const root = cacheRoot(env, system.platform);
  const requestedVersion = env.PACKFETCH_VERSION?.trim() || undefined;
  const mirror = env.PACKFETCH_DOWNLOAD_BASE?.replace(/\/+$/, "") || undefined;
  const forceUpdate = isTruthy(env.PACKFETCH_UPDATE);
  const autoUpdate = isTruthy(env.PACKFETCH_AUTO_UPDATE);
  const followLatest = !requestedVersion && !mirror;
  const today = localDate(now());

  const install = async (version) => {
    const versionDir = path.join(root, version);
    const installDir = path.join(versionDir, target);
    const installed = readInstalled(installDir);
    if (installed) return installed;

    const pinned = version === manifest.version;
    const asset = pinned ? manifest.assets[target] : undefined;
    if (pinned && !asset) throw new Error(`No prebuilt fastfetch ${version} is available for ${target}`);
    const fileName = asset?.file ?? assetFileName(target);
    const base = mirror || `${RELEASES_BASE}/download/${encodeURIComponent(version)}`;
    const url = `${base}/${fileName}`;
    log(`packfetch: downloading fastfetch ${version} for ${target}...`);
    const [archive, expectedSha256] = await Promise.all([
      fetchArchive(url),
      asset ? asset.sha256 : fetchChecksums(`${base}/SHA256SUMS.txt`).then((checksums) => checksums?.get(fileName)),
    ]);
    if (!expectedSha256) throw new Error(`No SHA-256 checksum for ${fileName} in fastfetch ${version}`);
    const actual = sha256(archive);
    if (actual !== expectedSha256) {
      throw new Error(`Checksum mismatch for ${fileName}: expected ${expectedSha256}, got ${actual}`);
    }

    mkdirSync(versionDir, { recursive: true });
    const staging = path.join(versionDir, `.${target}-${process.pid}-${randomBytes(4).toString("hex")}`);
    try {
      mkdirSync(staging);
      extractArchive(archive, fileName, staging);
      const executableName = target.startsWith("windows-") ? "fastfetch.exe" : "fastfetch";
      const executable = findExecutable(staging, executableName);
      if (!executable) throw new Error(`${fileName} does not contain ${executableName}`);

      if (!env.PACKFETCH_TARGET && system.platform === "darwin") {
        const minOs = machoMinimumOs(readFileSync(executable));
        if (!meetsMinimumOs(minOs, system)) {
          const systemFastfetch = findOnPath("fastfetch", env);
          if (systemFastfetch) return systemFastfetch;
          throw new Error(
            `The prebuilt fastfetch ${version} needs macOS ${minOs} or later, but this system has macOS ${system.macosVersion}. Install fastfetch with your package manager (brew install fastfetch), or set PACKFETCH_BINARY to a fastfetch executable.`,
          );
        }
      }

      const relative = path.relative(staging, executable);
      writeFileSync(path.join(staging, MARKER), JSON.stringify({ version, target, executable: relative }));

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
  };

  const current = followLatest ? readCurrent(root, target) : undefined;
  const newer = current && compareVersions(current.version, manifest.version) > 0 ? current : undefined;

  if (followLatest && (forceUpdate || (autoUpdate && current?.checkedDate !== today))) {
    try {
      const latest = await resolveLatest();
      const version = compareVersions(latest, manifest.version) > 0 ? latest : manifest.version;
      const executable = await install(version);
      writeCurrent(root, target, version, today);
      return executable;
    } catch (error) {
      if (forceUpdate) throw error;
    }
  }
  return newer?.executable ?? install(requestedVersion ?? manifest.version);
}
