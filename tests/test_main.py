import io
import json
import os
import sys
import types
import zipfile
from pathlib import Path

sys.path.insert(0, os.getcwd())

import pytest


# ---- Stub decky before importing main ----
class _DummyLogger:
    def info(self, *args, **kwargs):
        pass

    def error(self, *args, **kwargs):
        pass

    def warn(self, *args, **kwargs):
        pass


decky_stub = types.SimpleNamespace(
    logger=_DummyLogger(),
    DECKY_PLUGIN_SETTINGS_DIR="/tmp"
)
sys.modules["decky"] = decky_stub

import main  # noqa: E402


@pytest.mark.asyncio
async def test_get_current_version_reads_plugin_json(tmp_path, monkeypatch):
    plugin_json = tmp_path / "plugin.json"
    plugin_json.write_text(json.dumps({"version": "1.6.5"}), encoding="utf-8")

    monkeypatch.setattr(main.os.path, "abspath", lambda _: str(tmp_path / "main.py"))

    plugin = main.Plugin()
    version = await plugin.get_current_version()
    assert version == "1.6.5"


@pytest.mark.asyncio
async def test_get_latest_version_update_available(monkeypatch):
    plugin = main.Plugin()

    async def fake_current():
        return "1.0.0"

    async def fake_http_get(url, headers=None):
        return json.dumps([
            {"tag_name": "v0.9.0", "draft": False, "prerelease": False},
            {"tag_name": "v1.2.0", "draft": False, "prerelease": False},
            {"tag_name": "v1.1.5", "draft": False, "prerelease": False},
        ])

    monkeypatch.setattr(plugin, "get_current_version", fake_current)
    monkeypatch.setattr(main, "http_get", fake_http_get)

    info = await plugin.get_latest_version()
    assert info["current"] == "1.0.0"
    assert info["latest"] == "1.2.0"
    assert info["latest_tag"] == "v1.2.0"
    assert info["update_available"] is True


@pytest.mark.asyncio
async def test_get_latest_version_handles_suffixed_tags(monkeypatch):
    plugin = main.Plugin()

    async def fake_current():
        return "1.6.4"

    async def fake_http_get(url, headers=None):
        return json.dumps([
            {"tag_name": "v1.6.5-node24fix", "draft": False, "prerelease": False},
            {"tag_name": "v1.6.4", "draft": False, "prerelease": False},
        ])

    monkeypatch.setattr(plugin, "get_current_version", fake_current)
    monkeypatch.setattr(main, "http_get", fake_http_get)

    info = await plugin.get_latest_version()
    assert info["current"] == "1.6.4"
    assert info["latest"] == "1.6.5"
    assert info["latest_tag"] == "v1.6.5-node24fix"
    assert info["update_available"] is True


@pytest.mark.asyncio
async def test_get_latest_version_http_failure(monkeypatch):
    plugin = main.Plugin()

    async def fake_current():
        return "1.0.0"

    async def fake_http_get(url, headers=None):
        return None

    async def fake_redirect(url):
        return None

    monkeypatch.setattr(plugin, "get_current_version", fake_current)
    monkeypatch.setattr(main, "http_get", fake_http_get)
    monkeypatch.setattr(main, "resolve_latest_release_tag_via_redirect", fake_redirect)

    info = await plugin.get_latest_version()
    assert info["current"] == "1.0.0"
    assert info["latest"] is None
    assert info["update_available"] is False


@pytest.mark.asyncio
async def test_get_latest_version_falls_back_to_web_redirect_on_api_rate_limit(monkeypatch):
    plugin = main.Plugin()

    async def fake_current():
        return "2.2.0"

    async def fake_http_get(url, headers=None):
        return None

    async def fake_redirect(url):
        assert url == "https://github.com/yataktyni/decky-lang-badge/releases/latest"
        return "v2.2.1"

    monkeypatch.setattr(plugin, "get_current_version", fake_current)
    monkeypatch.setattr(main, "http_get", fake_http_get)
    monkeypatch.setattr(main, "resolve_latest_release_tag_via_redirect", fake_redirect)

    info = await plugin.get_latest_version()
    assert info["source_ok"] is True
    assert info["error"] is None
    assert info["current"] == "2.2.0"
    assert info["latest"] == "2.2.1"
    assert info["latest_tag"] == "v2.2.1"
    assert info["update_available"] is True


@pytest.mark.asyncio
async def test_get_latest_version_ignores_draft_and_prerelease(monkeypatch):
    plugin = main.Plugin()

    async def fake_current():
        return "1.0.0"

    async def fake_http_get(url, headers=None):
        return json.dumps([
            {"tag_name": "v9.9.9", "draft": True, "prerelease": False},
            {"tag_name": "v8.8.8", "draft": False, "prerelease": True},
            {"tag_name": "v1.2.3", "draft": False, "prerelease": False},
        ])

    monkeypatch.setattr(plugin, "get_current_version", fake_current)
    monkeypatch.setattr(main, "http_get", fake_http_get)

    info = await plugin.get_latest_version()
    assert info["latest"] == "1.2.3"
    assert info["latest_tag"] == "v1.2.3"
    assert info["update_available"] is True


@pytest.mark.asyncio
async def test_prerelease_displays_suffix_and_recognizes_stable_release(monkeypatch):
    plugin = main.Plugin()

    async def fake_current():
        return "1.2.3-rc.1"

    async def fake_http_get(url, headers=None):
        return json.dumps([
            {"tag_name": "v1.2.3", "draft": False, "prerelease": False},
            {"tag_name": "v1.2.4-beta.1", "draft": False, "prerelease": True},
        ])

    monkeypatch.setattr(plugin, "get_current_version", fake_current)
    monkeypatch.setattr(main, "http_get", fake_http_get)
    info = await plugin.get_latest_version()
    assert info["current"] == "1.2.3-rc.1"
    assert info["latest"] == "1.2.3"
    assert info["update_available"] is True


@pytest.mark.asyncio
async def test_update_plugin_already_current(monkeypatch):
    plugin = main.Plugin()

    async def fake_latest():
        return {"update_available": False, "current": "1.0.0", "latest": "1.0.0"}

    monkeypatch.setattr(plugin, "get_latest_version", fake_latest)

    result = await plugin.update_plugin()
    assert result["success"] is True
    assert result.get("already_current") is True


def _make_release_zip(with_root=True):
    bio = io.BytesIO()
    with zipfile.ZipFile(bio, "w", zipfile.ZIP_DEFLATED) as z:
        files = {
            "plugin.json": json.dumps({"version": "9.9.9"}),
            "main.py": "# updated backend\n",
            "dist/index.js": "// updated frontend\n",
        }
        for rel, content in files.items():
            name = f"decky-lang-badge/{rel}" if with_root else rel
            z.writestr(name, content)
    return bio.getvalue()


@pytest.mark.asyncio
@pytest.mark.parametrize("with_root", [True, False])
async def test_update_plugin_extracts_release_zip(tmp_path, monkeypatch, with_root):
    plugin = main.Plugin()

    async def fake_latest():
        return {"update_available": True, "current": "1.0.0", "latest": "9.9.9"}

    async def fake_binary(url, headers=None):
        return _make_release_zip(with_root=with_root)

    monkeypatch.setattr(plugin, "get_latest_version", fake_latest)
    monkeypatch.setattr(main, "http_get_binary", fake_binary)
    monkeypatch.setattr(main.os.path, "abspath", lambda _: str(tmp_path / "main.py"))

    # seed existing files to ensure overwrite
    (tmp_path / "plugin.json").write_text(json.dumps({"version": "1.0.0"}), encoding="utf-8")
    (tmp_path / "main.py").write_text("# old backend\n", encoding="utf-8")
    (tmp_path / "dist").mkdir(parents=True, exist_ok=True)
    (tmp_path / "dist" / "index.js").write_text("// old frontend\n", encoding="utf-8")

    result = await plugin.update_plugin()
    assert result["success"] is True
    assert result.get("needs_restart") is True
    assert result.get("version") == "9.9.9"

    new_ver = json.loads((tmp_path / "plugin.json").read_text(encoding="utf-8"))["version"]
    assert new_ver == "9.9.9"
    assert (tmp_path / "main.py").read_text(encoding="utf-8") == "# updated backend\n"
    assert (tmp_path / "dist" / "index.js").read_text(encoding="utf-8") == "// updated frontend\n"


@pytest.mark.asyncio
async def test_update_plugin_invalid_zip(tmp_path, monkeypatch):
    plugin = main.Plugin()

    async def fake_latest():
        return {"update_available": True, "current": "1.0.0", "latest": "9.9.9"}

    async def fake_binary(url, headers=None):
        return b"not-a-valid-zip"

    monkeypatch.setattr(plugin, "get_latest_version", fake_latest)
    monkeypatch.setattr(main, "http_get_binary", fake_binary)
    monkeypatch.setattr(main.os.path, "abspath", lambda _: str(tmp_path / "main.py"))

    result = await plugin.update_plugin()
    assert result["success"] is False
    assert result["error"] == "Invalid zip file"


@pytest.mark.asyncio
async def test_update_plugin_blocks_zip_slip(tmp_path, monkeypatch):
    plugin = main.Plugin()

    bio = io.BytesIO()
    with zipfile.ZipFile(bio, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("safe.txt", "should-not-write-before-validation")
        z.writestr("../escaped.txt", "pwned")

    async def fake_latest():
        return {"update_available": True, "current": "1.0.0", "latest": "9.9.9"}

    async def fake_binary(url, headers=None):
        return bio.getvalue()

    monkeypatch.setattr(plugin, "get_latest_version", fake_latest)
    monkeypatch.setattr(main, "http_get_binary", fake_binary)
    monkeypatch.setattr(main.os.path, "abspath", lambda _: str(tmp_path / "main.py"))

    result = await plugin.update_plugin()
    assert result["success"] is False
    assert "Unsafe zip entry path" in result["error"]
    assert not (tmp_path.parent / "escaped.txt").exists()
    assert not (tmp_path / "safe.txt").exists()


def test_settings_load_save_merge_defaults(tmp_path, monkeypatch):
    decky_stub.DECKY_PLUGIN_SETTINGS_DIR = str(tmp_path)

    plugin = main.Plugin()
    plugin.settings_file = str(tmp_path / "settings.json")

    # Write partial settings and ensure defaults merge
    partial = {"badgeType": "icon-only", "offsetX": 42}
    Path(plugin.settings_file).write_text(json.dumps(partial), encoding="utf-8")

    loaded = plugin._load_settings()
    assert loaded["badgeType"] == "icon-only"
    assert loaded["offsetX"] == 42
    # default still present
    assert main.DEFAULT_SETTINGS["badgePosition"] == "top-left"
    assert main.DEFAULT_SETTINGS["thumbnailPosition"] == "top-right"
    assert main.DEFAULT_SETTINGS["offsetY"] == 90
    assert loaded["offsetY"] == main.DEFAULT_SETTINGS["offsetY"]

    # Save flow
    plugin.settings["offsetY"] = 123
    assert plugin._save_settings() is True

    reloaded = json.loads(Path(plugin.settings_file).read_text(encoding="utf-8"))
    assert reloaded["offsetY"] == 123


def _create_mock_lbk_db(db_path: Path):
    import sqlite3

    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        """
        CREATE TABLE games (
            id TEXT PRIMARY KEY,
            slug TEXT NOT NULL,
            name TEXT NOT NULL,
            team TEXT NOT NULL,
            version TEXT,
            status TEXT NOT NULL,
            approved INTEGER NOT NULL DEFAULT 0,
            hide INTEGER NOT NULL DEFAULT 0,
            user_unlocked INTEGER NOT NULL DEFAULT 0,
            translation_progress INTEGER NOT NULL DEFAULT 0,
            voice_progress INTEGER,
            voice_archive_path TEXT,
            achievements_archive_path TEXT,
            ai TEXT,
            downloads INTEGER DEFAULT 0,
            steam_app_id INTEGER
        )
        """
    )
    conn.executemany(
        """
        INSERT INTO games (
            id, slug, name, team, version, status, approved, hide, user_unlocked,
            translation_progress, voice_progress, voice_archive_path,
            achievements_archive_path, ai, downloads, steam_app_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            ("g1", "hollow-knight", "Hollow Knight", "Команда А", "1.5", "released", 1, 0, 0, 100, 50, "v.zip", "a.zip", None, 500, 367520),
            ("g2", "hollow-knight", "Hollow Knight", "Team B", "0.9", "in_progress", 1, 0, 0, 60, None, None, None, "edited", 100, 367520),
            ("g3", "hollow-knight", "Hollow Knight", "Hidden Team", "1.0", "released", 1, 1, 0, 100, None, None, None, None, 999, 367520),
            ("g4", "hollow-knight", "Hollow Knight", "Unapproved", "1.0", "released", 0, 0, 0, 100, None, None, None, None, 999, 367520),
        ],
    )
    conn.commit()
    conn.close()


@pytest.mark.asyncio
async def test_get_lbk_status_and_translations(tmp_path, monkeypatch):
    fake_home = tmp_path / "deck"
    db_path = fake_home / ".var" / "app" / "com.lbk.launcher" / "config" / "lbk-launcher" / "lbk.db"
    _create_mock_lbk_db(db_path)

    cache_dir = db_path.parent / "installation-cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    (cache_dir / "g1.json").write_text(json.dumps({"gameId": "g1", "version": "1.5"}), encoding="utf-8")

    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(fake_home))

    plugin = main.Plugin()
    status = await plugin.get_lbk_status()
    assert status["installed"] is False
    assert status["db_found"] is True
    assert status["db_path"] == str(db_path)

    result = await plugin.get_lbk_translations("367520")
    assert result["available"] is True
    assert result["installed_any"] is True
    assert len(result["translations"]) == 2
    assert result["translations"][0]["id"] == "g1"
    assert result["translations"][0]["installed"] is True
    assert result["translations"][0]["has_voice"] is True
    assert result["translations"][0]["has_achievements"] is True
    assert result["translations"][0]["deep_link"].startswith("lbk://games/hollow-knight/")
    assert result["translations"][1]["id"] == "g2"
    assert result["translations"][1]["installed"] is False


@pytest.mark.asyncio
async def test_open_in_lbk_launches_detached(tmp_path, monkeypatch):
    launched = {}

    def fake_popen(cmd, **kwargs):
        launched["cmd"] = cmd
        launched["kwargs"] = kwargs
        return object()

    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(tmp_path))
    monkeypatch.setattr(main, "_get_decky_user", lambda: "deck")
    monkeypatch.setattr(main, "_find_lbk_launcher", lambda _: ("flatpak", "com.lbk.launcher"))
    monkeypatch.setattr(main.subprocess, "Popen", fake_popen)

    plugin = main.Plugin()
    res = await plugin.open_in_lbk("hollow-knight", "Команда А")
    assert res["success"] is True
    assert res["method"] == "flatpak"
    assert launched["cmd"][0:3] == ["flatpak", "run", "com.lbk.launcher"]
    assert launched["cmd"][3] == "lbk://games/hollow-knight/%D0%9A%D0%BE%D0%BC%D0%B0%D0%BD%D0%B4%D0%B0%20%D0%90"
    assert launched["kwargs"]["start_new_session"] is True

    spec = await plugin.get_lbk_launch_spec("hollow-knight", "Команда А")
    assert spec["success"] is True
    assert spec["method"] == "flatpak"
    assert "com.lbk.launcher" in spec["args"]
    assert "lbk://games/hollow-knight/%D0%9A%D0%BE%D0%BC%D0%B0%D0%BD%D0%B4%D0%B0%20%D0%90" in spec["args"]

    result = await plugin.launch_lbk_launcher()
    assert result["success"] is True
    assert launched["cmd"] == ["flatpak", "run", "com.lbk.launcher"]


@pytest.mark.asyncio
async def test_lbk_deep_link_uses_shortcut_installation_and_rejects_other_paths(tmp_path, monkeypatch):
    launched = []
    appimage = tmp_path / "LBK-Launcher.AppImage"
    appimage.write_text("test")
    appimage.chmod(0o755)
    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(tmp_path))
    monkeypatch.setattr(main, "_get_decky_user", lambda: "deck")
    monkeypatch.setattr(main, "_find_lbk_launcher", lambda _: ("flatpak", "com.lbk.launcher"))
    monkeypatch.setattr(main.subprocess, "Popen", lambda cmd, **kwargs: launched.append(cmd))
    result = await main.Plugin().open_in_lbk("hollow-knight", "team", str(appimage))
    assert result["success"] is True
    assert launched[0][0] == str(appimage)
    assert "--no-sandbox" in launched[0]
    assert "--disable-gpu-sandbox" in launched[0]
    assert launched[0][-1].startswith("lbk://games/hollow-knight/")
    result = await main.Plugin().open_in_lbk("hollow-knight", "team", "/bin/sh")
    assert result["success"] is False
    assert len(launched) == 1


@pytest.mark.asyncio
async def test_get_lbk_catalog_map_and_update_flag(tmp_path, monkeypatch):
    fake_home = tmp_path / "deck"
    db_path = fake_home / ".var" / "app" / "com.lbk.launcher" / "config" / "lbk-launcher" / "lbk.db"
    _create_mock_lbk_db(db_path)

    cache_dir = db_path.parent / "installation-cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    # Installed older version 1.4 while DB has 1.5 -> has_update=True
    (cache_dir / "g1.json").write_text(json.dumps({"gameId": "g1", "version": "1.4"}), encoding="utf-8")

    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(fake_home))

    plugin = main.Plugin()
    catalog = await plugin.get_lbk_catalog_map()
    assert catalog["available"] is True
    assert "367520" in catalog["games"]
    assert catalog["games"]["367520"]["installed"] is True
    assert catalog["games"]["367520"]["has_update"] is True
    assert catalog["games"]["367520"]["count"] == 2


@pytest.mark.asyncio
async def test_install_lbk_launcher_installs_appimage_even_when_flatpak_available(tmp_path, monkeypatch):
    class FakeStream:
        def __init__(self, payload: bytes):
            self._chunks = [payload, b""]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self, _size=-1):
            return self._chunks.pop(0)

    requested_urls = []

    def fake_urlopen(req, timeout=None, context=None):
        requested_urls.append(req.full_url)
        return FakeStream(b"#!/bin/sh\necho lbk\n")

    monkeypatch.setattr(main.shutil, "which", lambda name: "/usr/bin/flatpak" if name == "flatpak" else None)
    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(tmp_path))
    monkeypatch.setattr(main, "_get_decky_user", lambda: "deck")
    monkeypatch.setattr(main.subprocess, "run", lambda *a, **kw: pytest.fail("flatpak should not run during AppImage install"))
    monkeypatch.setattr(
        main,
        "_sync_http_get",
        lambda _url: json.dumps({
            "assets": [
                {
                    "name": "LBK-Launcher-linux.AppImage",
                    "browser_download_url": "https://github.com/Vadko/lbk-launcher/releases/download/v2.25.2/LBK-Launcher-linux.AppImage",
                }
            ]
        }),
    )
    monkeypatch.setattr(main.urllib.request, "urlopen", fake_urlopen)

    plugin = main.Plugin()
    res = await plugin.install_lbk_launcher()
    assert res["success"] is True
    assert res["method"] == "appimage"
    installed_path = tmp_path / "Applications" / "LBK-Launcher-linux.AppImage"
    assert installed_path.is_file()
    assert os.access(installed_path, os.X_OK)
    assert res["status"]["launch_method"] == "appimage"
    assert res["status"]["launcher_path"] == str(installed_path)
    assert requested_urls == [
        "https://github.com/Vadko/lbk-launcher/releases/download/v2.25.2/LBK-Launcher-linux.AppImage"
    ]


@pytest.mark.asyncio
async def test_reinstall_lbk_launcher_overwrites_existing_appimage(tmp_path, monkeypatch):
    apps_dir = tmp_path / "Applications"
    apps_dir.mkdir()
    existing = apps_dir / "LBK-Launcher-linux.AppImage"
    existing.write_bytes(b"old")
    existing.chmod(0o755)

    class FakeStream:
        def __init__(self, payload: bytes):
            self._chunks = [payload, b""]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self, _size=-1):
            return self._chunks.pop(0)

    monkeypatch.setattr(main.shutil, "which", lambda _name: None)
    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(tmp_path))
    monkeypatch.setattr(main, "_get_decky_user", lambda: "deck")
    monkeypatch.setattr(
        main,
        "_sync_http_get",
        lambda _url: json.dumps({
            "assets": [
                {
                    "name": "LBK-Launcher-linux.AppImage",
                    "browser_download_url": "https://github.com/Vadko/lbk-launcher/releases/download/v2.25.2/LBK-Launcher-linux.AppImage",
                }
            ]
        }),
    )
    monkeypatch.setattr(main.urllib.request, "urlopen", lambda *a, **kw: FakeStream(b"new-appimage"))

    res = await main.Plugin().reinstall_lbk_launcher()
    assert res["success"] is True
    assert existing.read_bytes() == b"new-appimage"


def test_droiddeck_reinstall_preserves_existing_appimage_for_unverified_download(tmp_path, monkeypatch):
    apps = tmp_path / "Applications"
    apps.mkdir()
    existing = apps / "LBK-Launcher-linux.AppImage"
    existing.write_bytes(b"working-installation")
    monkeypatch.setattr(main, "_is_droiddeck", lambda: True)
    monkeypatch.setattr(main, "_resolve_lbk_appimage_url", lambda: ("https://example.com/lbk.AppImage", existing.name))
    monkeypatch.setattr(main.urllib.request, "urlopen", lambda *a, **kw: io.BytesIO(b"unverified-update"))
    result = main._install_lbk_appimage_sync(str(tmp_path), None, None, overwrite=True)
    assert result["success"] is False
    assert "existing installation was preserved" in result["error"]
    assert existing.read_bytes() == b"working-installation"
    assert not (apps / f".{existing.name}.tmp").exists()
    monkeypatch.setattr(main, "_ensure_droiddeck_extracted_lbk", lambda *_: pytest.fail("unverified image must not be extracted"))
    result = main._install_lbk_appimage_sync(str(tmp_path), None, None)
    assert result["success"] is False
    assert existing.read_bytes() == b"working-installation"


def test_droiddeck_uses_verified_appimage_release(monkeypatch):
    monkeypatch.setattr(main, "_is_droiddeck", lambda: True)
    monkeypatch.setattr(main, "_sync_http_get", lambda *_: pytest.fail("DroidDeck should not select an unverified latest release"))
    url, filename = main._resolve_lbk_appimage_url()
    assert url == main.DROIDDECK_LBK_APPIMAGE_URL
    assert filename == "LBK-Launcher-linux.AppImage"


@pytest.mark.asyncio
async def test_uninstall_lbk_flatpak_removes_user_flatpak_and_preserves_data(tmp_path, monkeypatch):
    fp_active = tmp_path / ".local/share/flatpak/app/com.lbk.launcher/x86_64/stable/active/files"
    fp_active.mkdir(parents=True)
    db_path = tmp_path / ".var/app/com.lbk.launcher/config/lbk-launcher/lbk.db"
    db_path.parent.mkdir(parents=True)
    db_path.touch()

    commands = []

    def fake_run(cmd, **kwargs):
        commands.append(cmd)
        if len(cmd) >= 2 and cmd[1] == "uninstall":
            shutil_rmtree_target = fp_active.parent.parent
            import shutil
            shutil.rmtree(shutil_rmtree_target)
        return types.SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(main.shutil, "which", lambda name: "/usr/bin/flatpak" if name == "flatpak" else None)
    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(tmp_path))
    monkeypatch.setattr(main, "_get_decky_user", lambda: "deck")
    monkeypatch.setattr(main.subprocess, "run", fake_run)

    res = await main.Plugin().uninstall_lbk_flatpak()
    assert res["success"] is True
    assert res["status"]["flatpak_installed"] is False
    assert db_path.is_file()
    assert ["/usr/bin/flatpak", "uninstall", "--user", "--noninteractive", "-y", "com.lbk.launcher"] in commands


def test_appimage_takes_priority_over_flatpak_and_prefers_native_db(tmp_path, monkeypatch):
    fp_active = tmp_path / ".local/share/flatpak/app/com.lbk.launcher/x86_64/stable/active/files"
    fp_active.mkdir(parents=True)
    fp_db = tmp_path / ".var/app/com.lbk.launcher/config/lbk-launcher/lbk.db"
    fp_db.parent.mkdir(parents=True)
    fp_db.touch()

    appimage = tmp_path / "Applications/LBK-Launcher-linux.AppImage"
    appimage.parent.mkdir(parents=True)
    appimage.write_bytes(b"#!/bin/sh\n")
    appimage.chmod(0o755)

    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(tmp_path))
    monkeypatch.setattr(main.shutil, "which", lambda name: "/usr/bin/flatpak" if name == "flatpak" else None)

    # DB priority when migration is disabled / already finished without copying lbk.db
    with monkeypatch.context() as mp:
        mp.setattr(main, "_sync_flatpak_data_to_native", lambda _h: 0)
        status = main._get_lbk_status_sync()
        assert status["launch_method"] == "appimage"
        assert status["launcher_path"] == str(appimage)
        assert status["flatpak_installed"] is True
        assert status["db_path"] == str(fp_db)

        native_db = tmp_path / ".config/lbk-launcher/lbk.db"
        native_db.parent.mkdir(parents=True)
        native_db.touch()
        status = main._get_lbk_status_sync()
        assert status["db_path"] == str(native_db)


def test_lbk_status_distinguishes_saved_data_from_installed_flatpak(tmp_path, monkeypatch):
    db_path = tmp_path / ".var/app/com.lbk.launcher/config/lbk-launcher/lbk.db"
    db_path.parent.mkdir(parents=True)
    db_path.touch()
    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(tmp_path))
    monkeypatch.setattr(main.shutil, "which", lambda name: "/usr/bin/flatpak" if name == "flatpak" else "/usr/bin/xdg-open" if name == "xdg-open" else None)
    root = tmp_path / ".local/share/flatpak/app/com.lbk.launcher/x86_64/stable"
    root.mkdir(parents=True)
    status = main._get_lbk_status_sync()
    assert status["db_found"] is True
    assert status["installed"] is False
    assert status["flatpak_installed"] is False
    assert status["launch_method"] is None
    (root / "active/files").mkdir(parents=True)
    status = main._get_lbk_status_sync()
    assert status["installed"] is True
    assert status["flatpak_installed"] is True
    assert status["launch_method"] == "flatpak"


def test_http_helpers_pass_explicit_ssl_context(monkeypatch):
    sentinel_ctx = object()
    captured_contexts = []

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self):
            return b'{"ok": true}'

    def fake_urlopen(req, timeout=None, context=None):
        captured_contexts.append(context)
        return FakeResponse()

    monkeypatch.setattr(main, "_get_ssl_context", lambda: sentinel_ctx)
    monkeypatch.setattr(main.urllib.request, "urlopen", fake_urlopen)

    assert main._sync_http_get("https://api.github.com/test") == '{"ok": true}'
    assert main._sync_http_get_binary("https://github.com/test.zip") == b'{"ok": true}'
    assert captured_contexts == [sentinel_ctx, sentinel_ctx]


def test_get_ssl_context_prefers_system_ca_bundle(tmp_path, monkeypatch):
    fake_ca = tmp_path / "ca.pem"
    fake_ca.write_text("dummy", encoding="utf-8")
    seen_cafile = {}

    def fake_create_default_context(cafile=None):
        seen_cafile["cafile"] = cafile
        return "ctx"

    monkeypatch.delenv("SSL_CERT_FILE", raising=False)
    monkeypatch.setitem(sys.modules, "certifi", None)
    monkeypatch.setattr(main, "SYSTEM_CA_BUNDLE_CANDIDATES", (str(fake_ca),))
    monkeypatch.setattr(main.ssl, "create_default_context", fake_create_default_context)

    assert main._get_ssl_context() == "ctx"
    assert seen_cafile["cafile"] == str(fake_ca)


def test_lbk_achievement_strings_read_only_and_validate_files(tmp_path, monkeypatch):
    db = tmp_path / 'lbk.db'
    db.touch()
    directory = tmp_path / 'achievement-strings'
    directory.mkdir()
    (directory / '367520.json').write_text(json.dumps({'format': 1, 'appid': 367520, 'strings': {'TEST': {'name': 'Назва'}}}), encoding='utf-8')
    (directory / '42.json').write_text(json.dumps({'format': 1, 'appid': 43, 'strings': {'TEST': {'name': 'wrong'}}}), encoding='utf-8')
    (directory / '44.json').write_text('invalid', encoding='utf-8')
    monkeypatch.setattr(main, '_find_lbk_db', lambda _home: str(db))
    result = main._get_lbk_achievement_strings_sync()
    assert result == {'v': 1, 'apps': {'367520': {'TEST': {'name': 'Назва'}}}}
    assert (directory / '42.json').exists()


def test_lbk_workshop_acf_detection_marks_translations_and_catalog_installed(tmp_path, monkeypatch):
    lbk_dir = tmp_path / ".config/lbk-launcher"
    lbk_dir.mkdir(parents=True)
    db_path = lbk_dir / "lbk.db"
    import sqlite3
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "CREATE TABLE games (id TEXT, steam_app_id INTEGER, slug TEXT, name TEXT, team TEXT, approved INTEGER, hide INTEGER, workshop_id TEXT)"
        )
        conn.execute(
            "INSERT INTO games VALUES (?, ?, ?, ?, ?, 1, 0, ?)",
            ("ws-1", 588650, "dead_cells", "Dead Cells", "Translator", "2948633576"),
        )
        conn.execute(
            "INSERT INTO games VALUES (?, ?, ?, ?, ?, 1, 0, ?)",
            ("ws-2", 999999, "other_game", "Other Game", "Translator", "111222333"),
        )

    steam_lib = tmp_path / ".local/share/Steam/steamapps"
    ws_dir = steam_lib / "workshop"
    ws_dir.mkdir(parents=True)
    (steam_lib / "libraryfolders.vdf").write_text(f'"libraryfolders"\n{{\n  "0"\n  {{\n    "path"\t"{tmp_path / ".local/share/Steam"}"\n  }}\n}}\n', encoding="utf-8")
    (ws_dir / "appworkshop_588650.acf").write_text(
        '"AppWorkshop"\n{\n  "appid" "588650"\n  "WorkshopItemsInstalled"\n  {\n    "2948633576"\n    {\n      "size" "1234"\n    }\n  }\n}\n',
        encoding="utf-8",
    )

    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(tmp_path))

    details = main._get_lbk_translations_sync("588650")
    assert details["available"] is True
    assert details["installed_any"] is True
    assert details["translations"][0]["installed"] is True
    assert details["translations"][0]["workshop_id"] == "2948633576"

    catalog = main._get_lbk_catalog_map_sync()
    assert catalog["games"]["588650"]["installed"] is True
    assert catalog["games"]["999999"]["installed"] is False


def test_droiddeck_native_runtime_requires_matching_appimage(tmp_path, monkeypatch):
    home = tmp_path / "home"
    extracted = home / ".cache" / "decky-lbk-appimage"
    resources = extracted / "app" / "resources"
    resources.mkdir(parents=True)
    (resources / "app.asar").write_text("app")
    (extracted / ".source").write_text("version 1")
    native = home / ".local" / "share" / "decky-lbk-arm64"
    (native / "resources").mkdir(parents=True)
    (native / "resources" / "app.asar").symlink_to(resources / "app.asar")
    (native / ".source").write_text("version 1")
    binary = native / "lbk-launcher"
    binary.write_text("binary")
    binary.chmod(0o755)
    gpu = tmp_path / "droiddeck-game-gpu"
    gpu.write_text("gpu")
    monkeypatch.setattr(main, "DROIDDECK_GAME_GPU", str(gpu))

    spec = main._build_droiddeck_launch("droiddeck-dir", str(extracted), str(home))
    assert str(binary) in spec[1]
    assert "--disable-gpu " in spec[1]
    templates = home / ".local/share/Steam/controller_base/templates"
    templates.mkdir(parents=True)
    (templates / main.DROIDDECK_CONTROLLER_TEMPLATE).write_text("template")
    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(home))
    monkeypatch.setattr(main, "_find_lbk_launcher", lambda _: ("droiddeck-dir", str(extracted)))
    launch_spec = main._get_lbk_launch_spec_sync()
    assert launch_spec["controller_layout"] == f"template://{main.DROIDDECK_CONTROLLER_TEMPLATE}"
    (native / ".source").write_text("old version")
    fallback = main._build_droiddeck_launch("droiddeck-dir", str(extracted), str(home))
    assert str(binary) not in fallback[1]
    assert "--disable-gpu " not in fallback[1]
    assert main._get_lbk_launch_spec_sync()["controller_layout"] == ""


def test_droiddeck_native_install_failure_is_reported(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(tmp_path))
    monkeypatch.setattr(main, "_get_decky_user", lambda: "root")
    monkeypatch.setattr(main, "_build_user_session_env", lambda *_: ({}, None, None))
    monkeypatch.setattr(main, "_is_droiddeck", lambda: True)
    monkeypatch.setattr(main, "_install_lbk_appimage_sync", lambda *_args, **_kw: {"success": True, "path": "image"})
    monkeypatch.setattr(main, "_ensure_droiddeck_extracted_lbk", lambda *_: "cache")
    monkeypatch.setattr(main, "_prepare_droiddeck_native", lambda *_: "checksum mismatch")
    result = main._install_lbk_launcher_sync()
    assert result["success"] is False
    assert "AppImage installed" in result["error"]
    assert "checksum mismatch" in result["error"]


def test_droiddeck_install_creates_desktop_and_menu_shortcuts(monkeypatch, tmp_path):
    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(tmp_path))
    monkeypatch.setattr(main, "_get_decky_user", lambda: "root")
    monkeypatch.setattr(main, "_build_user_session_env", lambda *_: ({}, 0, 0))
    monkeypatch.setattr(main, "_is_droiddeck", lambda: True)
    monkeypatch.setattr(main, "_install_lbk_appimage_sync", lambda *_args, **_kw: {"success": True, "path": "image"})
    monkeypatch.setattr(main, "_ensure_droiddeck_extracted_lbk", lambda *_: "cache")
    monkeypatch.setattr(main, "_prepare_droiddeck_native", lambda *_: None)
    created = []
    monkeypatch.setattr(main, "_install_droiddeck_desktop_shortcuts", lambda *args: created.append(args))
    monkeypatch.setattr(main, "_install_droiddeck_imported_launcher", lambda *args: None)
    monkeypatch.setattr(main, "_install_droiddeck_controller_template", lambda *args: None)
    assert main._install_lbk_launcher_sync()["success"] is True
    assert created == [("cache", str(tmp_path), 0, 0)]


def test_droiddeck_desktop_shortcuts_use_native_runtime_and_preserve_existing(tmp_path, monkeypatch):
    home = tmp_path / "home with spaces"
    cache = home / "cache"
    native = home / ".local/share/decky-lbk-arm64/lbk-launcher"
    monkeypatch.setattr(main, "_find_droiddeck_lbk_dir", lambda: None)
    monkeypatch.setattr(main, "_build_droiddeck_launch", lambda *_: (
        "/usr/bin/env", f"-u GAMESCOPE_WAYLAND_DISPLAY '/usr/local/bin/droiddeck-game-gpu' -- '{native}' --disable-gpu", str(home)))
    main._install_droiddeck_desktop_shortcuts(str(cache), str(home), None, None)
    desktop = home / "Desktop/LBK-Launcher-DroidDeck.desktop"
    menu = home / ".local/share/applications/lbk-launcher-droiddeck.desktop"
    assert desktop.read_text() == menu.read_text()
    assert f'"{native}"' in desktop.read_text()
    assert '"--disable-gpu"' in desktop.read_text()
    assert desktop.stat().st_mode & 0o111
    menu.write_text("user-owned shortcut")
    main._install_droiddeck_desktop_shortcuts(str(cache), str(home), None, None)
    assert menu.with_name(menu.name + ".decky-backup").read_text() == "user-owned shortcut"
    assert menu.read_text() == desktop.read_text()
    monkeypatch.setattr(main, "_find_droiddeck_lbk_dir", lambda: "/opt/appimages/user/lbk-launcher-linux-2")
    main._install_droiddeck_desktop_shortcuts(str(cache), str(home), None, None)
    replacement = menu.with_name("droiddeck-appimage-lbk-launcher-linux-2.desktop")
    assert replacement.read_text() == desktop.read_text()
    assert not menu.exists()


def test_droiddeck_imported_launcher_preserves_original_and_updates_idempotently(tmp_path, monkeypatch):
    imported = tmp_path / "lbk-launcher"
    (imported / "app").mkdir(parents=True)
    app_run = imported / "app" / "AppRun"
    app_run.write_text("#!/bin/sh\necho original\n")
    (imported / "fex").write_text("auto\n")
    monkeypatch.setattr(main, "_find_droiddeck_lbk_dir", lambda: str(imported))
    main._install_droiddeck_imported_launcher(str(tmp_path), None, None)
    assert (imported / "AppRun.decky-backup").read_text() == "#!/bin/sh\necho original\n"
    assert (imported / "fex.decky-backup").read_text() == "auto\n"
    assert (imported / "fex").read_text() == "off\n"
    assert '--disable-gpu --ozone-platform=x11 "$@"' in app_run.read_text()
    assert 'unset GAMESCOPE_WAYLAND_DISPLAY' in app_run.read_text()
    main._install_droiddeck_imported_launcher(str(tmp_path), None, None)
    assert not (imported / "AppRun.decky-backup.1").exists()


def test_droiddeck_controller_template_preserves_existing(tmp_path):
    directory = tmp_path / ".local/share/Steam/controller_base/templates"
    directory.mkdir(parents=True)
    main._install_droiddeck_controller_template(str(tmp_path), None, None)
    target = directory / main.DROIDDECK_CONTROLLER_TEMPLATE
    assert "LBK Launcher - Controller" in target.read_text()
    main._install_droiddeck_controller_template(str(tmp_path), None, None)
    target.write_text("user template")
    with pytest.raises(RuntimeError, match="different content"):
        main._install_droiddeck_controller_template(str(tmp_path), None, None)
    assert target.read_text() == "user template"


@pytest.mark.asyncio
async def test_droiddeck_imported_dir_and_unexecutable_appimage_launch(tmp_path, monkeypatch):
    dd_bin = tmp_path / "dd_bin"
    dd_bin.mkdir()
    dd_run = dd_bin / "droiddeck-appimage-run"
    dd_exec = dd_bin / "droiddeck-appimage-exec"
    dd_gpu = dd_bin / "droiddeck-game-gpu"
    dd_fex = dd_bin / "droiddeck-fex"
    for p in (dd_run, dd_exec, dd_gpu, dd_fex):
        p.write_text("#!/bin/sh\n", encoding="utf-8")
        p.chmod(0o755)

    dd_apps = tmp_path / "opt_appimages"
    lbk_dir = dd_apps / "lbk-launcher-linux-2"
    (lbk_dir / "app").mkdir(parents=True)
    app_run = lbk_dir / "app" / "AppRun"
    app_run.write_text("#!/bin/sh\n", encoding="utf-8")
    app_run.chmod(0o755)
    (lbk_dir / "arch").write_text("x86_64\n", encoding="utf-8")
    (lbk_dir / "fex").write_text("auto\n", encoding="utf-8")

    fake_home = tmp_path / "root"
    dl_dir = fake_home / "Downloads"
    dl_dir.mkdir(parents=True)
    dl_appimage = dl_dir / "LBK-Launcher-linux.AppImage"
    dl_appimage.write_text("appimage", encoding="utf-8")
    dl_appimage.chmod(0o644)

    monkeypatch.setattr(main, "DROIDDECK_APPIMAGE_DIR", str(dd_apps))
    monkeypatch.setattr(main, "DROIDDECK_APPIMAGE_RUN", str(dd_run))
    monkeypatch.setattr(main, "DROIDDECK_APPIMAGE_EXEC", str(dd_exec))
    monkeypatch.setattr(main, "DROIDDECK_GAME_GPU", str(dd_gpu))
    monkeypatch.setattr(main, "DROIDDECK_FEX", str(dd_fex))
    monkeypatch.setattr(main, "_get_decky_user_home", lambda: str(fake_home))
    monkeypatch.setattr(main, "_get_decky_user", lambda: "root")
    monkeypatch.setattr(main.sys, "platform", "linux")

    launched = []
    real_popen = main.subprocess.Popen
    monkeypatch.setattr(main.subprocess, "Popen", lambda cmd, **kwargs: launched.append(cmd))

    plugin = main.Plugin()
    status = await plugin.get_lbk_status()
    assert status["installed"] is True
    assert status["launch_method"] == "droiddeck-dir"
    assert status["launcher_path"] == str(lbk_dir)

    spec = await plugin.get_lbk_launch_spec("hollow-knight", "team")
    assert spec["success"] is True
    assert spec["method"] == "droiddeck-dir"
    assert spec["bin"] == "/usr/bin/env"
    assert "-u GAMESCOPE_WAYLAND_DISPLAY" in spec["base_args"]
    assert str(dd_run) in spec["base_args"]
    assert str(lbk_dir) in spec["base_args"]
    assert "lbk://games/hollow-knight/team" in spec["args"]

    res = await plugin.open_in_lbk("hollow-knight", "team", "/usr/bin/env")
    assert res["success"] is True
    assert launched[-1][:4] == ["/usr/bin/env", "-u", "GAMESCOPE_WAYLAND_DISPLAY", str(dd_run)]
    assert str(lbk_dir) in launched[-1]

    # Restore real Popen so subprocess.run can execute the fake droiddeck-fex extractor below.
    monkeypatch.setattr(main.subprocess, "Popen", real_popen)

    # If DroidDeck imported dir had fex=off on x86_64, fall back to game-gpu + fex on
    (lbk_dir / "fex").write_text("off\n", encoding="utf-8")
    spec_off = await plugin.get_lbk_launch_spec("hollow-knight", "team")
    assert spec_off["bin"] == "/usr/bin/env"
    assert str(dd_gpu) in spec_off["base_args"]
    assert str(dd_fex) in spec_off["base_args"]
    assert "--mode on" in spec_off["base_args"]

    # If imported dir does not exist, extract AppImage via droiddeck-fex and launch via droiddeck-appimage-run
    (lbk_dir / "app" / "AppRun").unlink()
    dd_fex.write_text(
        "#!/bin/sh\n"
        "mkdir -p AppDir\n"
        "printf '#!/bin/sh\\n' > AppDir/AppRun\n"
        "chmod +x AppDir/AppRun\n"
        "ln -sfn ./AppDir squashfs-root\n",
        encoding="utf-8",
    )
    spec_dl = await plugin.get_lbk_launch_spec("hollow-knight", "team")
    assert spec_dl["method"] == "droiddeck-appimage"
    assert spec_dl["bin"] == "/usr/bin/env"
    assert str(dd_run) in spec_dl["base_args"]
    assert "decky-lbk-appimage" in spec_dl["base_args"]
