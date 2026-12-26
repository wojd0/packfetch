import datetime
import hashlib
import io
import json
import os
import platform
import re
import secrets
import shutil
import stat
import struct
import sys
import tarfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile

MARKER = ".packfetch-install.json"
RELEASES_BASE = "https://github.com/fastfetch-cli/fastfetch/releases"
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


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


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


def asset_file_name(target):
    if target.startswith("windows-"):
        return "fastfetch-{}.zip".format(target)
    return "fastfetch-{}.tar.gz".format(target)


def macho_minimum_os(data):
    if not data or len(data) < 32:
        return None
    versions = []

    def read_slice(chunk):
        if len(chunk) < 32 or struct.unpack_from("<I", chunk, 0)[0] != 0xFEEDFACF:
            return
        command_count = struct.unpack_from("<I", chunk, 16)[0]
        offset = 32
        for _ in range(command_count):
            if offset + 8 > len(chunk):
                break
            command, size = struct.unpack_from("<II", chunk, offset)
            if size < 8 or offset + size > len(chunk):
                break
            encoded = None
            if command == 0x32 and offset + 16 <= len(chunk):
                encoded = struct.unpack_from("<I", chunk, offset + 12)[0]
            elif command == 0x24 and offset + 12 <= len(chunk):
                encoded = struct.unpack_from("<I", chunk, offset + 8)[0]
            if encoded is not None:
                versions.append("{}.{}".format(encoded >> 16, (encoded >> 8) & 0xFF))
            offset += size

    if struct.unpack_from(">I", data, 0)[0] == 0xCAFEBABE:
        count = struct.unpack_from(">I", data, 4)[0]
        for index in range(count):
            entry = 8 + index * 20
            if entry + 16 > len(data):
                break
            start, length = struct.unpack_from(">II", data, entry + 8)
            if start + length <= len(data):
                read_slice(data[start : start + length])
    else:
        read_slice(data)

    if not versions:
        return None
    return max(versions, key=_version_tuple)


def meets_minimum_os(min_os, system):
    if not min_os or system["platform"] != "darwin" or not system.get("macos_version"):
        return True
    return _at_least(system["macos_version"], min_os)


def describe_system(system):
    libc = ""
    if system.get("libc"):
        libc = " ({}{})".format(system["libc"], " " + system["libc_version"] if system.get("libc_version") else "")
    return "{}-{}{}".format(system["platform"], system["arch"], libc)


def load_manifest():
    directory = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(directory, "fastfetch.json")
    if not os.path.isfile(path):
        path = os.path.join(directory, os.pardir, os.pardir, "fastfetch.json")
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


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


def _is_truthy(value):
    return str(value or "").strip().lower() in ("1", "true", "yes")


def _local_date(today=None):
    return (today or datetime.date.today()).strftime("%Y-%m-%d")


def _current_marker_path(root, target):
    return os.path.join(root, "current-{}.json".format(target))


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def parse_checksums(text):
    checksums = {}
    for line in str(text).splitlines():
        match = re.match(r"^([0-9a-fA-F]{64})\s+\*?(.+)$", line.strip())
        if match:
            checksums[os.path.basename(match.group(2))] = match.group(1).lower()
    return checksums


def parse_tag_from_location(location):
    if not location:
        return None
    match = re.search(r"/releases/tag/([^/?#]+)", str(location))
    return urllib.parse.unquote(match.group(1)) if match else None


def resolve_latest_version():
    url = RELEASES_BASE + "/latest"
    request = urllib.request.Request(url, headers={"User-Agent": "packfetch"}, method="HEAD")
    opener = urllib.request.build_opener(_NoRedirect)
    location = None
    status = None
    try:
        with opener.open(request, timeout=30) as response:
            location = response.headers.get("Location") or response.geturl()
            status = getattr(response, "status", None)
    except urllib.error.HTTPError as error:
        location = error.headers.get("Location") if error.headers else None
        status = error.code
    except (urllib.error.URLError, OSError) as error:
        raise PackfetchError("Cannot resolve latest fastfetch release from {}: {}".format(url, getattr(error, "reason", error)))
    tag = parse_tag_from_location(location)
    if not tag:
        raise PackfetchError("Cannot resolve latest fastfetch release from {}: HTTP {}".format(url, status))
    return tag


def download(url):
    request = urllib.request.Request(url, headers={"User-Agent": "packfetch"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.read()
    except (urllib.error.URLError, OSError) as error:
        raise PackfetchError("Cannot download {}: {}".format(url, getattr(error, "reason", error)))


def download_checksums(url):
    request = urllib.request.Request(url, headers={"User-Agent": "packfetch"})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return parse_checksums(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        raise PackfetchError("Cannot download {}: HTTP {}".format(url, error.code))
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


def _read_current(root, target):
    try:
        with open(_current_marker_path(root, target), encoding="utf-8") as handle:
            pointer = json.load(handle)
    except (OSError, ValueError):
        return None
    version = pointer.get("version")
    if not isinstance(version, str) or not version:
        return None
    executable = read_installed(os.path.join(root, version, target))
    if not executable:
        return None
    checked_date = pointer.get("checkedDate")
    return {
        "version": version,
        "executable": executable,
        "checked_date": checked_date if isinstance(checked_date, str) else None,
    }


def _write_current(root, target, version, checked_date):
    os.makedirs(root, exist_ok=True)
    temp = os.path.join(root, ".current-{}-{}-{}.json".format(target, os.getpid(), secrets.token_hex(4)))
    try:
        with open(temp, "w", encoding="utf-8") as handle:
            json.dump({"version": version, "target": target, "checkedDate": checked_date}, handle)
        os.replace(temp, _current_marker_path(root, target))
    finally:
        if os.path.exists(temp):
            try:
                os.remove(temp)
            except OSError:
                pass


def _log(message):
    sys.stderr.write(message + "\n")
    sys.stderr.flush()


def ensure_fastfetch(
    env=None,
    system=None,
    resolve_latest=resolve_latest_version,
    fetch_archive=download,
    fetch_checksums=download_checksums,
    log=_log,
    now=datetime.date.today,
    manifest=None,
):
    env = os.environ if env is None else env
    if env.get("PACKFETCH_BINARY"):
        return os.path.abspath(env["PACKFETCH_BINARY"])

    system = system or current_system()
    forced_target = env.get("PACKFETCH_TARGET")
    target = forced_target or resolve_target(system)
    if not target:
        system_fastfetch = None if forced_target else shutil.which("fastfetch", path=env.get("PATH"))
        if system_fastfetch:
            return system_fastfetch
        hint = " (brew install fastfetch)" if system["platform"] == "darwin" else ""
        raise PackfetchError(
            "No prebuilt fastfetch is available for {}. Install fastfetch with your package manager{}, or set PACKFETCH_BINARY to a fastfetch executable.".format(
                describe_system(system), hint
            )
        )

    manifest = manifest or load_manifest()
    root = cache_root(env, system["platform"])
    requested_version = (env.get("PACKFETCH_VERSION") or "").strip() or None
    mirror = (env.get("PACKFETCH_DOWNLOAD_BASE") or "").rstrip("/") or None
    force_update = _is_truthy(env.get("PACKFETCH_UPDATE"))
    auto_update = _is_truthy(env.get("PACKFETCH_AUTO_UPDATE"))
    follow_latest = not requested_version and not mirror
    today = _local_date(now())

    def install(version):
        version_dir = os.path.join(root, version)
        install_dir = os.path.join(version_dir, target)
        installed = read_installed(install_dir)
        if installed:
            return installed

        asset = None
        if version == manifest["version"]:
            asset = manifest["assets"].get(target)
            if not asset:
                raise PackfetchError("No prebuilt fastfetch {} is available for {}".format(version, target))
        file_name = asset["file"] if asset else asset_file_name(target)
        base = mirror or "{}/download/{}".format(RELEASES_BASE, urllib.parse.quote(version, safe=""))
        url = "{}/{}".format(base, file_name)
        log("packfetch: downloading fastfetch {} for {}...".format(version, target))
        archive = fetch_archive(url)
        if asset:
            expected_sha256 = asset["sha256"]
        else:
            expected_sha256 = (fetch_checksums("{}/SHA256SUMS.txt".format(base)) or {}).get(file_name)
        if not expected_sha256:
            raise PackfetchError("No SHA-256 checksum for {} in fastfetch {}".format(file_name, version))
        actual = sha256(archive)
        if actual != expected_sha256:
            raise PackfetchError("Checksum mismatch for {}: expected {}, got {}".format(file_name, expected_sha256, actual))

        os.makedirs(version_dir, exist_ok=True)
        staging = os.path.join(version_dir, ".{}-{}-{}".format(target, os.getpid(), secrets.token_hex(4)))
        try:
            os.makedirs(staging)
            extract_archive(archive, file_name, staging)
            executable_name = "fastfetch.exe" if target.startswith("windows-") else "fastfetch"
            executable = find_executable(staging, executable_name)
            if not executable:
                raise PackfetchError("{} does not contain {}".format(file_name, executable_name))

            if not forced_target and system["platform"] == "darwin":
                with open(executable, "rb") as handle:
                    min_os = macho_minimum_os(handle.read())
                if not meets_minimum_os(min_os, system):
                    system_fastfetch = shutil.which("fastfetch", path=env.get("PATH"))
                    if system_fastfetch:
                        return system_fastfetch
                    raise PackfetchError(
                        "The prebuilt fastfetch {} needs macOS {} or later, but this system has macOS {}. Install fastfetch with your package manager (brew install fastfetch), or set PACKFETCH_BINARY to a fastfetch executable.".format(
                            version, min_os, system["macos_version"]
                        )
                    )

            relative = os.path.relpath(executable, staging)
            write_marker(staging, version, target, executable)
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

    current = _read_current(root, target) if follow_latest else None
    newer = current if current and _version_tuple(current["version"]) > _version_tuple(manifest["version"]) else None

    if follow_latest and (force_update or (auto_update and (not current or current["checked_date"] != today))):
        try:
            latest = resolve_latest()
            version = latest if _version_tuple(latest) > _version_tuple(manifest["version"]) else manifest["version"]
            executable = install(version)
            _write_current(root, target, version, today)
            return executable
        except PackfetchError:
            if force_update:
                raise
    return newer["executable"] if newer else install(requested_version or manifest["version"])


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
