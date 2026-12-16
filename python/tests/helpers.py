import io
import os
import shutil
import tarfile
import tempfile
import zipfile


def make_tar_gz(entries):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
        for name, data, mode in entries:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = mode
            archive.addfile(info, io.BytesIO(data))
    return buffer.getvalue()


def make_zip(entries):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in entries:
            archive.writestr(name, data)
    return buffer.getvalue()


class TempDirMixin:
    def make_temp_dir(self):
        directory = tempfile.mkdtemp(prefix="packfetch-test-")
        self.addCleanup(shutil.rmtree, directory, True)
        return directory

    def read(self, path):
        with open(path, "rb") as handle:
            return handle.read()

    def touch(self, path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb"):
            pass
        return path
