#!/usr/bin/env python3
import argparse
import base64
import hashlib
import json
import os
import re
import sys
import zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), os.pardir))
REPOSITORY = "https://github.com/wojd0/packfetch"
ZIP_DATE = (1980, 1, 1, 0, 0, 0)
LICENSE_FILES = ["LICENSE"]


def read_text(name):
    with open(os.path.join(ROOT, name), encoding="utf-8") as handle:
        return handle.read()


def package_info():
    package = json.loads(read_text("package.json"))
    return {
        "version": package["version"],
        "summary": package["description"],
        "homepage": package["homepage"],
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


def metadata(info):
    lines = [
        "Metadata-Version: 2.4",
        "Name: packfetch",
        "Version: " + info["version"],
        "Summary: " + info["summary"],
        "Author: " + info["author"],
        "License-Expression: MIT",
        *["License-File: " + name for name in LICENSE_FILES],
        "Project-URL: Homepage, " + info["homepage"],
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


def python_sources():
    files = {}
    source_dir = os.path.join(ROOT, "python", "packfetch")
    for name in sorted(os.listdir(source_dir)):
        if name.endswith(".py"):
            with open(os.path.join(source_dir, name), "rb") as handle:
                files["packfetch/" + name] = (handle.read(), 0o644)
    with open(os.path.join(ROOT, "fastfetch.json"), "rb") as handle:
        files["packfetch/fastfetch.json"] = (handle.read(), 0o644)
    return files


def write_wheel(out_dir, info, files):
    dist_info = "packfetch-{}.dist-info".format(info["version"])
    wheel_file = "\n".join(
        ["Wheel-Version: 1.0", "Generator: packfetch build_wheels.py", "Root-Is-Purelib: true", "Tag: py3-none-any"]
    ) + "\n"
    files = dict(files)
    files[dist_info + "/METADATA"] = (metadata(info).encode("utf-8"), 0o644)
    files[dist_info + "/WHEEL"] = (wheel_file.encode("utf-8"), 0o644)
    files[dist_info + "/entry_points.txt"] = (b"[console_scripts]\npackfetch = packfetch:main\n", 0o644)
    for name in LICENSE_FILES:
        files[dist_info + "/licenses/" + name] = (read_text(name).encode("utf-8"), 0o644)

    record_name = dist_info + "/RECORD"
    names = sorted(files, key=lambda name: (name.startswith(dist_info), name))
    record = "\n".join([record_line(name, files[name][0]) for name in names] + [record_name + ",,"]) + "\n"
    files[record_name] = (record.encode("utf-8"), 0o644)
    names.append(record_name)

    file_name = "packfetch-{}-py3-none-any.whl".format(info["version"])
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


def build(out_dir, info=None, log=print):
    info = info or package_info()
    os.makedirs(out_dir, exist_ok=True)
    wheel = write_wheel(out_dir, info, python_sources())
    log("built " + os.path.basename(wheel))
    return [wheel]


def parse_arguments(argv):
    parser = argparse.ArgumentParser(description="Build the universal packfetch wheel.")
    parser.add_argument("--out", default=os.path.join(ROOT, "dist"), help="output directory")
    return parser.parse_args(argv)


if __name__ == "__main__":
    arguments = parse_arguments(sys.argv[1:])
    build(arguments.out)
