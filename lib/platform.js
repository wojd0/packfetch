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

export function meetsMinimumOs(asset, system) {
  if (!asset.minOs || system.platform !== "darwin" || !system.macosVersion) return true;
  return compareVersions(system.macosVersion, asset.minOs) >= 0;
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
