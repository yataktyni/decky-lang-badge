import json
import os
import stat
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INSTALL_SH = ROOT / "install.sh"


def _write_fake_release_zip(path: Path, *, valid: bool = True) -> None:
    with zipfile.ZipFile(path, "w") as archive:
        if valid:
            archive.writestr("decky-lang-badge/plugin.json", json.dumps({"name": "Decky Localization Badge"}))
            archive.writestr("decky-lang-badge/dist/index.js", "console.log('ok');")
            archive.writestr("decky-lang-badge/main.py", "print('ok')")
        else:
            archive.writestr("broken/README.txt", "missing plugin files")


def _make_fake_bin(bin_dir: Path, source_zip: Path, systemctl_log: Path) -> None:
    curl_script = bin_dir / "curl"
    curl_script.write_text(
        "#!/bin/sh\n"
        "set -eu\n"
        "out=''\n"
        "while [ $# -gt 0 ]; do\n"
        "  if [ \"$1\" = '-o' ]; then out=$2; shift 2; continue; fi\n"
        "  shift\n"
        "done\n"
        f"cp '{source_zip}' \"$out\"\n",
        encoding="utf-8",
    )
    curl_script.chmod(curl_script.stat().st_mode | stat.S_IXUSR)

    systemctl_script = bin_dir / "systemctl"
    systemctl_script.write_text(
        f"#!/bin/sh\necho \"$*\" >> '{systemctl_log}'\n",
        encoding="utf-8",
    )
    systemctl_script.chmod(systemctl_script.stat().st_mode | stat.S_IXUSR)


def test_install_sh_syntax_and_no_api_or_default_restart():
    subprocess.run(["sh", "-n", str(INSTALL_SH)], check=True)
    text = INSTALL_SH.read_text(encoding="utf-8")
    assert "api.github.com" not in text
    assert "releases/latest/download/release.zip" in text


def test_install_sh_installs_safely_without_restarting_plugin_loader():
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        plugin_dir = tmp_path / "homebrew" / "plugins"
        plugin_dir.mkdir(parents=True)
        existing = plugin_dir / "decky-lang-badge"
        existing.mkdir()
        (existing / "stale.txt").write_text("old", encoding="utf-8")

        fake_zip = tmp_path / "fake-release.zip"
        _write_fake_release_zip(fake_zip, valid=True)
        bin_dir = tmp_path / "bin"
        bin_dir.mkdir()
        systemctl_log = tmp_path / "systemctl.log"
        _make_fake_bin(bin_dir, fake_zip, systemctl_log)

        env = os.environ.copy()
        env["HOME"] = str(tmp_path)
        env["PATH"] = f"{bin_dir}:{env['PATH']}"
        result = subprocess.run(["sh", str(INSTALL_SH)], env=env, capture_output=True, text=True, check=True)

        assert (existing / "plugin.json").is_file()
        assert (existing / "dist" / "index.js").is_file()
        assert not (existing / "stale.txt").exists()
        assert not systemctl_log.exists()
        assert "without restarting plugin_loader" in result.stdout


def test_install_sh_preserves_existing_install_when_archive_invalid():
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        plugin_dir = tmp_path / "homebrew" / "plugins"
        plugin_dir.mkdir(parents=True)
        existing = plugin_dir / "decky-lang-badge"
        existing.mkdir()
        (existing / "plugin.json").write_text("existing", encoding="utf-8")

        fake_zip = tmp_path / "bad-release.zip"
        _write_fake_release_zip(fake_zip, valid=False)
        bin_dir = tmp_path / "bin"
        bin_dir.mkdir()
        systemctl_log = tmp_path / "systemctl.log"
        _make_fake_bin(bin_dir, fake_zip, systemctl_log)

        env = os.environ.copy()
        env["HOME"] = str(tmp_path)
        env["PATH"] = f"{bin_dir}:{env['PATH']}"
        result = subprocess.run(["sh", str(INSTALL_SH)], env=env, capture_output=True, text=True)

        assert result.returncode != 0
        assert (existing / "plugin.json").read_text(encoding="utf-8") == "existing"
