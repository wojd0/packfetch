import os from "node:os";

const MIN_GLIBC_FOR_DEFAULT_BUILD = [2, 34];

export function detectLibc() {
  if (process.platform !== "linux") return { family: undefined, version: undefined };
  const header = process.report?.getReport?.().header ?? {};
  if (header.glibcVersionRuntime) return { family: "glibc", version: header.glibcVersionRuntime };
  return { family: "musl", version: undefined };
}

export function macosVersionFromDarwin(release) {
  const [major = 0, minor = 0] = String(release).split(".").map(Number);
  if (major >= 25) return `${major + 1}.${minor}`;
  if (major >= 20) return `${major - 9}.${minor}`;
  return `10.${Math.max(major - 4, 0)}`;
}

export function currentSystem() {
  const libc = detectLibc();
  let osVersion = "";
  try {
    osVersion = os.version();
  } catch {}
  const macosVersion = process.platform === "darwin" ? macosVersionFromDarwin(os.release()) : undefined;
  return { platform: process.platform, arch: process.arch, libc: libc.family, libcVersion: libc.version, osVersion, macosVersion };
}

export function compareVersions(left, right) {
  const a = String(left ?? "").split(".").map(Number);
  const b = String(right ?? "").split(".").map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] || 0) - (b[index] || 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

export function assetFileName(target) {
  return target.startsWith("windows-") ? `fastfetch-${target}.zip` : `fastfetch-${target}.tar.gz`;
}

export function machoMinimumOs(buffer) {
  if (!buffer || buffer.length < 32) return undefined;
  const versions = [];
  const readSlice = (slice) => {
    if (slice.length < 32 || slice.readUInt32LE(0) !== 0xfeedfacf) return;
    const commandCount = slice.readUInt32LE(16);
    let offset = 32;
    for (let index = 0; index < commandCount; index++) {
      if (offset + 8 > slice.length) break;
      const command = slice.readUInt32LE(offset);
      const size = slice.readUInt32LE(offset + 4);
      if (size < 8 || offset + size > slice.length) break;
      let encoded;
      if (command === 0x32 && offset + 16 <= slice.length) encoded = slice.readUInt32LE(offset + 12);
      if (command === 0x24 && offset + 12 <= slice.length) encoded = slice.readUInt32LE(offset + 8);
      if (encoded !== undefined) versions.push(`${encoded >>> 16}.${(encoded >>> 8) & 0xff}`);
      offset += size;
    }
  };
  if (buffer.readUInt32BE(0) === 0xcafebabe) {
    const count = buffer.readUInt32BE(4);
    for (let index = 0; index < count; index++) {
      const entry = 8 + index * 20;
      if (entry + 16 > buffer.length) break;
      const start = buffer.readUInt32BE(entry + 8);
      const length = buffer.readUInt32BE(entry + 12);
      if (start + length <= buffer.length) readSlice(buffer.subarray(start, start + length));
    }
  } else {
    readSlice(buffer);
  }
  return versions.sort((a, b) => compareVersions(b, a))[0];
}

export function meetsMinimumOs(minOs, system) {
  if (!minOs || system.platform !== "darwin" || !system.macosVersion) return true;
  return compareVersions(system.macosVersion, minOs) >= 0;
}

function glibcAtLeast(version, [major, minor]) {
  const [actualMajor = 0, actualMinor = 0] = String(version ?? "").split(".").map(Number);
  return actualMajor > major || (actualMajor === major && actualMinor >= minor);
}

function linuxTarget(arch, libc, libcVersion) {
  if (libc === "musl") {
    if (arch === "x64") return "musl-amd64";
    return undefined;
  }
  const modern = glibcAtLeast(libcVersion, MIN_GLIBC_FOR_DEFAULT_BUILD);
  switch (arch) {
    case "x64":
      return modern ? "linux-amd64" : "linux-amd64-polyfilled";
    case "arm64":
      return modern ? "linux-aarch64" : "linux-aarch64-polyfilled";
    case "arm":
      return "linux-armv7l";
    case "ia32":
      return "linux-i686";
    case "ppc64":
      return "linux-ppc64le";
    case "riscv64":
      return "linux-riscv64";
    case "s390x":
      return "linux-s390x";
    default:
      return undefined;
  }
}

export function resolveTarget(system = currentSystem()) {
  const { platform, arch } = system;
  switch (platform) {
    case "darwin":
      return "macos-universal";
    case "win32":
      if (arch === "x64") return "windows-amd64";
      if (arch === "arm64") return "windows-aarch64";
      return undefined;
    case "linux":
      return linuxTarget(arch, system.libc, system.libcVersion);
    case "android":
      if (arch === "arm64") return "android-aarch64";
      if (arch === "x64") return "android-amd64";
      if (arch === "arm") return "android-armv7-a";
      return undefined;
    case "freebsd":
    case "openbsd":
    case "netbsd":
      return arch === "x64" ? `${platform}-amd64` : undefined;
    case "sunos":
      if (arch !== "x64") return undefined;
      return /omnios|illumos/i.test(system.osVersion ?? "") ? "omnios-amd64" : "solaris-amd64";
    default:
      return undefined;
  }
}

export function describeSystem(system = currentSystem()) {
  const libc = system.libc ? ` (${system.libc}${system.libcVersion ? ` ${system.libcVersion}` : ""})` : "";
  return `${system.platform}-${system.arch}${libc}`;
}
