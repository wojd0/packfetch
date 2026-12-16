import os
import unittest

from packfetch import _core

from .helpers import TempDirMixin, make_tar_gz, make_zip

LINUX = {"platform": "linux", "arch": "x64", "libc": "glibc", "libc_version": "2.39", "os_version": "", "macos_version": None}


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

    def test_manifest_has_assets_for_targets(self):
        manifest = _core.load_manifest()
        for system, expected in self.cases:
            if expected:
                self.assertIn(expected, manifest["assets"])

    def test_architecture_names(self):
        self.assertEqual(_core._arch_name("AMD64"), "x64")
        self.assertEqual(_core._arch_name("aarch64"), "arm64")
        self.assertEqual(_core._arch_name("armv7l"), "arm")
        self.assertEqual(_core._arch_name("i686"), "ia32")
        self.assertEqual(_core._arch_name("ppc64le"), "ppc64")

    def test_minimum_macos(self):
        asset = {"minOs": "26.0"}
        self.assertTrue(_core.meets_minimum_os(asset, {"platform": "darwin", "macos_version": "26.1"}))
        self.assertFalse(_core.meets_minimum_os(asset, {"platform": "darwin", "macos_version": "15.6.1"}))
        self.assertTrue(_core.meets_minimum_os(asset, {"platform": "linux"}))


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
        self.bundled = os.path.join(self.cache, "no-bundle")
        self.requests = []

    def context(self, archive, file_name="fastfetch-linux-amd64.tar.gz", target="linux-amd64"):
        manifest = {
            "version": "9.9.9",
            "downloadBase": "https://example.test/releases/9.9.9",
            "assets": {target: {"file": file_name, "size": len(archive), "sha256": _core.sha256(archive)}},
        }

        def fetch_archive(url):
            self.requests.append(url)
            return archive

        return {
            "env": {"PACKFETCH_CACHE_DIR": self.cache},
            "manifest": manifest,
            "fetch_archive": fetch_archive,
            "log": lambda message: None,
            "bundled_dir": self.bundled,
        }

    def test_downloads_and_caches(self):
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]))
        first = _core.ensure_fastfetch(system=LINUX, **context)
        self.assertEqual(first, os.path.join(self.cache, "9.9.9", "linux-amd64", "x", "usr", "bin", "fastfetch"))
        self.assertEqual(self.read(first), b"bin")
        self.assertEqual(_core.ensure_fastfetch(system=LINUX, **context), first)
        self.assertEqual(self.requests, ["https://example.test/releases/9.9.9/fastfetch-linux-amd64.tar.gz"])

    def test_windows_zip(self):
        context = self.context(make_zip([("fastfetch.exe", b"exe")]), "fastfetch-windows-amd64.zip", "windows-amd64")
        executable = _core.ensure_fastfetch(system={"platform": "win32", "arch": "x64"}, **context)
        self.assertEqual(os.path.basename(executable), "fastfetch.exe")

    def test_checksum_mismatch(self):
        context = self.context(make_tar_gz([("x/usr/bin/fastfetch", b"bin", 0o755)]))
        context["manifest"]["assets"]["linux-amd64"]["sha256"] = "0" * 64
        with self.assertRaisesRegex(_core.PackfetchError, "Checksum mismatch"):
            _core.ensure_fastfetch(system=LINUX, **context)

    def test_prefers_bundled_build(self):
        executable = self.touch(os.path.join(self.bundled, "bin", "fastfetch"))
        _core.write_marker(self.bundled, "9.9.9", "linux-amd64", executable)
        context = self.context(b"")
        self.assertEqual(_core.ensure_fastfetch(system=LINUX, **context), executable)
        self.assertEqual(self.requests, [])

    def test_forced_target_skips_other_bundled_build(self):
        executable = self.touch(os.path.join(self.bundled, "bin", "fastfetch"))
        _core.write_marker(self.bundled, "9.9.9", "linux-amd64", executable)
        context = self.context(make_tar_gz([("y/usr/bin/fastfetch", b"bin", 0o755)]), target="linux-amd64-polyfilled")
        context["env"]["PACKFETCH_TARGET"] = "linux-amd64-polyfilled"
        self.assertIn("linux-amd64-polyfilled", _core.ensure_fastfetch(system=LINUX, **context))

    def test_binary_override(self):
        context = self.context(b"")
        context["env"]["PACKFETCH_BINARY"] = "/opt/fastfetch"
        self.assertEqual(_core.ensure_fastfetch(system=LINUX, **context), os.path.abspath("/opt/fastfetch"))

    def test_old_macos_uses_path_or_fails(self):
        context = self.context(b"", "fastfetch-macos-universal.tar.gz", "macos-universal")
        context["manifest"]["assets"]["macos-universal"]["minOs"] = "26.0"
        old_mac = {"platform": "darwin", "arch": "arm64", "macos_version": "15.5"}
        context["env"]["PATH"] = os.path.join(self.cache, "empty")
        with self.assertRaisesRegex(_core.PackfetchError, "needs macOS 26.0 or later.*brew install fastfetch"):
            _core.ensure_fastfetch(system=old_mac, **context)
        fastfetch = self.touch(os.path.join(self.cache, "path", "fastfetch"))
        os.chmod(fastfetch, 0o755)
        context["env"]["PATH"] = os.path.dirname(fastfetch)
        if os.name != "nt":
            self.assertEqual(_core.ensure_fastfetch(system=old_mac, **context), fastfetch)
        self.assertEqual(self.requests, [])

    def test_unsupported_platform(self):
        context = self.context(b"")
        context["env"]["PATH"] = os.path.join(self.cache, "empty")
        with self.assertRaisesRegex(_core.PackfetchError, "No prebuilt fastfetch"):
            _core.ensure_fastfetch(system={"platform": "aix", "arch": "ppc64"}, **context)

    def test_cache_root(self):
        self.assertEqual(_core.cache_root({"PACKFETCH_CACHE_DIR": "/c"}, "linux", "/h"), os.path.abspath("/c"))
        self.assertEqual(_core.cache_root({}, "linux", "/h"), os.path.join("/h", ".cache", "packfetch"))
        self.assertEqual(_core.cache_root({}, "darwin", "/h"), os.path.join("/h", "Library", "Caches", "packfetch"))
        self.assertEqual(_core.cache_root({"LOCALAPPDATA": "L"}, "win32", "/h"), os.path.join("L", "packfetch", "Cache"))


if __name__ == "__main__":
    unittest.main()
