import base64
import hashlib
import importlib.util
import os
import zipfile
import unittest

from packfetch import _core

from .helpers import TempDirMixin, make_tar_gz, make_zip

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), os.pardir, os.pardir))
spec = importlib.util.spec_from_file_location("build_wheels", os.path.join(ROOT, "scripts", "build_wheels.py"))
build_wheels = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build_wheels)

INFO = {"version": "1.2.3", "summary": "test", "author": "test", "keywords": "fastfetch"}


class BuildWheelsTest(TempDirMixin, unittest.TestCase):
    def build(self, target, file_name, archive, extra=None):
        manifest = {
            "version": "9.9.9",
            "downloadBase": "https://example.test",
            "assets": {target: dict({"file": file_name, "size": len(archive), "sha256": _core.sha256(archive)}, **(extra or {}))},
        }
        out = self.make_temp_dir()
        return build_wheels.build(out, [target], manifest, lambda url: archive, None, INFO, lambda message: None)[0]

    def assert_valid_record(self, wheel):
        with zipfile.ZipFile(wheel) as archive:
            record = archive.read("packfetch-1.2.3.dist-info/RECORD").decode().splitlines()
            listed = set()
            for line in record:
                name, digest, size = line.rsplit(",", 2)
                listed.add(name)
                if not digest:
                    continue
                data = archive.read(name)
                expected = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode()
                self.assertEqual(digest, "sha256=" + expected)
                self.assertEqual(int(size), len(data))
            self.assertEqual(listed, set(archive.namelist()))

    def test_linux_wheel(self):
        archive = make_tar_gz([
            ("ff/usr/bin/fastfetch", b"bin", 0o755),
            ("ff/usr/bin/flashfetch", b"other", 0o755),
            ("ff/usr/share/fastfetch/presets/all.jsonc", b"{}", 0o644),
        ])
        wheel = self.build("linux-amd64-polyfilled", "fastfetch-linux-amd64-polyfilled.tar.gz", archive)
        self.assertEqual(os.path.basename(wheel), "packfetch-1.2.3-py3-none-manylinux_2_17_x86_64.manylinux2014_x86_64.whl")
        with zipfile.ZipFile(wheel) as wheel_archive:
            names = wheel_archive.namelist()
            executable = wheel_archive.getinfo("packfetch/_fastfetch/ff/usr/bin/fastfetch")
            self.assertEqual((executable.external_attr >> 16) & 0o777, 0o755)
            self.assertIn("packfetch/_fastfetch/ff/usr/share/fastfetch/presets/all.jsonc", names)
            self.assertNotIn("packfetch/_fastfetch/ff/usr/bin/flashfetch", names)
            self.assertIn("packfetch/_fastfetch/.packfetch-install.json", names)
            self.assertIn("packfetch/fastfetch.json", names)
            wheel_file = wheel_archive.read("packfetch-1.2.3.dist-info/WHEEL").decode()
            self.assertIn("Root-Is-Purelib: false", wheel_file)
            self.assertIn("Tag: py3-none-manylinux_2_17_x86_64", wheel_file)
            self.assertIn("Tag: py3-none-manylinux2014_x86_64", wheel_file)
            self.assertIn("packfetch = packfetch:main", wheel_archive.read("packfetch-1.2.3.dist-info/entry_points.txt").decode())
            metadata = wheel_archive.read("packfetch-1.2.3.dist-info/METADATA").decode()
            self.assertIn("Name: packfetch\nVersion: 1.2.3\n", metadata)
            self.assertIn("License-Expression: MIT\n", metadata)
            self.assertIn("packfetch-1.2.3.dist-info/licenses/LICENSE", names)
            self.assertIn("packfetch-1.2.3.dist-info/licenses/THIRD_PARTY_NOTICES.md", names)
        self.assert_valid_record(wheel)

    def test_macos_wheel_uses_minimum_os(self):
        archive = make_tar_gz([("ff/usr/bin/fastfetch", b"bin", 0o755)])
        wheel = self.build("macos-universal", "fastfetch-macos-universal.tar.gz", archive, {"minOs": "26.0"})
        self.assertTrue(wheel.endswith("-py3-none-macosx_26_0_universal2.whl"))

    def test_windows_wheel(self):
        wheel = self.build("windows-amd64", "fastfetch-windows-amd64.zip", make_zip([("fastfetch.exe", b"exe"), ("lua55.dll", b"dll")]))
        self.assertTrue(wheel.endswith("-py3-none-win_amd64.whl"))
        with zipfile.ZipFile(wheel) as archive:
            names = archive.namelist()
            self.assertIn("packfetch/_fastfetch/lua55.dll", names)
            metadata = archive.read("packfetch-1.2.3.dist-info/METADATA").decode()
            self.assertIn("License-Expression: MIT AND LGPL-2.1-or-later\n", metadata)
            for name in ("licenses/pawnio/COPYING", "licenses/pawnio/IntelMSR.p", "licenses/MinGW-w64-runtime.txt", "THIRD_PARTY_NOTICES.md"):
                self.assertIn("License-File: " + name + "\n", metadata)
                self.assertIn("packfetch-1.2.3.dist-info/licenses/" + name, names)
        self.assert_valid_record(wheel)

    def test_pure_wheel(self):
        out = self.make_temp_dir()
        manifest = {"version": "9.9.9", "downloadBase": "https://example.test", "assets": {}}
        wheel = build_wheels.build(out, ["any"], manifest, None, None, INFO, lambda message: None)[0]
        self.assertTrue(wheel.endswith("packfetch-1.2.3-py3-none-any.whl"))
        with zipfile.ZipFile(wheel) as archive:
            self.assertFalse(any(name.startswith("packfetch/_fastfetch/") for name in archive.namelist()))
            self.assertIn("Root-Is-Purelib: true", archive.read("packfetch-1.2.3.dist-info/WHEEL").decode())
        self.assert_valid_record(wheel)

    def test_checksum_mismatch(self):
        manifest = {"version": "9.9.9", "downloadBase": "https://example.test", "assets": {"linux-amd64": {"file": "a.tar.gz", "size": 1, "sha256": "0" * 64}}}
        with self.assertRaisesRegex(_core.PackfetchError, "Checksum mismatch"):
            build_wheels.build(self.make_temp_dir(), ["linux-amd64"], manifest, lambda url: b"x", None, INFO, lambda message: None)

    def test_readme_links_become_absolute(self):
        text = build_wheels.absolute_links("[a](LICENSE) [b](https://x.test) [c](#usage)")
        self.assertEqual(text, "[a](https://github.com/wojd0/packfetch/blob/main/LICENSE) [b](https://x.test) [c](#usage)")


if __name__ == "__main__":
    unittest.main()
