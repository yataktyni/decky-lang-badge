import hashlib
import importlib.util
import io
import json
import os
import struct
import zipfile
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location('lbk_native', Path(__file__).resolve().parents[1] / 'droiddeck' / 'lbk_native.py')
native = importlib.util.module_from_spec(spec)
spec.loader.exec_module(native)


def asar(path, version):
    package = json.dumps({'version': version}).encode()
    header = json.dumps({'files': {'package.json': {'offset': '0', 'size': len(package)}}}).encode()
    padding = (-len(header)) % 4
    header_size = 8 + len(header) + padding
    path.write_bytes(struct.pack('<4I', 4, header_size, header_size - 4, len(header)) + header + b'\0' * padding + package)


def archive(name='electron'):
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w') as z:
        entry = zipfile.ZipInfo(name)
        entry.external_attr = (0o100755 << 16)
        z.writestr(entry, b'arm64 electron')
    return out.getvalue()


def setup(tmp_path):
    cache = tmp_path / 'cache'
    resources = cache / 'app' / 'resources'
    resources.mkdir(parents=True)
    (cache / '.source').write_text('source stamp')
    asar(resources / 'app.asar', native.LBK_VERSION)
    (resources / 'app.asar.unpacked').mkdir()
    return cache, tmp_path / 'home'


def test_prepare_validates_and_installs_once(tmp_path, monkeypatch):
    cache, home = setup(tmp_path)
    data = archive()
    monkeypatch.setattr(native, 'ELECTRON_SHA256', hashlib.sha256(data).hexdigest())
    assert native.prepare(cache, home, lambda *a, **kw: io.BytesIO(data)) is True
    target = home / '.local/share/decky-lbk-arm64'
    assert os.access(target / 'lbk-launcher', os.X_OK)
    assert os.path.samefile(target / 'resources/app.asar', cache / 'app/resources/app.asar')
    assert (target / 'resources/extensions/spellfix.so').read_bytes() == Path(native.__file__).with_name('spellfix-arm64.bin').read_bytes()
    assert native.prepare(cache, home, lambda *a, **kw: pytest.fail('downloaded twice')) is False
    (cache / '.source').write_text('changed')
    monkeypatch.setattr(native, 'ELECTRON_EXECUTABLE_SHA256', hashlib.sha256(b'arm64 electron').hexdigest())
    monkeypatch.setattr(native, 'SPELLFIX_SHA256', native.file_sha256(target / 'resources/extensions/spellfix.so'))
    assert native.prepare(cache, home, lambda *a, **kw: pytest.fail('downloaded twice')) is False
    assert (target / '.source').read_text() == 'changed'
    (cache / '.source').write_text('changed again')
    (target / 'lbk-launcher').write_bytes(b'untrusted')
    with pytest.raises(ValueError, match='does not match'):
        native.prepare(cache, home)


def test_prepare_rejects_bad_checksum_and_unsafe_archive(tmp_path, monkeypatch):
    cache, home = setup(tmp_path)
    data = archive('../escape')
    with pytest.raises(ValueError, match='checksum'):
        native.prepare(cache, home, lambda *a, **kw: io.BytesIO(data))
    monkeypatch.setattr(native, 'ELECTRON_SHA256', hashlib.sha256(data).hexdigest())
    with pytest.raises(ValueError, match='Unsafe'):
        native.prepare(cache, home, lambda *a, **kw: io.BytesIO(data))
    assert not (home / '.local/share/decky-lbk-arm64').exists()
    assert not (tmp_path / 'escape').exists()


def test_packaged_layout_has_no_personal_device_paths():
    text = Path(native.__file__).with_name('lbk-controller-xbox360.vdf').read_text()
    assert '/root/' not in text
    assert '765611' not in text
    assert 'mouse_wheel SCROLL_UP' in text
    assert 'mouse_wheel SCROLL_DOWN' in text
    assert 'mouse_button LEFT' in text
    assert 'mouse_button RIGHT' in text
