import hashlib
import io
import json
import os
import platform
import secrets
import shutil
import stat
import sys
import tarfile
import urllib.error
import urllib.request
import zipfile

MARKER = ".packfetch-install.json"
PACKAGE_DIR = os.path.dirname(os.path.abspath(__file__))
BUNDLED_DIR = os.path.join(PACKAGE_DIR, "_fastfetch")
MIN_GLIBC_FOR_DEFAULT_BUILD = (2, 34)

_ARCHES = {
    "x86_64": "x64",
    "amd64": "x64",
    "x64": "x64",
    "aarch64": "arm64",
    "arm64": "arm64",
    "i386": "ia32",
    "i486": "ia32",
    "i586": "ia32",
    "i686": "ia32",
    "x86": "ia32",
    "ppc64le": "ppc64",
    "riscv64": "riscv64",
    "s390x": "s390x",
}


class PackfetchError(Exception):
    pass


def load_manifest():
    candidates = [
        os.path.join(PACKAGE_DIR, "fastfetch.json"),
        os.path.join(PACKAGE_DIR, os.pardir, os.pardir, "fastfetch.json"),
    ]
    for candidate in candidates:
        if os.path.isfile(candidate):
            with open(candidate, encoding="utf-8") as handle:
                return json.load(handle)
    raise PackfetchError("fastfetch.json is missing from the packfetch package")


def _platform_name():
    name = sys.platform
    if name == "android" or hasattr(sys, "getandroidapilevel"):
        return "android"
    if name.startswith("linux"):
        return "linux"
    for prefix in ("freebsd", "openbsd", "netbsd", "sunos"):
        if name.startswith(prefix):
            return prefix
    return name


def _arch_name(machine):
    machine = machine.lower()
    if machine in _ARCHES:
        return _ARCHES[machine]
    if machine.startswith("armv"):
        return "arm"
    return machine


def current_system():
    name = _platform_name()
    system = {
        "platform": name,
        "arch": _arch_name(platform.machine()),
        "libc": None,
        "libc_version": None,
        "os_version": platform.version(),
        "macos_version": None,
    }
    if name == "linux":
        libc, version = platform.libc_ver()
        if libc == "glibc":
            system["libc"], system["libc_version"] = "glibc", version
        else:
            system["libc"] = "musl"
    if name == "darwin":
        system["macos_version"] = platform.mac_ver()[0] or None
    return system


def _version_tuple(value):
    parts = []
    for part in str(value or "").split("."):
        digits = "".join(character for character in part if character.isdigit())
        parts.append(int(digits) if digits else 0)
    return tuple(parts)


def _at_least(version, minimum):
    left, right = list(_version_tuple(version)), list(_version_tuple(minimum))
    length = max(len(left), len(right))
    return left + [0] * (length - len(left)) >= right + [0] * (length - len(right))


def _linux_target(arch, libc, libc_version):
    if libc == "musl":
        return "musl-amd64" if arch == "x64" else None
    modern = _at_least(libc_version, ".".join(str(part) for part in MIN_GLIBC_FOR_DEFAULT_BUILD))
    if arch == "x64":
        return "linux-amd64" if modern else "linux-amd64-polyfilled"
    if arch == "arm64":
        return "linux-aarch64" if modern else "linux-aarch64-polyfilled"
    return {
        "arm": "linux-armv7l",
        "ia32": "linux-i686",
        "ppc64": "linux-ppc64le",
        "riscv64": "linux-riscv64",
        "s390x": "linux-s390x",
    }.get(arch)


def resolve_target(system):
    name, arch = system["platform"], system["arch"]
    if name == "darwin":
        return "macos-universal"
    if name == "win32":
        return {"x64": "windows-amd64", "arm64": "windows-aarch64"}.get(arch)
    if name == "linux":
        return _linux_target(arch, system.get("libc"), system.get("libc_version"))
    if name == "android":
        return {"arm64": "android-aarch64", "x64": "android-amd64", "arm": "android-armv7-a"}.get(arch)
    if name in ("freebsd", "openbsd", "netbsd"):
        return name + "-amd64" if arch == "x64" else None
    if name == "sunos":
        if arch != "x64":
            return None
        version = (system.get("os_version") or "").lower()
        return "omnios-amd64" if "omnios" in version or "illumos" in version else "solaris-amd64"
    return None


def meets_minimum_os(asset, system):
    if not asset.get("minOs") or system["platform"] != "darwin" or not system.get("macos_version"):
        return True
    return _at_least(system["macos_version"], asset["minOs"])


def describe_system(system):
    libc = ""
    if system.get("libc"):
        libc = " ({}{})".format(system["libc"], " " + system["libc_version"] if system.get("libc_version") else "")
    return "{}-{}{}".format(system["platform"], system["arch"], libc)


def cache_root(env=None, platform_name=None, home=None):
    env = os.environ if env is None else env
    platform_name = platform_name or _platform_name()
    home = home or os.path.expanduser("~")
    if env.get("PACKFETCH_CACHE_DIR"):
        return os.path.abspath(env["PACKFETCH_CACHE_DIR"])
    if platform_name == "win32":
        return os.path.join(env.get("LOCALAPPDATA") or os.path.join(home, "AppData", "Local"), "packfetch", "Cache")
    if platform_name == "darwin":
        return os.path.join(home, "Library", "Caches", "packfetch")
    return os.path.join(env.get("XDG_CACHE_HOME") or os.path.join(home, ".cache"), "packfetch")


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def download(url):
    request = urllib.request.Request(url, headers={"User-Agent": "packfetch"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.read()
    except (urllib.error.URLError, OSError) as error:
        raise PackfetchError("Cannot download {}: {}".format(url, getattr(error, "reason", error)))


def _safe_join(root, name):
    normalized = name.replace("\\", "/")
    while normalized.startswith("./"):
        normalized = normalized[2:]
    if not normalized or normalized.startswith("/") or (len(normalized) > 1 and normalized[1] == ":"):
        raise PackfetchError("Unsafe archive entry: " + name)
    root = os.path.abspath(root)
    target = os.path.abspath(os.path.join(root, normalized))
    if os.path.commonpath([root, target]) != root:
        raise PackfetchError("Unsafe archive entry: " + name)
    return target


def _write_file(root, name, data, mode):
    target = _safe_join(root, name)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "wb") as handle:
        handle.write(data)
    if os.name != "nt" and mode:
        os.chmod(target, mode & 0o777)


def extract_archive(data, file_name, root):
    if file_name.endswith((".tar.gz", ".tgz")):
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
            for member in archive.getmembers():
                if member.isdir():
                    os.makedirs(_safe_join(root, member.name), exist_ok=True)
                elif member.isfile():
                    _write_file(root, member.name, archive.extractfile(member).read(), member.mode)
        return
    if file_name.endswith(".zip"):
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for info in archive.infolist():
                if info.is_dir():
                    os.makedirs(_safe_join(root, info.filename), exist_ok=True)
                    continue
                mode = (info.external_attr >> 16) & 0o777 if info.create_system == 3 else 0
                _write_file(root, info.filename, archive.read(info), mode or 0o644)
        return
    raise PackfetchError("Unsupported archive format: " + file_name)


def find_executable(root, name):
    for directory, directories, files in os.walk(root):
        directories.sort()
        if name in files:
            return os.path.join(directory, name)
    return None


def write_marker(root, version, target, executable):
    with open(os.path.join(root, MARKER), "w", encoding="utf-8") as handle:
        json.dump({"version": version, "target": target, "executable": os.path.relpath(executable, root).replace(os.sep, "/")}, handle)


def read_installed(install_dir, target=None):
    try:
        with open(os.path.join(install_dir, MARKER), encoding="utf-8") as handle:
            marker = json.load(handle)
    except (OSError, ValueError):
        return None
    if target and marker.get("target") != target:
        return None
    executable = os.path.join(install_dir, *marker["executable"].split("/"))
    return executable if os.path.isfile(executable) else None


def _format_size(size):
    return "{:.1f} MB".format(size / 1024 / 1024)


def _log(message):
    sys.stderr.write(message + "\n")
    sys.stderr.flush()


def ensure_fastfetch(env=None, system=None, manifest=None, fetch_archive=download, log=_log, bundled_dir=BUNDLED_DIR):
    env = os.environ if env is None else env
    if env.get("PACKFETCH_BINARY"):
        return os.path.abspath(env["PACKFETCH_BINARY"])

    forced_target = env.get("PACKFETCH_TARGET")
    bundled = read_installed(bundled_dir, forced_target)
    if bundled:
        return bundled

    system = system or current_system()
    manifest = manifest or load_manifest()
    target = forced_target or resolve_target(system)
    asset = manifest["assets"].get(target) if target else None
    problem = None
    if not asset:
        problem = "No prebuilt fastfetch {} is available for {}.".format(manifest["version"], describe_system(system))
    elif not forced_target and not meets_minimum_os(asset, system):
        problem = "The prebuilt fastfetch {} needs macOS {} or later, but this system has macOS {}.".format(
            manifest["version"], asset["minOs"], system["macos_version"]
        )
    if problem:
        system_fastfetch = None if forced_target else shutil.which("fastfetch", path=env.get("PATH"))
        if system_fastfetch:
            return system_fastfetch
        hint = " (brew install fastfetch)" if system["platform"] == "darwin" else ""
        raise PackfetchError(
            "{} Install fastfetch with your package manager{}, or set PACKFETCH_BINARY to a fastfetch executable.".format(problem, hint)
        )

    version_dir = os.path.join(cache_root(env, system["platform"]), manifest["version"])
    install_dir = os.path.join(version_dir, target)
    installed = read_installed(install_dir)
    if installed:
        return installed

    base = (env.get("PACKFETCH_DOWNLOAD_BASE") or manifest["downloadBase"]).rstrip("/")
    url = "{}/{}".format(base, asset["file"])
    log("packfetch: downloading fastfetch {} for {} ({})...".format(manifest["version"], target, _format_size(asset["size"])))
    archive = fetch_archive(url)
    actual = sha256(archive)
    if actual != asset["sha256"]:
        raise PackfetchError("Checksum mismatch for {}: expected {}, got {}".format(asset["file"], asset["sha256"], actual))

    os.makedirs(version_dir, exist_ok=True)
    staging = os.path.join(version_dir, ".{}-{}-{}".format(target, os.getpid(), secrets.token_hex(4)))
    try:
        os.makedirs(staging)
        extract_archive(archive, asset["file"], staging)
        executable_name = "fastfetch.exe" if target.startswith("windows-") else "fastfetch"
        executable = find_executable(staging, executable_name)
        if not executable:
            raise PackfetchError("{} does not contain {}".format(asset["file"], executable_name))
        relative = os.path.relpath(executable, staging)
        write_marker(staging, manifest["version"], target, executable)
        if os.path.exists(install_dir):
            shutil.rmtree(install_dir, ignore_errors=True)
        try:
            os.rename(staging, install_dir)
        except OSError:
            winner = read_installed(install_dir)
            if winner:
                return winner
            raise
        return os.path.join(install_dir, relative)
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def _make_executable(path):
    if os.name == "nt" or os.access(path, os.X_OK):
        return
    try:
        mode = os.stat(path).st_mode
        os.chmod(path, mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    except OSError:
        pass


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    try:
        executable = ensure_fastfetch()
    except PackfetchError as error:
        _log("packfetch: {}".format(error))
        return 1
    _make_executable(executable)
    sys.stdout.flush()
    sys.stderr.flush()
    if os.name == "nt":
        import subprocess

        try:
            return subprocess.call([executable] + arguments)
        except KeyboardInterrupt:
            return 130
        except OSError as error:
            _log("packfetch: cannot start {}: {}".format(executable, error))
            return 1
    try:
        os.execv(executable, [executable] + arguments)
    except OSError as error:
        _log("packfetch: cannot start {}: {}".format(executable, error))
        return 1
