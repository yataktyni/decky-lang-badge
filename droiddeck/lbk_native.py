"""Prepare the tested ARM64 Electron runtime for LBK 2.25.2 on DroidDeck."""
import hashlib
import json
import os
import shutil
import stat
import struct
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ELECTRON_VERSION = '44.9.1'
ELECTRON_SHA256 = '16e1f8f7993ca45bc3c2594d75da9d0f3bbd66d691f8cc408747e135c49cb1ad'
ELECTRON_EXECUTABLE_SHA256 = 'cf5c8d9e1b2d6aed3fdbdfc991a119a28fb3ab89200b21dc07353fb8011fe06a'
SPELLFIX_SHA256 = 'fe54ba85bb55a1ca8c22b710f5eea3b414388eaac3c3c07662c29aa08f75f123'
LBK_VERSION = '2.25.2'


def file_sha256(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def app_version(asar):
    with open(asar, 'rb') as stream:
        size, header_size, _, json_size = struct.unpack('<4I', stream.read(16))
        if size != 4 or not 0 < json_size <= 16 * 1024 * 1024 or header_size < json_size + 8:
            raise ValueError('Invalid ASAR header')
        header = json.loads(stream.read(json_size))
        entry = header['files']['package.json']
        if entry['size'] > 1024 * 1024:
            raise ValueError('Invalid ASAR package metadata')
        stream.seek(8 + header_size + int(entry['offset']))
        return json.loads(stream.read(entry['size']))['version']


def prepare(cache, home, download=urllib.request.urlopen):
    cache, home = Path(cache), Path(home)
    source = cache / '.source'
    resources = cache / 'app' / 'resources'
    asar = resources / 'app.asar'
    if app_version(asar) != LBK_VERSION:
        raise ValueError('Native runtime is only verified with LBK ' + LBK_VERSION)
    target = home / '.local' / 'share' / 'decky-lbk-arm64'
    if target.exists():
        if ((target / '.source').read_bytes() == source.read_bytes()
                and (target / 'lbk-launcher').is_file()
                and os.path.samefile(target / 'resources' / 'app.asar', asar)):
            return False
        if (os.path.samefile(target / 'resources' / 'app.asar', asar)
                and file_sha256(target / 'lbk-launcher') == ELECTRON_EXECUTABLE_SHA256
                and file_sha256(target / 'resources' / 'extensions' / 'spellfix.so') == SPELLFIX_SHA256):
            stamp = target / '.source.tmp'
            shutil.copyfile(source, stamp)
            os.replace(stamp, target / '.source')
            return False
        raise ValueError('An existing native runtime does not match this LBK version')
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.decky-lbk-arm64-', dir=target.parent) as tmp:
        tmp = Path(tmp)
        archive = tmp / 'electron.zip'
        url = f'https://github.com/electron/electron/releases/download/v{ELECTRON_VERSION}/electron-v{ELECTRON_VERSION}-linux-arm64.zip'
        req = urllib.request.Request(url, headers={'User-Agent': 'decky-lang-badge'})
        digest = hashlib.sha256()
        with download(req, timeout=300) as response, archive.open('wb') as out:
            while True:
                chunk = response.read(65536)
                if not chunk:
                    break
                digest.update(chunk)
                out.write(chunk)
        if digest.hexdigest() != ELECTRON_SHA256:
            raise ValueError('Electron archive checksum mismatch')
        runtime = tmp / 'runtime'
        runtime.mkdir()
        with zipfile.ZipFile(archive) as zf:
            for item in zf.infolist():
                path = Path(item.filename)
                if path.is_absolute() or '..' in path.parts or stat.S_ISLNK(item.external_attr >> 16):
                    raise ValueError('Unsafe Electron archive entry')
            zf.extractall(runtime)
            for item in zf.infolist():
                mode = (item.external_attr >> 16) & 0o777
                if mode and not item.is_dir():
                    (runtime / item.filename).chmod(mode)
        binary = runtime / 'electron'
        binary.rename(runtime / 'lbk-launcher')
        (runtime / 'lbk-launcher').chmod(0o755)
        dest = runtime / 'resources'
        dest.mkdir(exist_ok=True)
        for item in resources.iterdir():
            if item.name == 'extensions':
                continue
            (dest / item.name).symlink_to(item.resolve(), target_is_directory=item.is_dir())
        (dest / 'extensions').mkdir()
        shutil.copyfile(Path(__file__).with_name('spellfix-arm64.bin'), dest / 'extensions' / 'spellfix.so')
        shutil.copyfile(source, runtime / '.source')
        os.rename(runtime, target)
    return True
