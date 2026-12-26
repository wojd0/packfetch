import datetime
import os
import re
import struct
import unittest

from packfetch import _core

from .helpers import TempDirMixin, make_tar_gz, make_zip

LINUX = {"platform": "linux", "arch": "x64", "libc": "glibc", "libc_version": "2.39", "os_version": "", "macos_version": None}


def thin_macho(major, minor=0, command=0x32):
    buf = bytearray(64)
    struct.pack_into("<I", buf, 0, 0xFEEDFACF)
    struct.pack_into("<I", buf, 16, 1)
    struct.pack_into("<I", buf, 32, command)
    struct.pack_into("<I", buf, 36, 24)
    struct.pack_into("<I", buf, 44 if command == 0x32 else 40, (major << 16) | (minor << 8))
    return bytes(buf)


def fat_macho(slices):
    header = bytearray(8 + len(slices) * 20)
    struct.pack_into(">I", header, 0, 0xCAFEBABE)
    struct.pack_into(">I", header, 4, len(slices))
    offset = len(header)
    for index, chunk in enumerate(slices):
        struct.pack_into(">II", header, 8 + index * 20 + 8, offset, len(chunk))
        offset += len(chunk)
    return bytes(header) + b"".join(slices)


class ResolveTargetTest(unittest.TestCase):
    cases = [
        ({"platform": "darwin", "arch": "arm64"}, "macos-universal"),
        ({"platform": "win32", "arch": "x64"}, "windows-amd64"),
        ({"platform": "win32", "arch": "arm64"}, "windows-aarch64"),
        ({"platform": "win32", "arch": "ia32"}, None),
        ({"platform": "linux", "arch": "x64", "libc": "glibc", "libc_version": "2.34"}, "linux-amd64"),
        ({"platform": "linux", "arch": "x64", "libc": "glibc", "libc_version": "2.31"}, "linux-amd64-polyfilled"),
        ({"platform": "linux", "arch": "arm64", "libc": "glibc", "libc_version": "2.40"}, "linux-aarch64"),
        ({"platform": "linux", "arch": "arm64", "libc": "glibc", "libc_version": "2.17"}, "linux-aarch64-polyfilled"),
        ({"platform": "linux", "arch": "x64", "libc": "musl"}, "musl-amd64"),
        ({"platform": "linux", "arch": "arm64", "libc": "musl"}, None),
        ({"platform": "linux", "arch": "arm", "libc": "glibc", "libc_version": "2.36"}, "linux-armv7l"),
        ({"platform": "linux", "arch": "ia32", "libc": "glibc", "libc_version": "2.36"}, "linux-i686"),
        ({"platform": "linux", "arch": "ppc64", "libc": "glibc", "libc_version": "2.36"}, "linux-ppc64le"),
        ({"platform": "linux", "arch": "riscv64", "libc": "glibc", "libc_version": "2.36"}, "linux-riscv64"),
        ({"platform": "linux", "arch": "s390x", "libc": "glibc", "libc_version": "2.36"}, "linux-s390x"),
        ({"platform": "android", "arch": "arm64"}, "android-aarch64"),
        ({"platform": "freebsd", "arch": "x64"}, "freebsd-amd64"),
        ({"platform": "sunos", "arch": "x64", "os_version": "omnios-r151052"}, "omnios-amd64"),
        ({"platform": "sunos", "arch": "x64", "os_version": "11.4"}, "solaris-amd64"),
        ({"platform": "aix", "arch": "ppc64"}, None),
    ]

    def test_targets(self):
        for system, expected in self.cases:
            with self.subTest(system=system):
                self.assertEqual(_core.resolve_target(system), expected)

    def test_asset_file_names(self):
        self.assertEqual(_core.asset_file_name("linux-amd64"), "fastfetch-linux-amd64.tar.gz")
        self.assertEqual(_core.asset_file_name("windows-amd64"), "fastfetch-windows-amd64.zip")

    def test_architecture_names(self):
        self.assertEqual(_core._arch_name("AMD64"), "x64")
        self.assertEqual(_core._arch_name("aarch64"), "arm64")
        self.assertEqual(_core._arch_name("armv7l"), "arm")
        self.assertEqual(_core._arch_name("i686"), "ia32")
        self.assertEqual(_core._arch_name("ppc64le"), "ppc64")

    def test_minimum_macos(self):
        self.assertTrue(_core.meets_minimum_os("26.0", {"platform": "darwin", "macos_version": "26.1"}))
        self.assertFalse(_core.meets_minimum_os("26.0", {"platform": "darwin", "macos_version": "15.6.1"}))
        self.assertTrue(_core.meets_minimum_os("26.0", {"platform": "linux"}))

    def test_macho_minimum_os(self):
        self.assertEqual(_core.macho_minimum_os(thin_macho(15, 2)), "15.2")
        self.assertEqual(_core.macho_minimum_os(thin_macho(10, 13, command=0x24)), "10.13")
        self.assertEqual(_core.macho_minimum_os(fat_macho([thin_macho(15, 0), thin_macho(26, 0)])), "26.0")


class ExtractArchiveTest(TempDirMixin, unittest.TestCase):
    def test_tar_gz(self):
        root = self.make_temp_dir()
        archive = make_tar_gz([("pkg/usr/bin/fastfetch", b"bin", 0o755)])
        _core.extract_archive(archive, "a.tar.gz", root)
        path = os.path.join(root, "pkg", "usr", "bin", "fastfetch")
        self.assertEqual(self.read(path), b"bin")
        if os.name != "nt":
            self.assertEqual(os.stat(path).st_mode & 0o777, 0o755)

    def test_zip(self):
        root = self.make_temp_dir()
        _core.extract_archive(make_zip([("presets/", b""), ("fastfetch.exe", b"exe")]), "a.zip", root)
        self.assertEqual(self.read(os.path.join(root, "fastfetch.exe")), b"exe")

    def test_rejects_unsafe_entries(self):
        root = self.make_temp_dir()
        for archive, name in [
            (make_tar_gz([("../evil", b"x", 0o644)]), "a.tar.gz"),
            (make_zip([("/abs/evil", b"x")]), "a.zip"),
            (make_zip([("a/../../evil", b"x")]), "a.zip"),
        ]:
            with self.subTest(name=name), self.assertRaisesRegex(_core.PackfetchError, "Unsafe"):
                _core.extract_archive(archive, name, root)

    def test_rejects_unknown_format(self):
        with self.assertRaisesRegex(_core.PackfetchError, "Unsupported archive format"):
            _core.extract_archive(b"", "a.7z", self.make_temp_dir())


class EnsureFastfetchTest(TempDirMixin, unittest.TestCase):
    def setUp(self):
        self.cache = self.make_temp_dir()
        self.requests = []
        self.resolve_count = 0
        self.latest_version = "9.9.9"

    def context(self, archive, file_name="fastfetch-linux-amd64.tar.gz", include_checksums=True, pinned="2.72.0"):
        def resolve_latest(releases_url):
            self.resolve_count += 1
            return self.latest_version

        def fetch_archive(url):
            self.requests.append(url)
            return archive

        def fetch_checksums(url):
            return {file_name: _core.sha256(archive)} if include_checksums else None

        target = re.sub(r"\.(tar\.gz|zip)$", "", file_name[len("fastfetch-") :])
        return {
            "manifest": {"version": pinned, "releasesUrl": "https://releases.test", "assets": {target: {"file": file_name, "sha256": _core.sha256(archive)}}},
            "env": {"PACKFETCH_CACHE_DIR": self.cache},
            "resolve_latest": resolve_latest,
            "fetch_archive": fetch_archive,
            "fetch_checksums": fetch_checksums,
            "log": lambda message: None,
        }

    def test_downloads_the_pinned_release(self):
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]), include_checksums=False)
        first = _core.ensure_fastfetch(system=LINUX, **context)
        self.assertEqual(first, os.path.join(self.cache, "2.72.0", "linux-amd64", "x", "usr", "bin", "fastfetch"))
        self.assertEqual(self.read(first), b"bin")
        self.assertEqual(_core.ensure_fastfetch(system=LINUX, **context), first)
        self.assertEqual(self.requests, ["https://releases.test/download/2.72.0/fastfetch-linux-amd64.tar.gz"])
        self.assertEqual(self.resolve_count, 0)

    def test_pinned_hash_mismatch(self):
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]))
        context["manifest"]["assets"]["linux-amd64"]["sha256"] = "0" * 64
        with self.assertRaisesRegex(_core.PackfetchError, "Checksum mismatch"):
            _core.ensure_fastfetch(system=LINUX, **context)

    def test_pinned_release_replaces_an_older_cached_update(self):
        self.latest_version = "2.73.1"
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]))
        _core.ensure_fastfetch(system=LINUX, **dict(context, env=dict(context["env"], PACKFETCH_UPDATE="1")))
        context["manifest"]["version"] = "2.74.0"
        self.assertIn("2.74.0", _core.ensure_fastfetch(system=LINUX, **context))

    def test_update_does_not_go_below_the_pinned_release(self):
        self.latest_version = "2.70.0"
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]))
        context["env"]["PACKFETCH_UPDATE"] = "1"
        self.assertIn("2.72.0", _core.ensure_fastfetch(system=LINUX, **context))

    def test_first_auto_update_failure_uses_the_pinned_release(self):
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]))
        context["env"]["PACKFETCH_AUTO_UPDATE"] = "1"

        def fail_resolve(releases_url):
            raise _core.PackfetchError("network down")

        context["resolve_latest"] = fail_resolve
        self.assertIn("2.72.0", _core.ensure_fastfetch(system=LINUX, **context))

    def test_ships_a_pinned_hash_for_each_release_asset(self):
        manifest = _core.load_manifest()
        self.assertRegex(manifest["version"], r"^\d+\.\d+\.\d+$")
        self.assertEqual(manifest["releasesUrl"], "https://github.com/fastfetch-cli/fastfetch/releases")
        for target, asset in manifest["assets"].items():
            self.assertEqual(asset["file"], _core.asset_file_name(target))
            self.assertRegex(asset["sha256"], r"^[0-9a-f]{64}$")

    def test_updates_when_packfetch_update_is_set(self):
        self.latest_version = "2.72.0"
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]))
        first = _core.ensure_fastfetch(system=LINUX, **context)
        self.assertIn("2.72.0", first)

        self.latest_version = "2.73.1"
        update_env = dict(context["env"], PACKFETCH_UPDATE="1")
        updated = _core.ensure_fastfetch(system=LINUX, **dict(context, env=update_env))
        self.assertIn("2.73.1", updated)
        self.assertEqual(self.resolve_count, 1)
        self.assertEqual(_core.ensure_fastfetch(system=LINUX, **context), updated)
        self.assertEqual(self.resolve_count, 1)

    def test_does_not_auto_update_by_default(self):
        self.latest_version = "2.72.0"
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]))
        day = [datetime.date(2026, 12, 20)]
        now = lambda: day[0]

        first = _core.ensure_fastfetch(system=LINUX, now=now, **context)
        self.latest_version = "2.73.1"
        day[0] = datetime.date(2026, 12, 21)
        self.assertEqual(_core.ensure_fastfetch(system=LINUX, now=now, **context), first)
        self.assertEqual(self.resolve_count, 0)

    def test_auto_updates_once_per_day_when_enabled(self):
        self.latest_version = "2.72.0"
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]))
        auto_context = dict(context, env=dict(context["env"], PACKFETCH_AUTO_UPDATE="1"))
        day = [datetime.date(2026, 12, 20)]
        now = lambda: day[0]

        first = _core.ensure_fastfetch(system=LINUX, now=now, **auto_context)
        self.assertIn("2.72.0", first)
        self.assertEqual(self.resolve_count, 1)

        # Same day: does not re-check
        self.latest_version = "2.73.1"
        self.assertEqual(_core.ensure_fastfetch(system=LINUX, now=now, **auto_context), first)
        self.assertEqual(self.resolve_count, 1)

        # Next day: checks and updates to 2.73.1
        day[0] = datetime.date(2026, 12, 21)
        next_day = _core.ensure_fastfetch(system=LINUX, now=now, **auto_context)
        self.assertIn("2.73.1", next_day)
        self.assertEqual(self.resolve_count, 2)

        # Later on that same next day: does not re-check
        self.assertEqual(_core.ensure_fastfetch(system=LINUX, now=now, **auto_context), next_day)
        self.assertEqual(self.resolve_count, 2)

        # Third day, no newer version: checks once, then caches the check for the rest of the day
        day[0] = datetime.date(2026, 12, 22)
        self.assertEqual(_core.ensure_fastfetch(system=LINUX, now=now, **auto_context), next_day)
        self.assertEqual(self.resolve_count, 3)
        self.assertEqual(len(self.requests), 2)
        self.assertEqual(_core.ensure_fastfetch(system=LINUX, now=now, **auto_context), next_day)
        self.assertEqual(self.resolve_count, 3)

    def test_daily_auto_update_falls_back_to_cache_on_error(self):
        self.latest_version = "2.72.0"
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]))
        auto_env = dict(context["env"], PACKFETCH_AUTO_UPDATE="1")
        day = [datetime.date(2026, 12, 20)]
        now = lambda: day[0]

        first = _core.ensure_fastfetch(system=LINUX, now=now, **dict(context, env=auto_env))

        def fail_resolve(releases_url):
            raise _core.PackfetchError("network down")

        day[0] = datetime.date(2026, 12, 21)
        offline = dict(context, env=auto_env, resolve_latest=fail_resolve)
        self.assertEqual(_core.ensure_fastfetch(system=LINUX, now=now, **offline), first)

        update_env = dict(auto_env, PACKFETCH_UPDATE="1")
        with self.assertRaisesRegex(_core.PackfetchError, "network down"):
            _core.ensure_fastfetch(system=LINUX, now=now, **dict(offline, env=update_env))

    def test_requested_version_does_not_change_the_default(self):
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]))
        standard = _core.ensure_fastfetch(system=LINUX, **context)
        requested_env = dict(context["env"], PACKFETCH_VERSION="2.70.0")
        self.assertIn("2.70.0", _core.ensure_fastfetch(system=LINUX, **dict(context, env=requested_env)))
        self.assertEqual(self.resolve_count, 0)
        self.assertEqual(_core.ensure_fastfetch(system=LINUX, **context), standard)

    def test_windows_zip(self):
        context = self.context(make_zip([("fastfetch.exe", b"exe")]), "fastfetch-windows-amd64.zip")
        executable = _core.ensure_fastfetch(system={"platform": "win32", "arch": "x64"}, **context)
        self.assertEqual(os.path.basename(executable), "fastfetch.exe")

    def test_requested_version_without_checksum_is_refused(self):
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]), include_checksums=False)
        context["env"]["PACKFETCH_VERSION"] = "2.70.0"
        with self.assertRaisesRegex(_core.PackfetchError, "No SHA-256 checksum"):
            _core.ensure_fastfetch(system=LINUX, **context)

    def test_download_base_skips_latest_resolution(self):
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]))
        context["env"]["PACKFETCH_DOWNLOAD_BASE"] = "https://mirror.test/ff/"
        _core.ensure_fastfetch(system=LINUX, **context)
        self.assertEqual(self.requests, ["https://mirror.test/ff/fastfetch-linux-amd64.tar.gz"])
        self.assertEqual(self.resolve_count, 0)

    def test_binary_override(self):
        context = self.context(b"")
        context["env"]["PACKFETCH_BINARY"] = "/opt/fastfetch"
        self.assertEqual(_core.ensure_fastfetch(system=LINUX, **context), os.path.abspath("/opt/fastfetch"))
        self.assertEqual(self.resolve_count, 0)

    def test_old_macos_uses_path_or_fails(self):
        archive = make_tar_gz([("ff/usr/bin/fastfetch", thin_macho(26, 0), 0o755)])
        context = self.context(archive, "fastfetch-macos-universal.tar.gz")
        old_mac = {"platform": "darwin", "arch": "arm64", "macos_version": "15.5"}
        context["env"]["PATH"] = os.path.join(self.cache, "empty")
        with self.assertRaisesRegex(_core.PackfetchError, "needs macOS 26.0 or later.*brew install fastfetch"):
            _core.ensure_fastfetch(system=old_mac, **context)

        fastfetch = self.touch(os.path.join(self.cache, "path", "fastfetch"))
        os.chmod(fastfetch, 0o755)
        context["env"]["PATH"] = os.path.dirname(fastfetch)
        if os.name != "nt":
            self.assertEqual(_core.ensure_fastfetch(system=old_mac, **context), fastfetch)

    def test_unsupported_platform(self):
        context = self.context(b"")
        context["env"]["PATH"] = os.path.join(self.cache, "empty")
        with self.assertRaisesRegex(_core.PackfetchError, "No prebuilt fastfetch"):
            _core.ensure_fastfetch(system={"platform": "aix", "arch": "ppc64"}, **context)

    def test_parsers(self):
        self.assertEqual(_core.parse_tag_from_location("https://github.com/fastfetch-cli/fastfetch/releases/tag/2.73.1"), "2.73.1")
        self.assertIsNone(_core.parse_tag_from_location("https://github.com/fastfetch-cli/fastfetch/releases/latest"))
        sums = _core.parse_checksums("{}  fastfetch-linux-amd64.tar.gz\n".format("A" * 64))
        self.assertEqual(sums["fastfetch-linux-amd64.tar.gz"], "a" * 64)

    def test_cache_root(self):
        self.assertEqual(_core.cache_root({"PACKFETCH_CACHE_DIR": "/c"}, "linux", "/h"), os.path.abspath("/c"))
        self.assertEqual(_core.cache_root({}, "linux", "/h"), os.path.join("/h", ".cache", "packfetch"))
        self.assertEqual(_core.cache_root({}, "darwin", "/h"), os.path.join("/h", "Library", "Caches", "packfetch"))
        self.assertEqual(_core.cache_root({"LOCALAPPDATA": "L"}, "win32", "/h"), os.path.join("L", "packfetch", "Cache"))


if __name__ == "__main__":
    unittest.main()
