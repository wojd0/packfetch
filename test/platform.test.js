import assert from "node:assert/strict";
import { test } from "node:test";
import { loadManifest } from "../lib/install.js";
import { macosVersionFromDarwin, meetsMinimumOs, resolveTarget } from "../lib/platform.js";

const cases = [
  [{ platform: "darwin", arch: "arm64" }, "macos-universal"],
  [{ platform: "darwin", arch: "x64" }, "macos-universal"],
  [{ platform: "win32", arch: "x64" }, "windows-amd64"],
  [{ platform: "win32", arch: "arm64" }, "windows-aarch64"],
  [{ platform: "win32", arch: "ia32" }, undefined],
  [{ platform: "linux", arch: "x64", libc: "glibc", libcVersion: "2.39" }, "linux-amd64"],
  [{ platform: "linux", arch: "x64", libc: "glibc", libcVersion: "2.34" }, "linux-amd64"],
  [{ platform: "linux", arch: "x64", libc: "glibc", libcVersion: "2.31" }, "linux-amd64-polyfilled"],
  [{ platform: "linux", arch: "arm64", libc: "glibc", libcVersion: "3.0" }, "linux-aarch64"],
  [{ platform: "linux", arch: "arm64", libc: "glibc", libcVersion: "2.28" }, "linux-aarch64-polyfilled"],
  [{ platform: "linux", arch: "x64", libc: "musl" }, "musl-amd64"],
  [{ platform: "linux", arch: "arm64", libc: "musl" }, undefined],
  [{ platform: "linux", arch: "arm", libc: "glibc", libcVersion: "2.36" }, "linux-armv7l"],
  [{ platform: "linux", arch: "ia32", libc: "glibc", libcVersion: "2.36" }, "linux-i686"],
  [{ platform: "linux", arch: "ppc64", libc: "glibc", libcVersion: "2.36" }, "linux-ppc64le"],
  [{ platform: "linux", arch: "riscv64", libc: "glibc", libcVersion: "2.36" }, "linux-riscv64"],
  [{ platform: "linux", arch: "s390x", libc: "glibc", libcVersion: "2.36" }, "linux-s390x"],
  [{ platform: "android", arch: "arm64" }, "android-aarch64"],
  [{ platform: "android", arch: "x64" }, "android-amd64"],
  [{ platform: "android", arch: "arm" }, "android-armv7-a"],
  [{ platform: "freebsd", arch: "x64" }, "freebsd-amd64"],
  [{ platform: "freebsd", arch: "arm64" }, undefined],
  [{ platform: "openbsd", arch: "x64" }, "openbsd-amd64"],
  [{ platform: "netbsd", arch: "x64" }, "netbsd-amd64"],
  [{ platform: "sunos", arch: "x64", osVersion: "omnios-r151052" }, "omnios-amd64"],
  [{ platform: "sunos", arch: "x64", osVersion: "11.4.0.15.0" }, "solaris-amd64"],
  [{ platform: "aix", arch: "ppc64" }, undefined],
];

for (const [system, expected] of cases) {
  test(`resolveTarget ${JSON.stringify(system)} -> ${expected}`, () => {
    assert.equal(resolveTarget(system), expected);
  });
}

test("the manifest has an asset for each target that resolveTarget can return", () => {
  const manifest = loadManifest();
  for (const [system, expected] of cases) {
    if (!expected) continue;
    const asset = manifest.assets[resolveTarget(system)];
    assert.ok(asset, `missing asset for ${expected}`);
    assert.match(asset.sha256, /^[0-9a-f]{64}$/);
    assert.match(asset.file, /^fastfetch-.+\.(tar\.gz|zip)$/);
  }
});

test("maps Darwin kernel versions to macOS versions", () => {
  assert.equal(macosVersionFromDarwin("25.1.0"), "26.1");
  assert.equal(macosVersionFromDarwin("24.6.0"), "15.6");
  assert.equal(macosVersionFromDarwin("20.0.0"), "11.0");
  assert.equal(macosVersionFromDarwin("19.6.0"), "10.15");
});

test("checks the minimum macOS version of an asset", () => {
  const asset = { minOs: "26.0" };
  assert.equal(meetsMinimumOs(asset, { platform: "darwin", macosVersion: "26.0" }), true);
  assert.equal(meetsMinimumOs(asset, { platform: "darwin", macosVersion: "27.1" }), true);
  assert.equal(meetsMinimumOs(asset, { platform: "darwin", macosVersion: "15.7" }), false);
  assert.equal(meetsMinimumOs({}, { platform: "darwin", macosVersion: "11.0" }), true);
  assert.equal(meetsMinimumOs(asset, { platform: "linux" }), true);
});
