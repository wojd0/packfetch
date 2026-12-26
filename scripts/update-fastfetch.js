#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { parseChecksums, sha256 } from "../lib/install.js";
import { compareVersions } from "../lib/platform.js";

const API = "https://api.github.com/repos/fastfetch-cli/fastfetch";
const RELEASES_URL = "https://github.com/fastfetch-cli/fastfetch/releases";
const OSV_URL = "https://api.osv.dev/v1/query";
const NVD_URL = "https://services.nvd.nist.gov/rest/json/cves/2.0?keywordSearch=fastfetch&resultsPerPage=2000";
const MIN_AGE_MS = 2 * 24 * 60 * 60 * 1000;
const ASSET_NAME = /^fastfetch-(?:(windows-[^.]+)\.zip|(?!windows-)([^.]+)\.tar\.gz)$/;
const ROOT = fileURLToPath(new URL("..", import.meta.url));

async function request(url, options = {}) {
  const headers = { "user-agent": "packfetch-update", ...options.headers };
  if (process.env.GITHUB_TOKEN && url.startsWith("https://api.github.com/")) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { ...options, headers });
    if (response.ok) return response;
    if (attempt === 4) throw new Error(`Cannot read ${url}: HTTP ${response.status} ${response.statusText}`);
    await sleep(attempt * 10_000);
  }
}

function rangeAffects(version, range, patched) {
  const fixed = String(patched ?? "").match(/\d+(?:\.\d+)*/)?.[0];
  if (fixed && compareVersions(version, fixed) >= 0) return false;
  const clauses = String(range ?? "")
    .split(",")
    .map((clause) => clause.trim().match(/^(<=|>=|<|>|=)?\s*v?(\d+(?:\.\d+)*)$/));
  if (!clauses.every(Boolean)) return undefined;
  return clauses.every(([, operator, bound]) => {
    const order = compareVersions(version, bound);
    if (operator === "<") return order < 0;
    if (operator === "<=") return order <= 0;
    if (operator === ">") return order > 0;
    if (operator === ">=") return order >= 0;
    return fixed ? order >= 0 : order === 0;
  });
}

function cpeAffects(version, match) {
  const exact = match.criteria.split(":")[5];
  if (exact !== "*" && exact !== "-") return compareVersions(version, exact) === 0;
  const { versionStartIncluding, versionStartExcluding, versionEndIncluding, versionEndExcluding } = match;
  if (versionStartIncluding && compareVersions(version, versionStartIncluding) < 0) return false;
  if (versionStartExcluding && compareVersions(version, versionStartExcluding) <= 0) return false;
  if (versionEndIncluding && compareVersions(version, versionEndIncluding) > 0) return false;
  if (versionEndExcluding && compareVersions(version, versionEndExcluding) >= 0) return false;
  return true;
}

function anyAffects(results) {
  if (results.includes(true)) return true;
  return results.includes(undefined) ? undefined : false;
}

async function upstreamAdvisories(http) {
  const advisories = [];
  let url = `${API}/security-advisories?per_page=100`;
  while (url) {
    const response = await http(url);
    advisories.push(...(await response.json()));
    url = response.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
  }
  return advisories
    .filter((advisory) => !advisory.withdrawn_at)
    .map((advisory) => ({
      id: advisory.ghsa_id,
      affects: (version) =>
        advisory.vulnerabilities?.length
          ? anyAffects(advisory.vulnerabilities.map((item) => rangeAffects(version, item.vulnerable_version_range, item.patched_versions)))
          : undefined,
    }));
}

async function nvdAdvisories(http) {
  const { vulnerabilities } = await (await http(NVD_URL)).json();
  return vulnerabilities
    .map(({ cve }) => cve)
    .filter((cve) => cve.vulnStatus !== "Rejected")
    .map((cve) => {
      const matches = (cve.configurations ?? []).flatMap((configuration) => configuration.nodes.flatMap((node) => node.cpeMatch));
      const own = matches.filter((match) => match.vulnerable && match.criteria.split(":")[4] === "fastfetch");
      if (matches.length) return { id: cve.id, affects: (version) => own.some((match) => cpeAffects(version, match)) };
      const mentioned = cve.descriptions.some((description) => /fastfetch/i.test(description.value));
      return { id: cve.id, affects: () => (mentioned ? undefined : false) };
    });
}

async function osvIds(http, tag) {
  const { sha } = await (await http(`${API}/commits/${tag}`)).json();
  const response = await http(OSV_URL, { method: "POST", body: JSON.stringify({ commit: sha }) });
  const { vulns = [] } = await response.json();
  return vulns.map((vulnerability) => vulnerability.id);
}

async function newVulnerabilities(http, advisories, current, candidate) {
  const known = advisories
    .filter((advisory) => advisory.affects(candidate) !== false && advisory.affects(current) !== true)
    .map((advisory) => advisory.id);
  const [before, after] = await Promise.all([osvIds(http, current), osvIds(http, candidate)]);
  return [...new Set([...known, ...after.filter((id) => !before.includes(id))])];
}

function age(release, now) {
  const changes = [release.published_at, ...release.assets.map((asset) => asset.updated_at)];
  return now - Math.max(...changes.map((value) => Date.parse(value)));
}

async function selectRelease(http, current, now, log) {
  const advisories = [...(await upstreamAdvisories(http)), ...(await nvdAdvisories(http))];
  const releases = await (await http(`${API}/releases?per_page=100`)).json();
  const newer = releases
    .filter((release) => !release.draft && !release.prerelease && /^\d+\.\d+\.\d+$/.test(release.tag_name))
    .filter((release) => compareVersions(release.tag_name, current) > 0)
    .sort((left, right) => compareVersions(right.tag_name, left.tag_name));
  for (const release of newer) {
    const skip = (reason) => log(`::warning::fastfetch ${release.tag_name} is not pinned: ${reason}`);
    if (!release.assets.some((asset) => asset.name === "SHA256SUMS.txt")) {
      skip("it has no SHA256SUMS.txt");
      continue;
    }
    if (age(release, now) < MIN_AGE_MS) {
      skip("it changed less than 2 days ago");
      continue;
    }
    const vulnerabilities = await newVulnerabilities(http, advisories, current, release.tag_name);
    if (vulnerabilities.length) {
      skip(`new vulnerabilities: ${vulnerabilities.join(", ")}`);
      continue;
    }
    return release;
  }
  return undefined;
}

async function download(http, asset) {
  return Buffer.from(await (await http(asset.browser_download_url)).arrayBuffer());
}

export async function pinRelease(http, release) {
  const sums = release.assets.find((asset) => asset.name === "SHA256SUMS.txt");
  const checksums = parseChecksums((await download(http, sums)).toString("utf8"));
  const assets = {};
  for (const asset of [...release.assets].sort((left, right) => left.name.localeCompare(right.name))) {
    const match = asset.name.match(ASSET_NAME);
    if (!match) continue;
    const digest = sha256(await download(http, asset));
    if (digest !== checksums.get(asset.name) || (asset.digest && asset.digest !== `sha256:${digest}`)) {
      throw new Error(`Checksum mismatch for ${asset.name} in fastfetch ${release.tag_name}`);
    }
    assets[match[1] ?? match[2]] = { file: asset.name, sha256: digest };
  }
  return { version: release.tag_name, releasesUrl: RELEASES_URL, assets };
}

export function nextVersion(packageVersion, from, to) {
  const [major, minor, patch] = packageVersion.split(".").map(Number);
  const isMajor = Number(to.split(".")[0]) > Number(from.split(".")[0]);
  return isMajor ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

function writeManifest(root, manifest) {
  writeFileSync(path.join(root, "fastfetch.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

export async function update({ root = ROOT, now = new Date(), http = request, log = console.log } = {}) {
  const current = JSON.parse(readFileSync(path.join(root, "fastfetch.json"), "utf8")).version;
  const release = await selectRelease(http, current, now, log);
  if (!release) {
    log(`fastfetch stays at ${current}`);
    return undefined;
  }
  const manifest = await pinRelease(http, release);
  const packagePath = path.join(root, "package.json");
  const text = readFileSync(packagePath, "utf8");
  const version = nextVersion(JSON.parse(text).version, current, manifest.version);
  writeManifest(root, manifest);
  writeFileSync(packagePath, text.replace(/("version":\s*")[^"]+/, `$1${version}`));
  log(`packfetch ${version} pins fastfetch ${manifest.version}`);
  return { version, fastfetch: manifest.version };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [flag, tag] = process.argv.slice(2);
  if (flag === "--pin") {
    const release = await (await request(`${API}/releases/tags/${encodeURIComponent(tag)}`)).json();
    writeManifest(ROOT, await pinRelease(request, release));
  } else {
    await update();
  }
}
