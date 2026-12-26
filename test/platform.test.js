import assert from "node:assert/strict";
import { test } from "node:test";
import { loadManifest } from "../lib/install.js";
import { assetFileName, machoMinimumOs, macosVersionFromDarwin, meetsMinimumOs, resolveTarget } from "../lib/platform.js";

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

test("pins a release asset for each target that packfetch can select", () => {
  const { assets } = loadManifest();
  for (const [, target] of cases) {
    if (target) assert.ok(assets[target], target);
  }
});

test("maps targets to release archive file names", () => {
  assert.equal(assetFileName("linux-amd64"), "fastfetch-linux-amd64.tar.gz");
  assert.equal(assetFileName("macos-universal"), "fastfetch-macos-universal.tar.gz");
  assert.equal(assetFileName("windows-amd64"), "fastfetch-windows-amd64.zip");
  assert.equal(assetFileName("windows-aarch64"), "fastfetch-windows-aarch64.zip");
});

test("maps Darwin kernel versions to macOS versions", () => {
  assert.equal(macosVersionFromDarwin("25.1.0"), "26.1");
  assert.equal(macosVersionFromDarwin("24.6.0"), "15.6");
  assert.equal(macosVersionFromDarwin("20.0.0"), "11.0");
  assert.equal(macosVersionFromDarwin("19.6.0"), "10.15");
});

test("checks the minimum macOS version", () => {
  assert.equal(meetsMinimumOs("26.0", { platform: "darwin", macosVersion: "26.0" }), true);
  assert.equal(meetsMinimumOs("26.0", { platform: "darwin", macosVersion: "27.1" }), true);
  assert.equal(meetsMinimumOs("26.0", { platform: "darwin", macosVersion: "15.7" }), false);
  assert.equal(meetsMinimumOs(undefined, { platform: "darwin", macosVersion: "11.0" }), true);
  assert.equal(meetsMinimumOs("26.0", { platform: "linux" }), true);
});

function thinMacho(encodedVersion, command = 0x32) {
  const slice = Buffer.alloc(64);
  slice.writeUInt32LE(0xfeedfacf, 0);
  slice.writeUInt32LE(1, 16);
  slice.writeUInt32LE(command, 32);
  slice.writeUInt32LE(24, 36);
  slice.writeUInt32LE(encodedVersion, command === 0x32 ? 44 : 40);
  return slice;
}

function fatMacho(slices) {
  const header = Buffer.alloc(8 + slices.length * 20);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt32BE(slices.length, 4);
  let offset = header.length;
  slices.forEach((slice, index) => {
    header.writeUInt32BE(offset, 8 + index * 20 + 8);
    header.writeUInt32BE(slice.length, 8 + index * 20 + 12);
    offset += slice.length;
  });
  return Buffer.concat([header, ...slices]);
}

test("reads the minimum macOS version of a thin Mach-O executable", () => {
  assert.equal(machoMinimumOs(thinMacho((15 << 16) | (2 << 8))), "15.2");
  assert.equal(machoMinimumOs(thinMacho((10 << 16) | (13 << 8), 0x24)), "10.13");
});

test("reads the highest minimum macOS version of a universal executable", () => {
  assert.equal(machoMinimumOs(fatMacho([thinMacho(15 << 16), thinMacho(26 << 16)])), "26.0");
});
