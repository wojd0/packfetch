#!/usr/bin/env python3
import argparse
import base64
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), os.pardir))
sys.path.insert(0, os.path.join(ROOT, "python"))

from packfetch import _core  # noqa: E402

REPOSITORY = "https://github.com/wojd0/packfetch"
ZIP_DATE = (1980, 1, 1, 0, 0, 0)

PLATFORM_TAGS = {
    "linux-amd64": ["manylinux_2_34_x86_64"],
    "linux-amd64-polyfilled": ["manylinux_2_17_x86_64", "manylinux2014_x86_64"],
    "linux-aarch64": ["manylinux_2_34_aarch64"],
    "linux-aarch64-polyfilled": ["manylinux_2_17_aarch64", "manylinux2014_aarch64"],
    "linux-armv7l": ["manylinux_2_34_armv7l"],
    "linux-i686": ["manylinux_2_34_i686"],
    "linux-ppc64le": ["manylinux_2_34_ppc64le"],
    "linux-riscv64": ["manylinux_2_34_riscv64"],
    "linux-s390x": ["manylinux_2_34_s390x"],
    "musl-amd64": ["musllinux_1_2_x86_64"],
    "macos-universal": None,
    "windows-amd64": ["win_amd64"],
    "windows-aarch64": ["win_arm64"],
}

LICENSE_FILES = ["LICENSE", "THIRD_PARTY_NOTICES.md"]
WINDOWS_LICENSE_DIR = "licenses"


def read_text(name):
    with open(os.path.join(ROOT, name), encoding="utf-8") as handle:
        return handle.read()


def package_info():
    package = json.loads(read_text("package.json"))
    return {
        "version": package["version"],
        "summary": package["description"],
        "author": package["author"],
        "keywords": ",".join(package["keywords"]),
    }


def absolute_links(markdown):
    def replace(match):
        target = match.group(2)
        if re.match(r"^[a-z]+:|^#", target):
            return match.group(0)
        return "{}({}/blob/main/{})".format(match.group(1), REPOSITORY, target)

    return re.sub(r"(\]\s*)\(([^)\s]+)\)", replace, markdown)


def macos_tags(asset):
    major, _, minor = (asset.get("minOs") or "11.0").partition(".")
    return ["macosx_{}_{}_universal2".format(int(major), int(minor or 0))]


def platform_tags(target, asset):
    if target == "macos-universal":
        return macos_tags(asset)
    return PLATFORM_TAGS[target]


def license_files(target):
    names = list(LICENSE_FILES)
    if target.startswith("windows-"):
        for directory, directories, files in os.walk(os.path.join(ROOT, WINDOWS_LICENSE_DIR)):
            directories.sort()
            names += [os.path.relpath(os.path.join(directory, name), ROOT).replace(os.sep, "/") for name in sorted(files)]
    return names


def license_expression(target):
    return "MIT AND LGPL-2.1-or-later" if target.startswith("windows-") else "MIT"


def metadata(info, target):
    lines = [
        "Metadata-Version: 2.4",
        "Name: packfetch",
        "Version: " + info["version"],
        "Summary: " + info["summary"],
        "Author: " + info["author"],
        "License-Expression: " + license_expression(target),
        *["License-File: " + name for name in license_files(target)],
        "Project-URL: Homepage, " + REPOSITORY,
        "Project-URL: Source, " + REPOSITORY,
        "Project-URL: Issues, " + REPOSITORY + "/issues",
        "Keywords: " + info["keywords"],
        "Classifier: Development Status :: 5 - Production/Stable",
        "Classifier: Environment :: Console",
        "Classifier: Intended Audience :: End Users/Desktop",
        "Classifier: Programming Language :: Python :: 3",
        "Classifier: Topic :: System",
        "Classifier: Topic :: Utilities",
        "Requires-Python: >=3.9",
        "Description-Content-Type: text/markdown",
        "",
        absolute_links(read_text("README.md")),
    ]
    return "\n".join(lines)


def record_line(name, data):
    digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode("ascii")
    return "{},sha256={},{}".format(name, digest, len(data))


def write_wheel(out_dir, info, target, tags, files):
    dist_info = "packfetch-{}.dist-info".format(info["version"])
    pure = tags == ["any"]
    wheel_file = "\n".join(
        ["Wheel-Version: 1.0", "Generator: packfetch build_wheels.py", "Root-Is-Purelib: " + ("true" if pure else "false")]
        + ["Tag: py3-none-" + tag for tag in tags]
    ) + "\n"
    files = dict(files)
    files[dist_info + "/METADATA"] = (metadata(info, target).encode("utf-8"), 0o644)
    files[dist_info + "/WHEEL"] = (wheel_file.encode("utf-8"), 0o644)
    files[dist_info + "/entry_points.txt"] = (b"[console_scripts]\npackfetch = packfetch:main\n", 0o644)
    for name in license_files(target):
        files[dist_info + "/licenses/" + name] = (read_text(name).encode("utf-8"), 0o644)

    record_name = dist_info + "/RECORD"
    names = sorted(files, key=lambda name: (name.startswith(dist_info), name))
    record = "\n".join([record_line(name, files[name][0]) for name in names] + [record_name + ",,"]) + "\n"
    files[record_name] = (record.encode("utf-8"), 0o644)
    names.append(record_name)

    file_name = "packfetch-{}-py3-none-{}.whl".format(info["version"], ".".join(tags))
    path = os.path.join(out_dir, file_name)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as wheel:
        for name in names:
            data, mode = files[name]
            entry = zipfile.ZipInfo(name, ZIP_DATE)
            entry.external_attr = (0o100000 | mode) << 16
            entry.create_system = 3
            entry.compress_type = zipfile.ZIP_DEFLATED
            wheel.writestr(entry, data)
    return path


def python_sources(manifest):
    files = {}
    source_dir = os.path.join(ROOT, "python", "packfetch")
    for name in sorted(os.listdir(source_dir)):
        if name.endswith(".py"):
            with open(os.path.join(source_dir, name), "rb") as handle:
                files["packfetch/" + name] = (handle.read(), 0o644)
    files["packfetch/fastfetch.json"] = ((json.dumps(manifest, indent=2) + "\n").encode("utf-8"), 0o644)
    return files


def bundled_files(manifest, target, archive):
    asset = manifest["assets"][target]
    staging = tempfile.mkdtemp(prefix="packfetch-wheel-")
    try:
        _core.extract_archive(archive, asset["file"], staging)
        executable_name = "fastfetch.exe" if target.startswith("windows-") else "fastfetch"
        executable = _core.find_executable(staging, executable_name)
        if not executable:
            raise _core.PackfetchError("{} does not contain {}".format(asset["file"], executable_name))
        _core.write_marker(staging, manifest["version"], target, executable)
        files = {}
        for directory, directories, names in os.walk(staging):
            directories.sort()
            for name in sorted(names):
                if name.startswith("flashfetch"):
                    continue
                full = os.path.join(directory, name)
                relative = os.path.relpath(full, staging).replace(os.sep, "/")
                mode = 0o755 if full == executable or os.stat(full).st_mode & 0o111 else 0o644
                with open(full, "rb") as handle:
                    files["packfetch/_fastfetch/" + relative] = (handle.read(), mode)
        return files
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def fetch_verified(manifest, target, cache_dir, fetch_archive):
    asset = manifest["assets"][target]
    cached = os.path.join(cache_dir, asset["file"]) if cache_dir else None
    if cached and os.path.isfile(cached):
        with open(cached, "rb") as handle:
            data = handle.read()
        if _core.sha256(data) == asset["sha256"]:
            return data
    data = fetch_archive("{}/{}".format(manifest["downloadBase"].rstrip("/"), asset["file"]))
    if _core.sha256(data) != asset["sha256"]:
        raise _core.PackfetchError("Checksum mismatch for " + asset["file"])
    if cached:
        os.makedirs(cache_dir, exist_ok=True)
        with open(cached, "wb") as handle:
            handle.write(data)
    return data


def build(out_dir, targets=None, manifest=None, fetch_archive=_core.download, cache_dir=None, info=None, log=print):
    manifest = manifest or _core.load_manifest()
    info = info or package_info()
    os.makedirs(out_dir, exist_ok=True)
    sources = python_sources(manifest)
    selected = list(PLATFORM_TAGS) if targets is None else targets
    built = []
    for target in selected:
        if target == "any":
            built.append(write_wheel(out_dir, info, target, ["any"], sources))
        else:
            archive = fetch_verified(manifest, target, cache_dir, fetch_archive)
            files = dict(sources)
            files.update(bundled_files(manifest, target, archive))
            built.append(write_wheel(out_dir, info, target, platform_tags(target, manifest["assets"][target]), files))
        log("built " + os.path.basename(built[-1]))
    return built


def parse_arguments(argv):
    parser = argparse.ArgumentParser(description="Build the packfetch wheels.")
    parser.add_argument("--out", default=os.path.join(ROOT, "dist"), help="output directory")
    parser.add_argument("--cache", default=os.path.join(ROOT, "build", "archives"), help="archive cache directory")
    parser.add_argument("targets", nargs="*", help="targets to build, for example linux-amd64 or any (default: all)")
    return parser.parse_args(argv)


if __name__ == "__main__":
    arguments = parse_arguments(sys.argv[1:])
    targets = arguments.targets or list(PLATFORM_TAGS) + ["any"]
    unknown = [target for target in targets if target != "any" and target not in PLATFORM_TAGS]
    if unknown:
        sys.exit("unknown targets: " + ", ".join(unknown))
    build(arguments.out, targets, cache_dir=arguments.cache)
