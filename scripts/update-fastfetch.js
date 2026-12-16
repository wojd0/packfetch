#!/usr/bin/env node
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractArchive } from "../lib/archive.js";

const repo = "fastfetch-cli/fastfetch";
const manifestUrl = new URL("../fastfetch.json", import.meta.url);

const targets = [
  "android-aarch64",
  "android-amd64",
  "android-armv7-a",
  "freebsd-amd64",
  "linux-aarch64",
  "linux-aarch64-polyfilled",
  "linux-amd64",
  "linux-amd64-polyfilled",
  "linux-armv7l",
  "linux-i686",
  "linux-ppc64le",
  "linux-riscv64",
  "linux-s390x",
  "macos-universal",
  "musl-amd64",
  "netbsd-amd64",
  "omnios-amd64",
  "openbsd-amd64",
  "solaris-amd64",
  "windows-aarch64",
  "windows-amd64",
];

async function getRelease(tag) {
  const path = tag ? `tags/${encodeURIComponent(tag)}` : "latest";
  const headers = { accept: "application/vnd.github+json", "user-agent": "packfetch-update-script" };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/${path}`, { headers });
  if (!response.ok) throw new Error(`GitHub API request failed: ${response.status} ${response.statusText}`);
  return response.json();
}

async function getChecksums(release) {
  const asset = release.assets.find((item) => item.name === "SHA256SUMS.txt");
  if (!asset) return new Map();
  const response = await fetch(asset.browser_download_url);
  if (!response.ok) throw new Error(`Cannot download SHA256SUMS.txt: ${response.status}`);
  const checksums = new Map();
  for (const line of (await response.text()).split("\n")) {
    const match = line.trim().match(/^([0-9a-f]{64})\s+\*?(.+)$/i);
    if (match) checksums.set(match[2].replace(/^.*\//, ""), match[1].toLowerCase());
  }
  return checksums;
}

function pickAsset(release, target) {
  const preferred = target.startsWith("windows-") ? [".zip"] : [".tar.gz", ".zip"];
  for (const extension of preferred) {
    const asset = release.assets.find((item) => item.name === `fastfetch-${target}${extension}`);
    if (asset) return asset;
  }
  return undefined;
}

export function machoMinimumOs(buffer) {
  const versions = [];
  const readSlice = (slice) => {
    if (slice.readUInt32LE(0) !== 0xfeedfacf) return;
    const commandCount = slice.readUInt32LE(16);
    let offset = 32;
    for (let index = 0; index < commandCount; index++) {
      const command = slice.readUInt32LE(offset);
      const size = slice.readUInt32LE(offset + 4);
      let encoded;
      if (command === 0x32) encoded = slice.readUInt32LE(offset + 12);
      if (command === 0x24) encoded = slice.readUInt32LE(offset + 8);
      if (encoded !== undefined) versions.push(`${encoded >>> 16}.${(encoded >>> 8) & 0xff}`);
      offset += size;
    }
  };
  if (buffer.readUInt32BE(0) === 0xcafebabe) {
    const count = buffer.readUInt32BE(4);
    for (let index = 0; index < count; index++) {
      const entry = 8 + index * 20;
      const start = buffer.readUInt32BE(entry + 8);
      readSlice(buffer.subarray(start, start + buffer.readUInt32BE(entry + 12)));
    }
  } else {
    readSlice(buffer);
  }
  return versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
}

async function findFile(directory, name) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const found = await findFile(full, name);
      if (found) return found;
    } else if (entry.name === name) {
      return full;
    }
  }
  return undefined;
}

async function readMinimumMacos(url, file, sha256) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Cannot download ${url}: ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  const { createHash } = await import("node:crypto");
  if (createHash("sha256").update(archive).digest("hex") !== sha256) throw new Error(`Checksum mismatch for ${file}`);
  const directory = await mkdtemp(path.join(os.tmpdir(), "packfetch-update-"));
  try {
    extractArchive(archive, file, directory);
    const executable = await findFile(directory, "fastfetch");
    if (!executable) throw new Error(`${file} does not contain fastfetch`);
    return machoMinimumOs(await readFile(executable));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function updateManifest(tag) {
  const release = await getRelease(tag);
  const checksums = await getChecksums(release);
  const assets = {};
  for (const target of targets) {
    const asset = pickAsset(release, target);
    if (!asset) {
      console.warn(`skip ${target}: no asset in release ${release.tag_name}`);
      continue;
    }
    const digest = asset.digest?.startsWith("sha256:") ? asset.digest.slice(7) : undefined;
    const sha256 = digest ?? checksums.get(asset.name);
    if (!sha256) throw new Error(`No SHA-256 checksum for ${asset.name}`);
    if (digest && checksums.has(asset.name) && checksums.get(asset.name) !== digest) {
      throw new Error(`Checksum mismatch between the GitHub digest and SHA256SUMS.txt for ${asset.name}`);
    }
    assets[target] = { file: asset.name, size: asset.size, sha256 };
    if (target.startsWith("macos-")) {
      const minOs = await readMinimumMacos(asset.browser_download_url, asset.name, sha256);
      if (minOs) assets[target].minOs = minOs;
    }
  }
  const manifest = {
    version: release.tag_name,
    downloadBase: `https://github.com/${repo}/releases/download/${release.tag_name}`,
    assets,
  };
  await writeFile(manifestUrl, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifest = await updateManifest(process.argv[2]);
  console.log(`fastfetch.json now pins fastfetch ${manifest.version} (${Object.keys(manifest.assets).length} targets)`);
}
