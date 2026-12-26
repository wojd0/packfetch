import base64
import hashlib
import importlib.util
import os
import unittest
import zipfile

from .helpers import TempDirMixin

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), os.pardir, os.pardir))
spec = importlib.util.spec_from_file_location("build_wheels", os.path.join(ROOT, "scripts", "build_wheels.py"))
build_wheels = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build_wheels)

INFO = {"version": "1.2.3", "summary": "test", "homepage": "https://home.test/", "author": "test", "keywords": "fastfetch"}


class BuildWheelsTest(TempDirMixin, unittest.TestCase):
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

    def test_universal_wheel(self):
        out = self.make_temp_dir()
        wheel = build_wheels.build(out, INFO, lambda message: None)[0]
        self.assertEqual(os.path.basename(wheel), "packfetch-1.2.3-py3-none-any.whl")
        with zipfile.ZipFile(wheel) as archive:
            names = archive.namelist()
            self.assertIn("packfetch/__init__.py", names)
            self.assertIn("packfetch/__main__.py", names)
            self.assertIn("packfetch/_core.py", names)
            self.assertFalse(any(name.startswith("packfetch/_fastfetch/") for name in names))
            self.assertEqual(archive.read("packfetch/fastfetch.json"), self.read(os.path.join(ROOT, "fastfetch.json")))
            wheel_file = archive.read("packfetch-1.2.3.dist-info/WHEEL").decode()
            self.assertIn("Root-Is-Purelib: true", wheel_file)
            self.assertIn("Tag: py3-none-any", wheel_file)
            self.assertIn("packfetch = packfetch:main", archive.read("packfetch-1.2.3.dist-info/entry_points.txt").decode())
            metadata = archive.read("packfetch-1.2.3.dist-info/METADATA").decode()
            self.assertIn("Name: packfetch\nVersion: 1.2.3\n", metadata)
            self.assertIn("License-Expression: MIT\n", metadata)
            self.assertIn("Project-URL: Homepage, https://home.test/\n", metadata)
            self.assertIn("packfetch-1.2.3.dist-info/licenses/LICENSE", names)
        self.assert_valid_record(wheel)

    def test_readme_links_become_absolute(self):
        text = build_wheels.absolute_links("[a](LICENSE) [b](https://x.test) [c](#usage)")
        self.assertEqual(text, "[a](https://github.com/wojd0/packfetch/blob/main/LICENSE) [b](https://x.test) [c](#usage)")


if __name__ == "__main__":
    unittest.main()
