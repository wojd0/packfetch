import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { sha256 } from "../lib/install.js";
import { nextVersion, update } from "../scripts/update-fastfetch.js";

const NOW = new Date("2026-12-26T12:00:00Z");
const OLD = "2026-12-20T00:00:00Z";
const YOUNG = "2026-12-25T00:00:00Z";
const NAMES = ["fastfetch-linux-amd64.tar.gz", "fastfetch-windows-amd64.zip"];
const IGNORED = ["fastfetch-linux-amd64.zip", "fastfetch-linux-amd64.deb"];

function release(tag, { published = OLD, updated = published, sums = true, prerelease = false, tamper = false } = {}) {
  const files = Object.fromEntries([...NAMES, ...IGNORED].map((name) => [name, `${tag} ${name}`]));
  if (sums) files["SHA256SUMS.txt"] = NAMES.map((name) => `${sha256(Buffer.from(tamper ? "other" : files[name]))}  ${name}`).join("\n");
  return {
    tag_name: tag,
    draft: false,
    prerelease,
    published_at: published,
    files,
    assets: Object.keys(files).map((name) => ({ name, updated_at: updated, browser_download_url: `https://download.test/${tag}/${name}` })),
  };
}

function setup(t, { releases, advisories = [], cves = [], osv = {}, version = "3.0.0" }) {
  const root = mkdtempSync(path.join(os.tmpdir(), "packfetch-update-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, "package.json"), `{\n  "name": "packfetch",\n  "version": "${version}",\n  "files": ["bin"]\n}\n`);
  writeFileSync(path.join(root, "fastfetch.json"), JSON.stringify({ version: "2.73.0", assets: {} }));
  const messages = [];
  const http = async (url, options) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === "download.test") {
      const [, tag, name] = pathname.split("/");
      return new Response(releases.find((item) => item.tag_name === tag).files[name]);
    }
    if (hostname === "api.osv.dev") {
      const tag = JSON.parse(options.body).commit;
      return Response.json(osv[tag] ? { vulns: osv[tag].map((id) => ({ id })) } : {});
    }
    if (hostname === "services.nvd.nist.gov") return Response.json({ vulnerabilities: cves.map((cve) => ({ cve })) });
    if (pathname.endsWith("/security-advisories")) return Response.json(advisories);
    if (pathname.endsWith("/releases")) return Response.json(releases);
    return Response.json({ sha: pathname.split("/").at(-1) });
  };
  const read = (name) => JSON.parse(readFileSync(path.join(root, name), "utf8"));
  return { messages, read, run: () => update({ root, now: NOW, http, log: (message) => messages.push(message) }) };
}

const advisory = (id, range, patched = null) => ({
  ghsa_id: id,
  withdrawn_at: null,
  vulnerabilities: [{ vulnerable_version_range: range, patched_versions: patched }],
});

const cve = (id, match) => ({
  id,
  vulnStatus: "Analyzed",
  descriptions: [{ lang: "en", value: "A flaw in fastfetch." }],
  configurations: match ? [{ nodes: [{ cpeMatch: [{ vulnerable: true, criteria: "cpe:2.3:a:fastfetch_project:fastfetch:*:*:*:*:*:*:*:*", ...match }] }] }] : undefined,
});

test("bumps the patch version for a fastfetch minor or patch release, and the minor version for a major release", () => {
  assert.equal(nextVersion("3.0.4", "2.73.0", "2.74.0"), "3.0.5");
  assert.equal(nextVersion("3.0.4", "2.73.0", "2.73.1"), "3.0.5");
  assert.equal(nextVersion("3.0.4", "2.73.0", "3.0.0"), "3.1.0");
});

test("pins the newest eligible release with verified hashes and bumps the package", async (t) => {
  const context = setup(t, { releases: [release("2.73.1"), release("2.74.0"), release("2.73.0"), release("2.75.0", { prerelease: true })] });
  assert.deepEqual(await context.run(), { version: "3.0.1", fastfetch: "2.74.0" });
  assert.equal(context.read("package.json").version, "3.0.1");
  assert.deepEqual(context.read("fastfetch.json"), {
    version: "2.74.0",
    releasesUrl: "https://github.com/fastfetch-cli/fastfetch/releases",
    assets: {
      "linux-amd64": { file: NAMES[0], sha256: sha256(Buffer.from(`2.74.0 ${NAMES[0]}`)) },
      "windows-amd64": { file: NAMES[1], sha256: sha256(Buffer.from(`2.74.0 ${NAMES[1]}`)) },
    },
  });
});

test("changes nothing when there is no newer release", async (t) => {
  const context = setup(t, { releases: [release("2.73.0"), release("2.72.0")] });
  assert.equal(await context.run(), undefined);
  assert.equal(context.read("package.json").version, "3.0.0");
});

test("waits until a release and each of its assets are two days old", async (t) => {
  const context = setup(t, {
    releases: [release("2.76.0", { published: YOUNG }), release("2.75.0", { updated: YOUNG }), release("2.74.0")],
  });
  assert.equal((await context.run()).fastfetch, "2.74.0");
  assert.match(context.messages.join("\n"), /2\.76\.0.*2 days/);
});

test("does not pin a release without SHA256SUMS.txt", async (t) => {
  const context = setup(t, { releases: [release("2.74.0", { sums: false })] });
  assert.equal(await context.run(), undefined);
});

test("fails when a download does not match SHA256SUMS.txt", async (t) => {
  const context = setup(t, { releases: [release("2.74.0", { tamper: true })] });
  await assert.rejects(context.run(), /Checksum mismatch/);
  assert.equal(context.read("package.json").version, "3.0.0");
});

for (const [name, sources] of [
  ["an upstream advisory", { advisories: [advisory("GHSA-new", ">= 2.74.0, < 2.75.0")] }],
  ["an upstream advisory with an unreadable range", { advisories: [advisory("GHSA-new", "all recent builds")] }],
  ["a CVE in NVD", { cves: [cve("CVE-new", { versionStartIncluding: "2.74.0" })] }],
  ["a CVE that NVD did not analyze", { cves: [cve("CVE-new")] }],
  ["a record in OSV", { osv: { "2.74.0": ["OSV-new"] } }],
]) {
  test(`does not pin a release with a new vulnerability from ${name}`, async (t) => {
    const context = setup(t, { releases: [release("2.74.0")], ...sources });
    assert.equal(await context.run(), undefined);
    assert.match(context.messages.join("\n"), /new vulnerabilities: (GHSA|CVE|OSV)-new/);
    assert.equal(context.read("fastfetch.json").version, "2.73.0");
  });
}

test("pins a release whose only vulnerabilities are fixed or already in the pinned release", async (t) => {
  const context = setup(t, {
    releases: [release("2.74.0")],
    advisories: [advisory("GHSA-fixed", "2.56.1", "2.60.0"), advisory("GHSA-known", ">= 2.0.0"), advisory("GHSA-old", "< 2.73.0")],
    cves: [cve("CVE-known", { versionEndExcluding: "2.80.0" }), cve("CVE-fixed", { versionEndExcluding: "2.74.0" })],
    osv: { "2.73.0": ["OSV-known"], "2.74.0": ["OSV-known"] },
  });
  assert.equal((await context.run()).fastfetch, "2.74.0");
});
