# decky-lang-badge/main.py

import asyncio
import glob
import hashlib
import importlib.util
import json
import os
import pwd
import shlex
import shutil
import sqlite3
import ssl
import subprocess
import sys
import urllib.parse
import urllib.request
import urllib.error
import re
import time
from typing import Dict, Any, List, Optional, Tuple, TypedDict

import decky


# ============================================
# Types & Constants
# ============================================

class Settings(TypedDict):
    targetLanguage: str
    badgeType: str
    badgePosition: str
    offsetX: int
    offsetY: int
    showOnStore: bool
    storeOffsetX: int
    storeOffsetY: int
    enableLbkIntegration: bool
    showOnThumbnails: bool
    thumbnailPosition: str


DEFAULT_SETTINGS: Settings = {
    "targetLanguage": "auto",
    "badgeType": "full",
    "badgePosition": "top-left",
    "offsetX": 20,
    "offsetY": 90,
    "showOnStore": True,
    "storeOffsetX": 0,
    "storeOffsetY": 20,
    "enableLbkIntegration": True,
    "showOnThumbnails": True,
    "thumbnailPosition": "top-right",
}

LBK_FLATPAK_ID = "com.lbk.launcher"
LBK_FLATPAKREF_URL = "https://flatpak.lbklauncher.com/com.lbk.launcher.flatpakref"
LBK_APPIMAGE_RELEASES_API = "https://api.github.com/repos/Vadko/lbk-launcher/releases/latest"
LBK_APPIMAGE_FALLBACK_URL = "https://github.com/Vadko/lbk-launcher/releases/latest/download/LBK-Launcher-linux.AppImage"
DROIDDECK_APPIMAGE_DIR = "/opt/appimages/user"
DROIDDECK_APPIMAGE_RUN = "/usr/local/bin/droiddeck-appimage-run"
DROIDDECK_APPIMAGE_EXEC = "/usr/local/bin/droiddeck-appimage-exec"
DROIDDECK_GAME_GPU = "/usr/local/bin/droiddeck-game-gpu"
DROIDDECK_FEX = "/usr/local/bin/droiddeck-fex"
DROIDDECK_CONTROLLER_TEMPLATE = "controller_xbox360_decky_lbk.vdf"
DROIDDECK_LBK_APPIMAGE_SHA256 = "e4169c03cb05792a7d3dfa128c2486a0b4192c50365a167bd557daa3838ec7d8"
DROIDDECK_LBK_APPIMAGE_URL = "https://github.com/Vadko/lbk-launcher/releases/download/v2.25.2/LBK-Launcher-linux.AppImage"

HTTP_TIMEOUT = 10
HTTP_USER_AGENT = "decky-lang-badge/2.1"


# ============================================
# HTTP Helpers
# ============================================

SYSTEM_CA_BUNDLE_CANDIDATES = (
    "/etc/ssl/certs/ca-certificates.crt",
    "/etc/ssl/cert.pem",
    "/etc/pki/tls/certs/ca-bundle.crt",
    "/etc/ca-certificates/extracted/tls-ca-bundle.pem",
)


def _get_ssl_context() -> ssl.SSLContext:
    """Build an SSLContext that locates CA certificates even inside Decky's PyInstaller runtime."""
    env_ca = os.environ.get("SSL_CERT_FILE", "").strip()
    if env_ca and os.path.isfile(env_ca):
        return ssl.create_default_context(cafile=env_ca)

    try:
        import certifi  # type: ignore

        certifi_ca = certifi.where()
        if certifi_ca and os.path.isfile(certifi_ca):
            return ssl.create_default_context(cafile=certifi_ca)
    except Exception:
        pass

    for candidate in SYSTEM_CA_BUNDLE_CANDIDATES:
        if os.path.isfile(candidate):
            return ssl.create_default_context(cafile=candidate)

    return ssl.create_default_context()


def _sync_http_get(url: str, headers: Dict[str, str] | None = None) -> str:
    """Synchronous HTTP GET - to be called via asyncio.to_thread()."""
    headers = headers or {}
    if "User-Agent" not in headers:
        headers["User-Agent"] = HTTP_USER_AGENT
    req = urllib.request.Request(url)
    for key, value in headers.items():
        req.add_header(key, value)

    with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT, context=_get_ssl_context()) as response:
        return response.read().decode("utf-8")


async def http_get(url: str, headers: Dict[str, str] | None = None) -> str | None:
    """Non-blocking HTTP GET using thread pool."""
    try:
        return await asyncio.to_thread(_sync_http_get, url, headers)
    except Exception as e:
        decky.logger.error(f"HTTP error for {url}: {e}")
        return None


def _sync_http_get_binary(url: str, headers: Dict[str, str] | None = None) -> bytes:
    """Synchronous HTTP GET returning raw bytes."""
    headers = headers or {}
    if "User-Agent" not in headers:
        headers["User-Agent"] = HTTP_USER_AGENT
    req = urllib.request.Request(url)
    for key, value in headers.items():
        req.add_header(key, value)

    with urllib.request.urlopen(req, timeout=30, context=_get_ssl_context()) as response:
        return response.read()


async def http_get_binary(url: str, headers: Dict[str, str] | None = None) -> bytes | None:
    """Non-blocking HTTP GET for binary data."""
    try:
        return await asyncio.to_thread(_sync_http_get_binary, url, headers)
    except Exception as e:
        decky.logger.error(f"Binary download error for {url}: {e}")
        return None


def _sync_resolve_latest_release_tag_via_redirect(url: str) -> str | None:
    """Resolve latest stable GitHub release tag via web redirect (not subject to 60/hr API rate limit)."""
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": HTTP_USER_AGENT})
    with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT, context=_get_ssl_context()) as response:
        final_url = response.geturl() or ""
    match = re.search(r"/releases/tag/([^/?#]+)$", final_url)
    if not match:
        return None
    return urllib.parse.unquote(match.group(1)).strip()


async def resolve_latest_release_tag_via_redirect(url: str) -> str | None:
    """Non-blocking redirect check for latest stable GitHub release tag."""
    try:
        return await asyncio.to_thread(_sync_resolve_latest_release_tag_via_redirect, url)
    except Exception as e:
        decky.logger.error(f"Redirect tag lookup error for {url}: {e}")
        return None


# ============================================
# Plugin Class (Required by Decky)
# ============================================

class Plugin:
    settings: Settings = DEFAULT_SETTINGS.copy()
    settings_file: str = ""

    # Lifecycle Methods
    async def _main(self):
        """Called when plugin loads."""
        decky.logger.info("decky-lang-badge: _main called")
        self.settings_file = os.path.join(decky.DECKY_PLUGIN_SETTINGS_DIR, "settings.json")
        self._load_settings()

    async def _unload(self):
        """Called when plugin unloads."""
        decky.logger.info("decky-lang-badge: _unload called")

    # Settings Management
    def _load_settings(self) -> Settings:
        if os.path.exists(self.settings_file):
            try:
                with open(self.settings_file, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    self.settings = {**DEFAULT_SETTINGS, **data}
                    decky.logger.info(f"Settings loaded: {self.settings}")
                    return self.settings
            except Exception as e:
                decky.logger.error(f"Settings load failed: {e}")
        return self.settings

    def _save_settings(self) -> bool:
        try:
            os.makedirs(os.path.dirname(self.settings_file), exist_ok=True)
            with open(self.settings_file, "w", encoding="utf-8") as f:
                json.dump(self.settings, f, indent=2)
            return True
        except Exception as e:
            decky.logger.error(f"Settings save failed: {e}")
            return False

    # Public API Methods (called from frontend)
    async def get_settings(self) -> Settings:
        decky.logger.info("get_settings called")
        return self._load_settings()

    async def set_settings(self, key: str, value: Any) -> bool:
        decky.logger.info(f"set_settings: {key}={value}")
        if key in DEFAULT_SETTINGS:
            self.settings[key] = value  # type: ignore
            return self._save_settings()
        return False

    async def get_current_version(self) -> str:
        """Get current plugin version from plugin.json."""
        try:
            plugin_dir = os.path.dirname(os.path.abspath(__file__))
            plugin_json_path = os.path.join(plugin_dir, "plugin.json")
            decky.logger.info(f"[VERSION] Looking for: {plugin_json_path}")

            if os.path.exists(plugin_json_path):
                with open(plugin_json_path, "r", encoding="utf-8") as f:
                    plugin_data = json.load(f)
                    version = plugin_data.get("version", "0.0.0")
                    decky.logger.info(f"[VERSION] Read: {version}")
                    return version
            else:
                decky.logger.error("[VERSION] plugin.json not found!")
            return "0.0.0"
        except Exception as e:
            decky.logger.error(f"get_current_version failed: {e}")
            return "unknown"

    async def get_latest_version(self) -> Dict[str, Any]:
        """Check GitHub for latest version based on highest valid semver tag in recent releases."""
        return await self._check_latest_version_internal(include_debug=False)

    async def debug_version_check(self) -> Dict[str, Any]:
        """Temporary diagnostics endpoint for Steam Deck runtime troubleshooting."""
        return await self._check_latest_version_internal(include_debug=True)

    async def _check_latest_version_internal(self, include_debug: bool = False) -> Dict[str, Any]:
        def normalize_semver_core(value: str) -> str:
            raw = (value or "").strip().lstrip("v")
            m = re.match(r"^(\d+)\.(\d+)\.(\d+)", raw)
            if not m:
                return "0.0.0"
            return f"{m.group(1)}.{m.group(2)}.{m.group(3)}"

        def parse_version_tuple(value: str) -> tuple[int, int, int]:
            core = normalize_semver_core(value)
            try:
                major, minor, patch = core.split(".")
                return (int(major), int(minor), int(patch))
            except Exception:
                return (0, 0, 0)

        current_version_raw = await self.get_current_version()
        current_version = normalize_semver_core(current_version_raw)
        current_tuple = parse_version_tuple(current_version)
        github_api = "https://api.github.com/repos/yataktyni/decky-lang-badge/releases?per_page=20"

        # Defensive sanitization in case runtime/plugin files accidentally mutate value
        github_api = (github_api or "").strip().split()[0]

        base_result: Dict[str, Any] = {
            "current": current_version_raw,
            "latest": None,
            "latest_tag": None,
            "update_available": False,
            "source_ok": False,
            "error": None,
            "checked_at": int(time.time())
        }

        if include_debug:
            plugin_dir = os.path.dirname(os.path.abspath(__file__))
            base_result["plugin_json_path"] = os.path.join(plugin_dir, "plugin.json")
            base_result["current_raw"] = current_version_raw
            base_result["github_api"] = github_api

        try:
            if not github_api.startswith("https://api.github.com/repos/yataktyni/decky-lang-badge/releases"):
                base_result["error"] = f"Misconfigured GitHub API URL: {github_api}"
                return base_result

            best_tag = ""
            best_version = "0.0.0"
            best_tuple = (0, 0, 0)

            response = await http_get(github_api)
            if response:
                releases = json.loads(response)
                if not isinstance(releases, list):
                    base_result["error"] = "GitHub releases API returned non-list JSON"
                    return base_result

                for release in releases:
                    if not isinstance(release, dict):
                        continue
                    if release.get("draft") is True:
                        continue
                    if release.get("prerelease") is True:
                        continue

                    tag_name = str(release.get("tag_name", "")).strip()
                    version = normalize_semver_core(tag_name)
                    version_tuple = parse_version_tuple(version)
                    if version_tuple > best_tuple:
                        best_tuple = version_tuple
                        best_version = version
                        best_tag = tag_name
            else:
                # Fallback to GitHub web redirect when api.github.com is rate-limited (HTTP 403)
                redirect_tag = await resolve_latest_release_tag_via_redirect(
                    "https://github.com/yataktyni/decky-lang-badge/releases/latest"
                )
                if not redirect_tag:
                    base_result["error"] = "GitHub releases request failed or returned empty response"
                    return base_result
                best_tag = redirect_tag
                best_version = normalize_semver_core(redirect_tag)
                best_tuple = parse_version_tuple(best_version)

            if best_tag == "":
                base_result["source_ok"] = True
                base_result["error"] = "No stable releases found"
                return base_result

            update_available = best_tuple > current_tuple or (best_tuple == current_tuple and "-" in current_version_raw)
            base_result["source_ok"] = True
            base_result["latest"] = best_version
            base_result["latest_tag"] = best_tag
            base_result["update_available"] = update_available

            decky.logger.info(
                f"Version check: current={current_version_raw} ({current_version}), "
                f"selected_tag={best_tag} ({best_version}), update={update_available}"
            )

            if include_debug:
                base_result["selected_tuple"] = list(best_tuple)
                base_result["current_tuple"] = list(current_tuple)

            return base_result

        except Exception as e:
            err = f"Version check failed: {e}"
            decky.logger.error(err)
            base_result["error"] = err
            return base_result

    async def _download_and_extract_latest_release(self) -> Dict[str, Any]:
        """Download and install latest release.zip from GitHub."""
        import zipfile
        import io

        release_url = "https://github.com/yataktyni/decky-lang-badge/releases/latest/download/release.zip"
        plugin_dir = os.path.dirname(os.path.abspath(__file__))

        try:
            decky.logger.info("[UPDATE] Downloading release.zip...")
            zip_data = await http_get_binary(release_url)
            if not zip_data:
                return {"success": False, "error": "Download failed"}

            decky.logger.info(f"[UPDATE] Downloaded {len(zip_data)} bytes")

            def extract_zip(data: bytes, target_dir: str) -> int:
                with zipfile.ZipFile(io.BytesIO(data)) as zf:
                    # check if all files share a common root directory
                    paths = [info.filename for info in zf.infolist() if not info.is_dir()]
                    if not paths:
                        return 0

                    first_parts = [p.split('/')[0] for p in paths if '/' in p]
                    has_root_dir = (
                        len(set(first_parts)) == 1
                        and first_parts[0] not in ("", ".", "..")
                        and all('/' in p for p in paths)
                    )

                    # First pass: validate all entries before writing anything (prevents partial writes)
                    validated_entries: List[Tuple[zipfile.ZipInfo, str]] = []
                    base_norm = os.path.normpath(target_dir)
                    for info in zf.infolist():
                        if info.is_dir():
                            continue

                        raw_norm = os.path.normpath(info.filename.replace("\\", "/"))
                        if (
                            os.path.isabs(raw_norm)
                            or raw_norm == ".."
                            or raw_norm.startswith(".." + os.sep)
                        ):
                            raise ValueError(f"Unsafe zip entry path: {info.filename}")

                        target_name = info.filename
                        if has_root_dir:
                            # Strip the root directory safely
                            parts = target_name.split("/", 1)
                            target_name = parts[1] if len(parts) > 1 else parts[0]

                        if not target_name:
                            continue

                        # Guard against Zip Slip (path traversal outside target_dir)
                        norm_rel = os.path.normpath(target_name.replace("\\", "/"))
                        if (
                            os.path.isabs(norm_rel)
                            or norm_rel == ".."
                            or norm_rel.startswith(".." + os.sep)
                        ):
                            raise ValueError(f"Unsafe zip entry path: {info.filename}")

                        target_path = os.path.normpath(os.path.join(base_norm, norm_rel))
                        if os.path.commonpath([base_norm, target_path]) != base_norm:
                            raise ValueError(f"Unsafe zip entry path: {info.filename}")

                        validated_entries.append((info, target_path))

                    # Second pass: extract validated entries
                    count = 0
                    for info, target_path in validated_entries:
                        os.makedirs(os.path.dirname(target_path), exist_ok=True)
                        with zf.open(info) as src, open(target_path, 'wb') as dst:
                            dst.write(src.read())
                        count += 1
                    return count

            decky.logger.info("[UPDATE] Extracting...")
            file_count = await asyncio.to_thread(extract_zip, zip_data, plugin_dir)
            installed_version = await self.get_current_version()

            decky.logger.info(f"[UPDATE] Complete! Extracted {file_count} files (version={installed_version})")
            return {
                "success": True,
                "message": "Update complete. Restart Decky.",
                "needs_restart": True,
                "version": installed_version,
            }

        except zipfile.BadZipFile:
            return {"success": False, "error": "Invalid zip file"}
        except Exception as e:
            decky.logger.error(f"Update failed: {e}")
            return {"success": False, "error": str(e)}

    async def update_plugin(self) -> Dict[str, Any]:
        """Download and install latest release from GitHub (with version check)."""
        # Check if update is needed
        decky.logger.info("[UPDATE] Checking if update is needed...")
        version_info = await self.get_latest_version()

        if not version_info.get("update_available"):
            decky.logger.info("[UPDATE] Already up to date")
            return {"success": True, "message": "Already up to date", "already_current": True}

        return await self._download_and_extract_latest_release()

    async def force_update_plugin(self) -> Dict[str, Any]:
        """Force update by downloading latest release.zip without version check."""
        decky.logger.info("[FORCE_UPDATE] Starting forced update without version check...")
        return await self._download_and_extract_latest_release()

    # ============================================
    # LBK Launcher Integration
    # ============================================

    async def get_lbk_status(self) -> Dict[str, Any]:
        """Detect LBK Launcher installation and local catalog database."""
        return await asyncio.to_thread(_get_lbk_status_sync)

    async def get_lbk_translations(self, app_id: str) -> Dict[str, Any]:
        """Query local LBK Launcher SQLite DB for translations matching Steam AppID."""
        return await asyncio.to_thread(_get_lbk_translations_sync, str(app_id or "").strip())

    async def get_lbk_catalog_map(self) -> Dict[str, Any]:
        """Return compact map of all Steam AppIDs in local lbk.db for fast library thumbnail badges."""
        return await asyncio.to_thread(_get_lbk_catalog_map_sync)

    async def get_lbk_achievement_strings(self) -> Dict[str, Any]:
        """Read installed LBK achievement strings without modifying launcher data."""
        return await asyncio.to_thread(_get_lbk_achievement_strings_sync)

    async def install_lbk_launcher(self) -> Dict[str, Any]:
        """Install LBK Launcher automatically via official Linux AppImage."""
        return await asyncio.to_thread(_install_lbk_launcher_sync, False)

    async def reinstall_lbk_launcher(self) -> Dict[str, Any]:
        """Reinstall LBK Launcher AppImage in ~/Applications."""
        return await asyncio.to_thread(_install_lbk_launcher_sync, True)

    async def uninstall_lbk_flatpak(self) -> Dict[str, Any]:
        """Uninstall LBK Launcher Flatpak while preserving local catalog data."""
        return await asyncio.to_thread(_uninstall_lbk_flatpak_sync)

    async def get_lbk_launch_spec(self, slug: str = "", team: str = "") -> Dict[str, Any]:
        """Return executable + launch options for starting LBK Launcher via Steam in Gaming Mode."""
        return await asyncio.to_thread(_get_lbk_launch_spec_sync, str(slug or "").strip(), str(team or "").strip())

    async def open_in_lbk(self, slug: str, team: str, shortcut_exe: str = "") -> Dict[str, Any]:
        """Open a specific translation in LBK Launcher via lbk:// deep link."""
        return await asyncio.to_thread(_open_in_lbk_sync, str(slug or "").strip(), str(team or "").strip(), str(shortcut_exe or "").strip())

    async def launch_lbk_launcher(self) -> Dict[str, Any]:
        """Open the detected launcher directly when no usable Steam shortcut exists."""
        return await asyncio.to_thread(_open_in_lbk_sync, "", "", "", True)


# ============================================
# LBK Launcher Helpers
# ============================================

def _get_decky_user_home() -> str:
    home = getattr(decky, "DECKY_USER_HOME", "") or os.environ.get("DECKY_USER_HOME", "")
    if home and os.path.isdir(home):
        return home
    return os.path.expanduser("~")


def _get_decky_user() -> str:
    user = getattr(decky, "DECKY_USER", "") or os.environ.get("DECKY_USER", "")
    if user:
        return user
    return os.environ.get("USER", "deck")


def _has_flatpak_app(user_home: str) -> Tuple[bool, bool]:
    """Return (user_installed, system_installed) for com.lbk.launcher Flatpak."""
    if not shutil.which("flatpak"):
        return (False, False)
    user_dir = os.path.join(user_home, ".local", "share", "flatpak", "app", LBK_FLATPAK_ID)
    system_dir = os.path.join("/var/lib/flatpak/app", LBK_FLATPAK_ID)
    user_installed = any(os.path.isdir(p) for p in glob.glob(os.path.join(user_dir, "*", "*", "active", "files")))
    system_installed = any(os.path.isdir(p) for p in glob.glob(os.path.join(system_dir, "*", "*", "active", "files")))
    return (user_installed, system_installed)


def _chown_if_root(path: str, uid: Optional[int], gid: Optional[int]) -> None:
    if hasattr(os, "geteuid") and os.geteuid() == 0 and uid is not None and gid is not None:
        try:
            os.chown(path, uid, gid)
        except OSError:
            pass


def _sync_flatpak_data_to_native(
    user_home: str,
    uid: Optional[int] = None,
    gid: Optional[int] = None,
    force: bool = False,
) -> int:
    """One-time non-destructive migration of Flatpak LBK cache/history into ~/.config/lbk-launcher."""
    native_dir = os.path.join(user_home, ".config", "lbk-launcher")
    marker = os.path.join(native_dir, ".decky-flatpak-synced")
    if not force and os.path.exists(marker):
        return 0

    flatpak_dir = next(
        (
            os.path.join(user_home, ".var", "app", LBK_FLATPAK_ID, "config", name)
            for name in ("lbk-launcher", "LBK Launcher")
            if os.path.isdir(os.path.join(user_home, ".var", "app", LBK_FLATPAK_ID, "config", name))
        ),
        None,
    )
    if not flatpak_dir:
        return 0

    if uid is None or gid is None:
        _, uid, gid = _build_user_session_env(_get_decky_user(), user_home)

    os.makedirs(native_dir, exist_ok=True)
    _chown_if_root(native_dir, uid, gid)

    migrated_ids: List[str] = []

    # 1. installation-cache/*.json (only copy missing entries whose gamePath still exists)
    src_cache = os.path.join(flatpak_dir, "installation-cache")
    dst_cache = os.path.join(native_dir, "installation-cache")
    if os.path.isdir(src_cache):
        os.makedirs(dst_cache, exist_ok=True)
        _chown_if_root(dst_cache, uid, gid)
        for entry in os.listdir(src_cache):
            if not entry.endswith(".json"):
                continue
            src_file = os.path.join(src_cache, entry)
            dst_file = os.path.join(dst_cache, entry)
            if not os.path.isfile(src_file) or os.path.exists(dst_file):
                continue
            try:
                with open(src_file, "r", encoding="utf-8") as f:
                    data = json.load(f)
                game_path = data.get("gamePath")
                if isinstance(game_path, str) and game_path.strip() and not os.path.isdir(game_path):
                    continue
                tmp_file = os.path.join(dst_cache, f".{entry}.tmp")
                shutil.copy2(src_file, tmp_file)
                _chown_if_root(tmp_file, uid, gid)
                os.replace(tmp_file, dst_file)
                migrated_ids.append(str(data.get("gameId") or entry[:-5]))
            except Exception:
                continue

    # 2. achievement-strings/*.json (missing only)
    src_ach = os.path.join(flatpak_dir, "achievement-strings")
    dst_ach = os.path.join(native_dir, "achievement-strings")
    if os.path.isdir(src_ach):
        os.makedirs(dst_ach, exist_ok=True)
        _chown_if_root(dst_ach, uid, gid)
        for entry in os.listdir(src_ach):
            if not entry.endswith(".json"):
                continue
            src_file = os.path.join(src_ach, entry)
            dst_file = os.path.join(dst_ach, entry)
            if not os.path.isfile(src_file) or os.path.exists(dst_file):
                continue
            try:
                tmp_file = os.path.join(dst_ach, f".{entry}.tmp")
                shutil.copy2(src_file, tmp_file)
                _chown_if_root(tmp_file, uid, gid)
                os.replace(tmp_file, dst_file)
            except Exception:
                continue

    # 3. lbk.db (only if AppImage hasn't created one yet)
    src_db = os.path.join(flatpak_dir, "lbk.db")
    dst_db = os.path.join(native_dir, "lbk.db")
    if os.path.isfile(src_db) and not os.path.isfile(dst_db):
        try:
            tmp_db = os.path.join(native_dir, ".lbk.db.tmp")
            shutil.copy2(src_db, tmp_db)
            _chown_if_root(tmp_db, uid, gid)
            os.replace(tmp_db, dst_db)
        except Exception:
            pass

    # 4. Merge ever-installed-storage & lbk-settings in lbk-store.json
    src_store = os.path.join(flatpak_dir, "lbk-store.json")
    dst_store = os.path.join(native_dir, "lbk-store.json")
    if os.path.isfile(src_store):
        try:
            with open(src_store, "r", encoding="utf-8") as f:
                src_json = json.load(f)
            if isinstance(src_json, dict):
                dst_json: Dict[str, Any] = {}
                if os.path.isfile(dst_store):
                    with open(dst_store, "r", encoding="utf-8") as f:
                        loaded = json.load(f)
                    if isinstance(loaded, dict):
                        dst_json = loaded

                changed = False
                if "lbk-settings" in src_json and "lbk-settings" not in dst_json:
                    dst_json["lbk-settings"] = src_json["lbk-settings"]
                    changed = True

                src_ever_raw = src_json.get("ever-installed-storage")
                if isinstance(src_ever_raw, str):
                    src_ever = json.loads(src_ever_raw)
                    src_map = src_ever.get("state", {}).get("installedAt", {})
                    if isinstance(src_map, dict):
                        dst_ever_raw = dst_json.get("ever-installed-storage")
                        dst_ever = json.loads(dst_ever_raw) if isinstance(dst_ever_raw, str) else {"state": {"installedAt": {}}, "version": 0}
                        dst_state = dst_ever.setdefault("state", {})
                        dst_map = dst_state.setdefault("installedAt", {})
                        if isinstance(dst_map, dict):
                            allowed = set(migrated_ids)
                            for k, v in src_map.items():
                                if (not allowed or k in allowed) and k not in dst_map:
                                    dst_map[k] = v
                                    changed = True
                            if changed:
                                dst_json["ever-installed-storage"] = json.dumps(dst_ever, ensure_ascii=False)

                if changed or not os.path.isfile(dst_store):
                    for passthrough in ("__migration-v1-done", "has-launched-before"):
                        if passthrough in src_json and passthrough not in dst_json:
                            dst_json[passthrough] = src_json[passthrough]
                    tmp_store = os.path.join(native_dir, ".lbk-store.json.tmp")
                    with open(tmp_store, "w", encoding="utf-8") as f:
                        json.dump(dst_json, f, indent="\t", ensure_ascii=False)
                    _chown_if_root(tmp_store, uid, gid)
                    os.replace(tmp_store, dst_store)
        except Exception as e:
            decky.logger.warn(f"[LBK] Failed to merge lbk-store.json from Flatpak: {e}")

    try:
        with open(marker, "w", encoding="utf-8") as f:
            f.write(f"migrated={len(migrated_ids)}\n")
        _chown_if_root(marker, uid, gid)
    except OSError:
        pass

    if migrated_ids:
        decky.logger.info(f"[LBK] Migrated {len(migrated_ids)} Flatpak installation-cache entries to {native_dir}")
    return len(migrated_ids)


def _find_lbk_db(user_home: str, launch_method: Optional[str] = None) -> Optional[str]:
    if launch_method is None:
        launch_method, _ = _find_lbk_launcher(user_home)

    if launch_method in ("appimage", "binary", "droiddeck-dir", "droiddeck-appimage"):
        _sync_flatpak_data_to_native(user_home)

    flatpak_candidates = [
        os.path.join(user_home, ".var", "app", LBK_FLATPAK_ID, "config", "lbk-launcher", "lbk.db"),
        os.path.join(user_home, ".var", "app", LBK_FLATPAK_ID, "config", "LBK Launcher", "lbk.db"),
    ]
    native_candidates = [
        os.path.join(user_home, ".config", "lbk-launcher", "lbk.db"),
        os.path.join(user_home, ".config", "LBK Launcher", "lbk.db"),
    ]
    candidates = (
        flatpak_candidates + native_candidates
        if launch_method == "flatpak"
        else native_candidates + flatpak_candidates
    )
    for path in candidates:
        if os.path.isfile(path):
            return path
    return None


def _get_lbk_achievement_strings_sync() -> Dict[str, Any]:
    db_path = _find_lbk_db(_get_decky_user_home())
    if not db_path:
        return {"v": 1, "apps": {}}
    directory = os.path.join(os.path.dirname(db_path), "achievement-strings")
    apps: Dict[str, Any] = {}
    try:
        names = os.listdir(directory)
    except FileNotFoundError:
        return {"v": 1, "apps": apps}
    for name in names[:5000]:
        match = re.fullmatch(r"(\d{1,10})\.json", name)
        if not match:
            continue
        try:
            path = os.path.join(directory, name)
            if os.path.getsize(path) > 2_000_000:
                continue
            with open(path, encoding="utf-8") as source:
                entry = json.load(source)
            if entry.get("format") == 1 and str(entry.get("appid")) == match.group(1) and isinstance(entry.get("strings"), dict):
                apps[match.group(1)] = entry["strings"]
        except (OSError, ValueError, AttributeError):
            continue
    return {"v": 1, "apps": apps}


def _is_droiddeck() -> bool:
    return sys.platform.startswith("linux") and (
        os.path.isfile(DROIDDECK_APPIMAGE_RUN) or os.path.isfile(DROIDDECK_APPIMAGE_EXEC)
    )


def _find_droiddeck_lbk_dir() -> Optional[str]:
    if not os.path.isdir(DROIDDECK_APPIMAGE_DIR):
        return None
    for entry in sorted(glob.glob(os.path.join(DROIDDECK_APPIMAGE_DIR, "*")), reverse=True):
        lower_name = os.path.basename(entry).lower()
        if "lbk" not in lower_name or not os.path.isdir(entry):
            continue
        if os.path.isfile(os.path.join(entry, "app", "AppRun")):
            return entry
    return None


def _wrap_droiddeck_env(bin_path: str, base_args: str, workdir: str) -> Tuple[str, str, str]:
    env_bin = shutil.which("env") or "/usr/bin/env"
    if os.path.isfile(env_bin):
        quoted_bin = shlex.quote(bin_path)
        wrapped_args = f"-u GAMESCOPE_WAYLAND_DISPLAY {quoted_bin} {base_args}".strip()
        return (env_bin, wrapped_args, workdir)
    return (bin_path, base_args, workdir)


def _ensure_droiddeck_extracted_lbk(
    appimage_path: str,
    user_home: str,
    uid: Optional[int] = None,
    gid: Optional[int] = None,
) -> Optional[str]:
    """Unpack an x86_64 AppImage once via droiddeck-fex so Gaming Mode never hits FUSE/tmp re-extraction crashes."""
    if not appimage_path or not os.path.isfile(appimage_path) or not os.path.isfile(DROIDDECK_FEX):
        return None
    cache_dir = os.path.join(user_home, ".cache", "decky-lbk-appimage")
    app_dir = os.path.join(cache_dir, "app")
    app_run = os.path.join(app_dir, "AppRun")
    source_file = os.path.join(cache_dir, ".source")
    try:
        st = os.stat(appimage_path)
        stamp = f"{os.path.realpath(appimage_path)}\n{st.st_size}:{getattr(st, 'st_mtime_ns', int(st.st_mtime))}"
    except OSError:
        return None

    if os.path.isfile(app_run) and os.path.isfile(source_file):
        try:
            with open(source_file, "r", encoding="utf-8", errors="ignore") as f:
                if f.read().strip() == stamp.strip():
                    return cache_dir
        except OSError:
            pass

    work_dir = f"{cache_dir}.tmp"
    try:
        shutil.rmtree(work_dir, ignore_errors=True)
        os.makedirs(work_dir, exist_ok=True)
        proc = subprocess.run(
            [DROIDDECK_FEX, "extract", appimage_path],
            cwd=work_dir,
            capture_output=True,
            text=True,
            timeout=120,
        )
        if proc.returncode != 0:
            decky.logger.warn(f"[LBK] droiddeck-fex extract failed ({proc.returncode}): {(proc.stderr or '')[:200]}")
            shutil.rmtree(work_dir, ignore_errors=True)
            return None

        candidate_root = os.path.join(work_dir, "squashfs-root")
        resolved_root = os.path.realpath(candidate_root) if os.path.exists(candidate_root) else ""
        if not resolved_root or not os.path.isdir(resolved_root):
            alt_root = os.path.join(work_dir, "AppDir")
            resolved_root = alt_root if os.path.isdir(alt_root) else ""
        if not resolved_root or not os.path.isfile(os.path.join(resolved_root, "AppRun")):
            shutil.rmtree(work_dir, ignore_errors=True)
            return None

        target_app = os.path.join(work_dir, "app")
        if os.path.realpath(resolved_root) != os.path.realpath(target_app):
            os.replace(resolved_root, target_app)
        if os.path.islink(candidate_root):
            try:
                os.unlink(candidate_root)
            except OSError:
                pass
        os.chmod(os.path.join(target_app, "AppRun"), 0o755)
        for fname, content in (("arch", "x86_64"), ("fex", "auto"), ("name", "LBK Launcher"), (".source", stamp)):
            with open(os.path.join(work_dir, fname), "w", encoding="utf-8") as f:
                f.write(content)

        shutil.rmtree(cache_dir, ignore_errors=True)
        os.makedirs(os.path.dirname(cache_dir), exist_ok=True)
        os.replace(work_dir, cache_dir)
        _chown_if_root(cache_dir, uid, gid)
        return cache_dir
    except Exception as e:
        decky.logger.warn(f"[LBK] Could not extract AppImage for DroidDeck: {e}")
        shutil.rmtree(work_dir, ignore_errors=True)
        return None


def _build_droiddeck_launch(method: str, launcher_path: str, user_home: str) -> Optional[Tuple[str, str, str]]:
    if method == "droiddeck-appimage":
        extracted = _ensure_droiddeck_extracted_lbk(launcher_path, user_home)
        if extracted:
            method, launcher_path = "droiddeck-dir", extracted

    if method == "droiddeck-dir":
        native_dir = os.path.join(user_home, ".local", "share", "decky-lbk-arm64")
        native_bin = os.path.join(native_dir, "lbk-launcher")
        try:
            with open(os.path.join(launcher_path, ".source"), encoding="utf-8") as source:
                source_stamp = source.read()
            with open(os.path.join(native_dir, ".source"), encoding="utf-8") as source:
                native_stamp = source.read()
            if (source_stamp and source_stamp == native_stamp and os.access(native_bin, os.X_OK)
                    and os.path.samefile(os.path.join(native_dir, "resources", "app.asar"),
                                         os.path.join(launcher_path, "app", "resources", "app.asar"))
                    and os.path.isfile(DROIDDECK_GAME_GPU)):
                args = (f"--chromium -- {shlex.quote(native_bin)} "
                        "--no-sandbox --disable-gpu-sandbox --disable-gpu --ozone-platform=x11")
                return _wrap_droiddeck_env(DROIDDECK_GAME_GPU, args, native_dir)
        except OSError:
            pass

        fex_mode = "auto"
        arch = ""
        try:
            fex_file = os.path.join(launcher_path, "fex")
            if os.path.isfile(fex_file):
                with open(fex_file, "r", encoding="utf-8", errors="ignore") as f:
                    fex_mode = f.read().strip().lower() or "auto"
        except OSError:
            pass
        try:
            arch_file = os.path.join(launcher_path, "arch")
            if os.path.isfile(arch_file):
                with open(arch_file, "r", encoding="utf-8", errors="ignore") as f:
                    arch = f.read().strip().lower()
        except OSError:
            pass

        if fex_mode != "off" and os.path.isfile(DROIDDECK_APPIMAGE_RUN):
            base_args = f"{shlex.quote(launcher_path)} --no-sandbox --disable-gpu-sandbox"
            return _wrap_droiddeck_env(DROIDDECK_APPIMAGE_RUN, base_args, launcher_path)

        app_run = os.path.join(launcher_path, "app", "AppRun")
        if arch in ("x86_64", "i386") and os.path.isfile(DROIDDECK_GAME_GPU) and os.path.isfile(DROIDDECK_FEX):
            base_args = (
                f"--chromium -- {shlex.quote(DROIDDECK_FEX)} run --mode on -- "
                f"{shlex.quote(app_run)} --no-sandbox --disable-gpu-sandbox --ozone-platform=x11"
            )
            return _wrap_droiddeck_env(DROIDDECK_GAME_GPU, base_args, os.path.dirname(app_run) or launcher_path)
        if os.path.isfile(DROIDDECK_GAME_GPU):
            base_args = f"--chromium -- {shlex.quote(app_run)} --no-sandbox --disable-gpu-sandbox --ozone-platform=x11"
            return _wrap_droiddeck_env(DROIDDECK_GAME_GPU, base_args, os.path.dirname(app_run) or launcher_path)
        return (app_run, "--no-sandbox --disable-gpu-sandbox --ozone-platform=x11", os.path.dirname(app_run) or launcher_path)

    if method == "droiddeck-appimage":
        if os.path.isfile(DROIDDECK_GAME_GPU) and os.path.isfile(DROIDDECK_APPIMAGE_EXEC):
            base_args = (
                f"--chromium -- {shlex.quote(DROIDDECK_APPIMAGE_EXEC)} {shlex.quote(launcher_path)} "
                "--no-sandbox --disable-gpu-sandbox --ozone-platform=x11"
            )
            return _wrap_droiddeck_env(DROIDDECK_GAME_GPU, base_args, user_home)
        if os.path.isfile(DROIDDECK_APPIMAGE_EXEC):
            base_args = f"{shlex.quote(launcher_path)} --no-sandbox --disable-gpu-sandbox --ozone-platform=x11"
            return _wrap_droiddeck_env(DROIDDECK_APPIMAGE_EXEC, base_args, user_home)
    return None


def _prepare_droiddeck_native(cache_dir: Optional[str], user_home: str) -> Optional[str]:
    if os.uname().machine not in ("aarch64", "arm64"):
        return None
    if not cache_dir:
        return "Could not extract the LBK AppImage for DroidDeck"
    try:
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "droiddeck", "lbk_native.py")
        spec = importlib.util.spec_from_file_location("decky_lbk_native", path)
        if spec is None or spec.loader is None:
            raise RuntimeError("Native runtime setup is missing")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        module.prepare(cache_dir, user_home)
        return None
    except Exception as error:
        decky.logger.warn(f"[LBK] DroidDeck native runtime setup failed: {error}")
        return str(error)


def _install_droiddeck_desktop_shortcuts(cache_dir: str, user_home: str, uid: Optional[int], gid: Optional[int]) -> None:
    spec = _build_droiddeck_launch("droiddeck-dir", cache_dir, user_home)
    native_bin = os.path.join(user_home, ".local", "share", "decky-lbk-arm64", "lbk-launcher")
    if not spec or native_bin not in shlex.split(spec[1]):
        raise RuntimeError("Native LBK runtime is not ready for the desktop shortcut")

    def desktop_arg(value: str) -> str:
        return '"' + value.replace('%', '%%').replace('\\', '\\\\').replace('"', '\\"').replace('`', '\\`').replace('$', '\\$') + '"'

    command = " ".join(desktop_arg(arg) for arg in [spec[0], *shlex.split(spec[1])])
    icon = os.path.join(cache_dir, "app", "resources", "icon-light.png")
    content = ("[Desktop Entry]\nType=Application\nName=LBK Launcher\n"
               f"Exec={command}\nIcon={icon}\nTerminal=false\nCategories=Utility;\n"
               "X-Decky-LBK-Managed=true\n")
    applications = os.path.join(user_home, ".local", "share", "applications")
    imported = _find_droiddeck_lbk_dir()
    menu_name = (f"droiddeck-appimage-{os.path.basename(imported)}.desktop" if imported
                 else "lbk-launcher-droiddeck.desktop")
    paths = [os.path.join(user_home, "Desktop", "LBK-Launcher-DroidDeck.desktop"),
             os.path.join(applications, menu_name)]
    for path in paths:
        if os.path.exists(path):
            with open(path, encoding="utf-8") as existing:
                if "\nX-Decky-LBK-Managed=true\n" not in existing.read():
                    backup = path + ".decky-backup"
                    number = 0
                    while os.path.exists(backup):
                        number += 1
                        backup = path + f".decky-backup.{number}"
                    shutil.copy2(path, backup)
    for path in paths:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        temporary = path + ".tmp"
        with open(temporary, "w", encoding="utf-8") as output:
            output.write(content)
        os.chmod(temporary, 0o755)
        _chown_if_root(temporary, uid, gid)
        os.replace(temporary, path)
    previous = os.path.join(applications, "lbk-launcher-droiddeck.desktop")
    if previous != paths[1] and os.path.isfile(previous):
        with open(previous, encoding="utf-8") as existing:
            if "\nX-Decky-LBK-Managed=true\n" in existing.read():
                os.unlink(previous)


def _install_droiddeck_imported_launcher(user_home: str, uid: Optional[int], gid: Optional[int]) -> None:
    imported = _find_droiddeck_lbk_dir()
    if not imported:
        return
    native = os.path.join(user_home, ".local", "share", "decky-lbk-arm64", "lbk-launcher")
    app_run = os.path.join(imported, "app", "AppRun")
    fex_file = os.path.join(imported, "fex")
    marker = "# Managed by Decky Localization Badge\n"
    with open(app_run, encoding="utf-8", errors="replace") as source:
        managed = marker in source.read(512)
    if not managed:
        for path in (app_run, fex_file):
            if not os.path.isfile(path):
                continue
            backup = os.path.join(imported, os.path.basename(path) + ".decky-backup")
            number = 0
            while os.path.exists(backup):
                number += 1
                backup = os.path.join(imported, os.path.basename(path) + f".decky-backup.{number}")
            shutil.copy2(path, backup)
    content = ("#!/bin/sh\n" + marker + "unset GAMESCOPE_WAYLAND_DISPLAY\n"
               f"exec {shlex.quote(native)} --no-sandbox --disable-gpu-sandbox "
               '--disable-gpu --ozone-platform=x11 "$@"\n')
    for path, value, mode in ((app_run, content, 0o755), (fex_file, "off\n", 0o644)):
        temporary = path + ".decky-tmp"
        with open(temporary, "w", encoding="utf-8") as output:
            output.write(value)
        os.chmod(temporary, mode)
        _chown_if_root(temporary, uid, gid)
        os.replace(temporary, path)


def _install_droiddeck_controller_template(user_home: str, uid: Optional[int], gid: Optional[int]) -> None:
    source = os.path.join(os.path.dirname(os.path.abspath(__file__)), "droiddeck", "lbk-controller-xbox360.vdf")
    directory = os.path.join(user_home, ".local", "share", "Steam", "controller_base", "templates")
    if not os.path.isdir(directory):
        raise RuntimeError("Steam controller template directory was not found")
    target = os.path.join(directory, DROIDDECK_CONTROLLER_TEMPLATE)
    if os.path.exists(target):
        with open(source, "rb") as a, open(target, "rb") as b:
            if a.read() != b.read():
                raise RuntimeError("The LBK controller template already exists with different content")
        return
    temporary = target + ".decky-tmp"
    shutil.copyfile(source, temporary)
    os.chmod(temporary, 0o644)
    _chown_if_root(temporary, uid, gid)
    os.replace(temporary, target)


def _find_lbk_launcher(user_home: str) -> Tuple[Optional[str], Optional[str]]:
    """Detect how LBK Launcher can be invoked on this system (AppImage / DroidDeck wrapper preferred)."""
    is_droiddeck = _is_droiddeck()
    applications_dir = os.path.join(user_home, "Applications")

    if is_droiddeck and os.path.isdir(applications_dir):
        for entry in sorted(glob.glob(os.path.join(applications_dir, "*")), reverse=True):
            lower_name = os.path.basename(entry).lower()
            if "lbk" in lower_name and lower_name.endswith(".appimage") and os.path.isfile(entry):
                return ("droiddeck-appimage", entry)

    if is_droiddeck:
        imported_dir = _find_droiddeck_lbk_dir()
        if imported_dir:
            return ("droiddeck-dir", imported_dir)

    # 1. AppImage in common Steam Deck / Linux locations
    search_dirs = [
        applications_dir,
        os.path.join(user_home, "Desktop"),
        os.path.join(user_home, "Downloads"),
        os.path.join(user_home, ".local", "bin"),
        user_home,
    ]
    for base_dir in search_dirs:
        if not os.path.isdir(base_dir):
            continue
        for entry in sorted(glob.glob(os.path.join(base_dir, "*")), reverse=True):
            lower_name = os.path.basename(entry).lower()
            if "lbk" in lower_name and lower_name.endswith(".appimage") and os.path.isfile(entry):
                if is_droiddeck:
                    return ("droiddeck-appimage", entry)
                if os.access(entry, os.X_OK):
                    return ("appimage", entry)

    # 2. Native binary
    for bin_candidate in [
        shutil.which("lbk-launcher"),
        os.path.join(user_home, ".local", "bin", "lbk-launcher"),
        "/usr/bin/lbk-launcher",
    ]:
        if bin_candidate and os.path.isfile(bin_candidate) and os.access(bin_candidate, os.X_OK):
            return ("binary", bin_candidate)

    # 3. Flatpak installation (user or system)
    user_fp, sys_fp = _has_flatpak_app(user_home)
    if user_fp or sys_fp:
        return ("flatpak", LBK_FLATPAK_ID)

    return (None, None)


def _build_lbk_deep_link(slug: str, team: str) -> str:
    return f"lbk://games/{urllib.parse.quote(slug, safe='')}/{urllib.parse.quote(team, safe='')}"


def _get_lbk_status_sync() -> Dict[str, Any]:
    user_home = _get_decky_user_home()
    user_fp, sys_fp = _has_flatpak_app(user_home)
    method, launcher_path = _find_lbk_launcher(user_home)
    db_path = _find_lbk_db(user_home, method)
    has_direct_launcher = method in ("flatpak", "appimage", "binary", "droiddeck-dir", "droiddeck-appimage")
    return {
        "installed": has_direct_launcher,
        "db_found": bool(db_path),
        "db_path": db_path,
        "launch_method": method,
        "launcher_path": launcher_path,
        "flatpak_installed": user_fp or sys_fp,
    }


def _parse_vdf_installed_workshop_ids(text: str) -> set[str]:
    """Extract installed Workshop item IDs from Steam's appworkshop_<appid>.acf content."""
    ids: set[str] = set()
    if not text:
        return ids
    match = re.search(r'"WorkshopItemsInstalled"\s*\{', text)
    if not match:
        return ids
    idx = match.end()
    depth = 1
    in_quotes = False
    escaped = False
    n = len(text)
    while idx < n and depth > 0:
        ch = text[idx]
        if in_quotes:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_quotes = False
            idx += 1
            continue
        if ch == '"':
            end_q = text.find('"', idx + 1)
            if end_q == -1:
                break
            if depth == 1:
                token = text[idx + 1 : end_q]
                if token.isdigit():
                    ids.add(token)
            idx = end_q + 1
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        idx += 1
    return ids


def _get_steam_library_paths(user_home: str) -> List[str]:
    steam_roots = [
        os.path.join(user_home, ".local", "share", "Steam"),
        os.path.join(user_home, ".steam", "steam"),
        os.path.join(user_home, ".var", "app", "com.valvesoftware.Steam", ".local", "share", "Steam"),
    ]
    libs: List[str] = []
    seen: set[str] = set()
    for root in steam_roots:
        if os.path.isdir(root) and root not in seen:
            seen.add(root)
            libs.append(root)
        vdf = os.path.join(root, "steamapps", "libraryfolders.vdf")
        if os.path.isfile(vdf):
            try:
                with open(vdf, "r", encoding="utf-8", errors="ignore") as f:
                    for raw_path in re.findall(r'"path"\s+"([^"]+)"', f.read()):
                        lib = raw_path.replace("\\\\", "\\")
                        if os.path.isdir(lib) and lib not in seen:
                            seen.add(lib)
                            libs.append(lib)
            except Exception:
                pass
    return libs


def _read_installed_workshop_map(user_home: str, app_id: Optional[str] = None) -> Dict[str, set[str]]:
    workshop_map: Dict[str, set[str]] = {}
    for lib in _get_steam_library_paths(user_home):
        w_dir = os.path.join(lib, "steamapps", "workshop")
        if not os.path.isdir(w_dir):
            continue
        if app_id:
            acf_files = [os.path.join(w_dir, f"appworkshop_{app_id}.acf")]
        else:
            acf_files = glob.glob(os.path.join(w_dir, "appworkshop_*.acf"))
        for acf in acf_files:
            if not os.path.isfile(acf):
                continue
            name = os.path.basename(acf)
            m = re.match(r"appworkshop_(\d+)\.acf$", name)
            if not m:
                continue
            aid = m.group(1)
            try:
                with open(acf, "r", encoding="utf-8", errors="ignore") as f:
                    ids = _parse_vdf_installed_workshop_ids(f.read())
                if ids:
                    workshop_map.setdefault(aid, set()).update(ids)
            except Exception:
                continue
    return workshop_map


def _read_installed_cache_ids(db_path: str) -> Dict[str, Dict[str, Any]]:
    cache_dir = os.path.join(os.path.dirname(db_path), "installation-cache")
    installed: Dict[str, Dict[str, Any]] = {}
    if not os.path.isdir(cache_dir):
        return installed
    for entry in os.listdir(cache_dir):
        if not entry.endswith(".json"):
            continue
        file_path = os.path.join(cache_dir, entry)
        try:
            with open(file_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            game_path = data.get("gamePath")
            if isinstance(game_path, str) and game_path.strip() and not os.path.isdir(game_path):
                continue
            game_id = str(data.get("gameId") or entry[:-5])
            installed[game_id] = data
        except Exception:
            continue
    return installed


def _get_lbk_translations_sync(app_id: str) -> Dict[str, Any]:
    if not app_id or not app_id.isdigit():
        return {"available": False, "installed_any": False, "translations": []}

    user_home = _get_decky_user_home()
    db_path = _find_lbk_db(user_home)
    if not db_path:
        return {"available": False, "installed_any": False, "translations": []}

    steam_app_id = int(app_id)
    installed_map = _read_installed_cache_ids(db_path)
    installed_workshop_ids = _read_installed_workshop_map(user_home, app_id).get(str(app_id), set())

    conn: Optional[sqlite3.Connection] = None
    try:
        db_uri = f"file:{urllib.parse.quote(db_path, safe='/')}?mode=ro"
        conn = sqlite3.connect(db_uri, uri=True, timeout=3.0)
        conn.row_factory = sqlite3.Row
        cur = conn.cursor()

        cols = {row[1] for row in cur.execute("PRAGMA table_info(games)").fetchall()}
        if not cols or "steam_app_id" not in cols:
            return {"available": False, "installed_any": False, "translations": []}

        select_fields = [
            "id",
            "slug" if "slug" in cols else "id AS slug",
            "name" if "name" in cols else "'' AS name",
            "team" if "team" in cols else "'' AS team",
            "version" if "version" in cols else "NULL AS version",
            "status" if "status" in cols else "'' AS status",
            "translation_progress" if "translation_progress" in cols else "0 AS translation_progress",
            "voice_progress" if "voice_progress" in cols else "NULL AS voice_progress",
            "voice_archive_path" if "voice_archive_path" in cols else "NULL AS voice_archive_path",
            "achievements_archive_path" if "achievements_archive_path" in cols else "NULL AS achievements_archive_path",
            "ai" if "ai" in cols else "NULL AS ai",
            "downloads" if "downloads" in cols else "0 AS downloads",
            "workshop_id" if "workshop_id" in cols else "NULL AS workshop_id",
        ]

        where_clauses = ["steam_app_id = ?"]
        if "approved" in cols:
            where_clauses.append("approved = 1")
        if "hide" in cols and "user_unlocked" in cols:
            where_clauses.append("(hide = 0 OR user_unlocked = 1)")
        elif "hide" in cols:
            where_clauses.append("hide = 0")

        sql = (
            f"SELECT {', '.join(select_fields)} FROM games "
            f"WHERE {' AND '.join(where_clauses)} "
            f"ORDER BY COALESCE(translation_progress, 0) DESC, COALESCE(downloads, 0) DESC"
        )
        rows = cur.execute(sql, (steam_app_id,)).fetchall()

        translations: List[Dict[str, Any]] = []
        installed_any = False

        for row in rows:
            game_id = str(row["id"])
            slug = str(row["slug"] or game_id)
            team = str(row["team"] or "")
            workshop_id = str(row["workshop_id"] or "").strip()
            install_record = installed_map.get(game_id)
            is_workshop_installed = bool(workshop_id and workshop_id in installed_workshop_ids)
            is_installed = (install_record is not None) or is_workshop_installed
            if is_installed:
                installed_any = True

            voice_prog = row["voice_progress"]
            has_voice = bool(row["voice_archive_path"]) or (isinstance(voice_prog, int) and voice_prog > 0)
            has_achievements = bool(row["achievements_archive_path"])

            installed_ver = install_record.get("version") if install_record else None
            latest_ver = row["version"]
            has_update = bool(
                is_installed
                and latest_ver
                and installed_ver
                and str(latest_ver).strip() != str(installed_ver).strip()
            )

            translations.append({
                "id": game_id,
                "slug": slug,
                "name": str(row["name"] or ""),
                "team": team,
                "version": latest_ver,
                "status": str(row["status"] or ""),
                "translation_progress": int(row["translation_progress"] or 0),
                "voice_progress": int(voice_prog) if voice_prog is not None else None,
                "has_voice": has_voice,
                "has_achievements": has_achievements,
                "ai": row["ai"],
                "installed": is_installed,
                "installed_version": installed_ver,
                "has_update": has_update,
                "workshop_id": workshop_id or None,
                "deep_link": _build_lbk_deep_link(slug, team),
            })

        return {
            "available": True,
            "installed_any": installed_any,
            "has_update_any": any(item["has_update"] for item in translations),
            "translations": translations,
        }
    except Exception as e:
        decky.logger.error(f"[LBK] Failed to query lbk.db for app_id={app_id}: {e}")
        return {"available": False, "installed_any": False, "translations": [], "error": str(e)}
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def _build_user_session_env(user: str, user_home: str) -> Tuple[Dict[str, str], Optional[int], Optional[int]]:
    env = os.environ.copy()
    env["HOME"] = user_home
    env["USER"] = user
    env["LOGNAME"] = user

    uid: Optional[int] = None
    gid: Optional[int] = None
    try:
        pw = pwd.getpwnam(user)
        uid = pw.pw_uid
        gid = pw.pw_gid
    except KeyError:
        pass

    if uid is not None:
        runtime_dir = f"/run/user/{uid}"
        if os.path.isdir(runtime_dir):
            env.setdefault("XDG_RUNTIME_DIR", runtime_dir)
            bus_path = os.path.join(runtime_dir, "bus")
            if os.path.exists(bus_path):
                env.setdefault("DBUS_SESSION_BUS_ADDRESS", f"unix:path={bus_path}")
            if "WAYLAND_DISPLAY" not in env:
                for sock in ("gamescope-0", "wayland-0"):
                    if os.path.exists(os.path.join(runtime_dir, sock)):
                        env["WAYLAND_DISPLAY"] = sock
                        break
    env.setdefault("DISPLAY", ":0")
    return env, uid, gid


def _get_lbk_catalog_map_sync() -> Dict[str, Any]:
    user_home = _get_decky_user_home()
    db_path = _find_lbk_db(user_home)
    if not db_path:
        return {"available": False, "games": {}}

    installed_map = _read_installed_cache_ids(db_path)
    workshop_map = _read_installed_workshop_map(user_home)
    conn: Optional[sqlite3.Connection] = None
    try:
        db_uri = f"file:{urllib.parse.quote(db_path, safe='/')}?mode=ro"
        conn = sqlite3.connect(db_uri, uri=True, timeout=3.0)
        cur = conn.cursor()

        cols = {row[1] for row in cur.execute("PRAGMA table_info(games)").fetchall()}
        if not cols or "steam_app_id" not in cols:
            return {"available": False, "games": {}}

        where_clauses = ["steam_app_id IS NOT NULL"]
        if "approved" in cols:
            where_clauses.append("approved = 1")
        if "hide" in cols and "user_unlocked" in cols:
            where_clauses.append("(hide = 0 OR user_unlocked = 1)")
        elif "hide" in cols:
            where_clauses.append("hide = 0")

        ver_col = "version" if "version" in cols else "NULL"
        ws_col = "workshop_id" if "workshop_id" in cols else "NULL"
        sql = f"SELECT id, steam_app_id, {ver_col}, {ws_col} FROM games WHERE {' AND '.join(where_clauses)}"
        rows = cur.execute(sql).fetchall()

        games: Dict[str, Dict[str, Any]] = {}
        for game_id, steam_app_id, latest_ver, workshop_id in rows:
            if steam_app_id is None:
                continue
            key = str(steam_app_id)
            entry = games.get(key)
            if entry is None:
                entry = {"installed": False, "has_update": False, "count": 0}
                games[key] = entry
            entry["count"] += 1

            install_record = installed_map.get(str(game_id))
            ws_id = str(workshop_id or "").strip()
            if install_record is not None or (ws_id and ws_id in workshop_map.get(key, set())):
                entry["installed"] = True
                if install_record is not None:
                    installed_ver = install_record.get("version")
                    if latest_ver and installed_ver and str(latest_ver).strip() != str(installed_ver).strip():
                        entry["has_update"] = True

        return {"available": True, "games": games}
    except Exception as e:
        decky.logger.error(f"[LBK] Failed to build catalog map: {e}")
        return {"available": False, "games": {}, "error": str(e)}
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def _resolve_lbk_appimage_url() -> Tuple[str, str]:
    """Resolve official Linux AppImage asset URL and filename from Vadko/lbk-launcher releases."""
    if _is_droiddeck():
        return DROIDDECK_LBK_APPIMAGE_URL, "LBK-Launcher-linux.AppImage"
    try:
        raw = _sync_http_get(LBK_APPIMAGE_RELEASES_API)
        data = json.loads(raw)
        for asset in data.get("assets", []):
            name = str(asset.get("name") or "")
            dl_url = str(asset.get("browser_download_url") or "")
            if (
                name.lower().endswith(".appimage")
                and dl_url.startswith("https://github.com/Vadko/lbk-launcher/releases/")
            ):
                safe_name = os.path.basename(name)
                if "lbk" not in safe_name.lower():
                    safe_name = f"LBK-{safe_name}"
                return dl_url, safe_name
    except Exception as e:
        decky.logger.warn(f"[LBK] Could not query latest AppImage asset, using fallback URL: {e}")
    return LBK_APPIMAGE_FALLBACK_URL, "LBK-Launcher-linux.AppImage"


def _install_lbk_appimage_sync(
    user_home: str,
    uid: Optional[int],
    gid: Optional[int],
    overwrite: bool = False,
) -> Dict[str, Any]:
    """Download official universal Linux AppImage for LBK Launcher into ~/Applications."""
    apps_dir = os.path.join(user_home, "Applications")
    is_root = hasattr(os, "geteuid") and os.geteuid() == 0
    url, filename = _resolve_lbk_appimage_url()
    target_path = os.path.join(apps_dir, filename)
    tmp_path = os.path.join(apps_dir, f".{filename}.tmp")
    if not overwrite and os.path.isfile(target_path) and os.path.getsize(target_path) > 0:
        if _is_droiddeck():
            try:
                digest = hashlib.sha256()
                with open(target_path, "rb") as source:
                    for chunk in iter(lambda: source.read(1024 * 1024), b""):
                        digest.update(chunk)
                if digest.hexdigest() != DROIDDECK_LBK_APPIMAGE_SHA256:
                    return {"success": False, "error": "The existing LBK AppImage is not the version verified for DroidDeck; it was preserved"}
            except OSError as error:
                return {"success": False, "error": f"Could not verify the existing LBK AppImage: {error}"}
        try:
            os.chmod(target_path, 0o755)
            _chown_if_root(target_path, uid, gid)
        except OSError:
            pass
        if _is_droiddeck():
            _ensure_droiddeck_extracted_lbk(target_path, user_home, uid, gid)
        migrated = _sync_flatpak_data_to_native(user_home, uid, gid)
        status = _get_lbk_status_sync()
        return {"success": True, "method": "appimage", "path": target_path, "migrated_count": migrated, "status": status}

    try:
        os.makedirs(apps_dir, exist_ok=True)
        if is_root and uid is not None and gid is not None:
            try:
                os.chown(apps_dir, uid, gid)
            except OSError:
                pass

        decky.logger.info(f"[LBK] Downloading universal Linux AppImage from {url} -> {target_path}")
        req = urllib.request.Request(url, headers={"User-Agent": HTTP_USER_AGENT})
        digest = hashlib.sha256() if _is_droiddeck() else None
        with urllib.request.urlopen(req, timeout=300, context=_get_ssl_context()) as response:
            with open(tmp_path, "wb") as out:
                while True:
                    chunk = response.read(65536)
                    if not chunk:
                        break
                    if digest:
                        digest.update(chunk)
                    out.write(chunk)

        if not os.path.isfile(tmp_path) or os.path.getsize(tmp_path) == 0:
            raise ValueError("Downloaded AppImage is empty")
        if digest and digest.hexdigest() != DROIDDECK_LBK_APPIMAGE_SHA256:
            raise ValueError("This LBK AppImage is not the version verified for DroidDeck; the existing installation was preserved")

        os.chmod(tmp_path, 0o755)
        if is_root and uid is not None and gid is not None:
            try:
                os.chown(tmp_path, uid, gid)
            except OSError:
                pass
        os.replace(tmp_path, target_path)
        if _is_droiddeck():
            _ensure_droiddeck_extracted_lbk(target_path, user_home, uid, gid)
        migrated = _sync_flatpak_data_to_native(user_home, uid, gid)

        status = _get_lbk_status_sync()
        decky.logger.info(f"[LBK] AppImage install complete: {target_path}, migrated={migrated}, status={status}")
        return {"success": True, "method": "appimage", "path": target_path, "migrated_count": migrated, "status": status}
    except Exception as e:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except OSError:
            pass
        decky.logger.error(f"[LBK] AppImage install failed: {e}")
        return {"success": False, "error": str(e)}


def _install_lbk_launcher_sync(force_reinstall: bool = False) -> Dict[str, Any]:
    user_home = _get_decky_user_home()
    user = _get_decky_user()
    _, uid, gid = _build_user_session_env(user, user_home)
    result = _install_lbk_appimage_sync(user_home, uid, gid, overwrite=force_reinstall)
    if result.get("success") and _is_droiddeck():
        cache = _ensure_droiddeck_extracted_lbk(result.get("path", ""), user_home, uid, gid)
        error = _prepare_droiddeck_native(cache, user_home)
        if error:
            result.update(success=False, error=f"LBK AppImage installed, but native DroidDeck setup failed: {error}")
        else:
            try:
                _install_droiddeck_desktop_shortcuts(cache, user_home, uid, gid)
                _install_droiddeck_imported_launcher(user_home, uid, gid)
                _install_droiddeck_controller_template(user_home, uid, gid)
            except (OSError, RuntimeError, ValueError) as error:
                result.update(success=False, error=f"LBK installed, but DroidDeck integration setup failed: {error}")
    return result


def _uninstall_lbk_flatpak_sync() -> Dict[str, Any]:
    user_home = _get_decky_user_home()
    user = _get_decky_user()
    env, uid, gid = _build_user_session_env(user, user_home)
    flatpak_bin = shutil.which("flatpak")
    user_fp, sys_fp = _has_flatpak_app(user_home)

    if not flatpak_bin or not (user_fp or sys_fp):
        return {
            "success": False,
            "error": "LBK Flatpak is not installed",
            "status": _get_lbk_status_sync(),
        }

    is_root = hasattr(os, "geteuid") and os.geteuid() == 0
    errors: List[str] = []

    def run_flatpak(args: List[str], as_user: bool) -> subprocess.CompletedProcess:
        kwargs: Dict[str, Any] = {
            "capture_output": True,
            "text": True,
            "timeout": 120,
            "env": env,
        }
        if as_user and is_root and uid is not None and uid != 0:
            kwargs["user"] = uid
            if gid is not None:
                kwargs["group"] = gid
        return subprocess.run([flatpak_bin, *args], **kwargs)

    # Stop running Flatpak instance best-effort before uninstalling
    try:
        if user_fp:
            run_flatpak(["kill", LBK_FLATPAK_ID], as_user=True)
        if sys_fp:
            run_flatpak(["kill", LBK_FLATPAK_ID], as_user=False)
    except Exception:
        pass

    for scope_flag, as_user, present in (("--user", True, user_fp), ("--system", False, sys_fp)):
        if not present:
            continue
        try:
            decky.logger.info(f"[LBK] Uninstalling LBK Flatpak ({scope_flag}): {LBK_FLATPAK_ID}")
            proc = run_flatpak(["uninstall", scope_flag, "--noninteractive", "-y", LBK_FLATPAK_ID], as_user=as_user)
            if proc.returncode != 0:
                msg = (proc.stderr or proc.stdout or f"Exit code {proc.returncode}").strip()[-300:]
                errors.append(msg)
        except Exception as e:
            errors.append(str(e))

    status = _get_lbk_status_sync()
    if errors or status.get("flatpak_installed"):
        err = " | ".join(errors) if errors else "LBK Flatpak still detected after uninstall"
        decky.logger.warn(f"[LBK] Flatpak uninstall failed: {err}")
        return {"success": False, "error": err, "status": status}

    decky.logger.info(f"[LBK] Flatpak uninstall complete, status={status}")
    return {"success": True, "status": status}


def _get_lbk_launch_spec_sync(slug: str = "", team: str = "") -> Dict[str, Any]:
    user_home = _get_decky_user_home()
    has_target = bool(slug and team)
    deep_link = _build_lbk_deep_link(slug, team) if has_target else ""
    method, launcher_path = _find_lbk_launcher(user_home)

    if not method or not launcher_path:
        return {"success": False, "error": "LBK Launcher not found", "deep_link": deep_link}

    if method == "flatpak":
        flatpak_bin = shutil.which("flatpak") or "/usr/bin/flatpak"
        base_args = f"run {launcher_path}"
        args = f'{base_args} "{deep_link}"' if has_target else base_args
        return {
            "success": True,
            "method": "flatpak",
            "bin": flatpak_bin,
            "args": args,
            "base_args": base_args,
            "workdir": user_home,
            "deep_link": deep_link,
        }

    if method in ("droiddeck-dir", "droiddeck-appimage"):
        dd_spec = _build_droiddeck_launch(method, launcher_path, user_home)
        if dd_spec:
            bin_path, base_args, workdir = dd_spec
            template_path = os.path.join(user_home, ".local", "share", "Steam", "controller_base", "templates", DROIDDECK_CONTROLLER_TEMPLATE)
            native_bin = os.path.join(user_home, ".local", "share", "decky-lbk-arm64", "lbk-launcher")
            return {
                "success": True,
                "method": method,
                "bin": bin_path,
                "args": f'{base_args} "{deep_link}"' if has_target else base_args,
                "base_args": base_args,
                "workdir": workdir,
                "deep_link": deep_link,
                "controller_layout": f"template://{DROIDDECK_CONTROLLER_TEMPLATE}" if os.path.isfile(template_path) and native_bin in shlex.split(base_args) else "",
            }

    if method in ("appimage", "binary"):
        base_args = "--no-sandbox --disable-gpu-sandbox"
        return {
            "success": True,
            "method": method,
            "bin": launcher_path,
            "args": f'{base_args} "{deep_link}"' if has_target else base_args,
            "base_args": base_args,
            "workdir": os.path.dirname(launcher_path) or user_home,
            "deep_link": deep_link,
        }

    return {
        "success": False,
        "method": method,
        "error": "No direct LBK executable found",
        "deep_link": deep_link,
    }


def _open_in_lbk_sync(slug: str, team: str, shortcut_exe: str = "", allow_empty: bool = False) -> Dict[str, Any]:
    if not slug or not team:
        if not (allow_empty and not slug and not team):
            return {"success": False, "error": "Missing slug or team"}

    user_home = _get_decky_user_home()
    user = _get_decky_user()
    deep_link = _build_lbk_deep_link(slug, team) if slug and team else ""
    method, launcher_path = _find_lbk_launcher(user_home)

    if shortcut_exe:
        flatpak = shutil.which("flatpak") or "/usr/bin/flatpak"
        real_shortcut = os.path.realpath(shortcut_exe)
        env_bin = shutil.which("env") or "/usr/bin/env"
        droiddeck_bins = {
            os.path.realpath(p)
            for p in (env_bin, DROIDDECK_APPIMAGE_RUN, DROIDDECK_APPIMAGE_EXEC, DROIDDECK_GAME_GPU)
            if os.path.isfile(p)
        }
        if real_shortcut == os.path.realpath(flatpak):
            method, launcher_path = "flatpak", LBK_FLATPAK_ID
        elif _is_droiddeck() and real_shortcut in droiddeck_bins and method in ("droiddeck-dir", "droiddeck-appimage"):
            pass
        else:
            candidate = real_shortcut
            home = os.path.realpath(user_home)
            if (os.path.commonpath([candidate, home]) != home or not os.path.isfile(candidate)
                    or not os.access(candidate, os.X_OK) or "lbk" not in os.path.basename(candidate).lower()):
                return {"success": False, "error": "Invalid LBK shortcut executable"}
            method = "droiddeck-appimage" if _is_droiddeck() else "appimage"
            launcher_path = candidate

    if not method or not launcher_path:
        return {"success": False, "error": "LBK Launcher not found", "deep_link": deep_link}

    if method == "flatpak":
        cmd = ["flatpak", "run", launcher_path] + ([deep_link] if deep_link else [])
    elif method in ("droiddeck-dir", "droiddeck-appimage"):
        dd_spec = _build_droiddeck_launch(method, launcher_path, user_home)
        if not dd_spec:
            return {"success": False, "error": "DroidDeck LBK wrapper unavailable", "deep_link": deep_link}
        bin_path, base_args, _ = dd_spec
        cmd = [bin_path, *shlex.split(base_args)] + ([deep_link] if deep_link else [])
    elif method in ("appimage", "binary"):
        cmd = [launcher_path, "--no-sandbox", "--disable-gpu-sandbox"] + ([deep_link] if deep_link else [])
    else:
        cmd = [launcher_path] + ([deep_link] if deep_link else [])

    try:
        env, uid, gid = _build_user_session_env(user, user_home)
        popen_kwargs: Dict[str, Any] = {
            "env": env,
            "stdin": subprocess.DEVNULL,
            "stdout": subprocess.DEVNULL,
            "stderr": subprocess.DEVNULL,
            "start_new_session": True,
        }
        if hasattr(os, "geteuid") and os.geteuid() == 0 and uid is not None and uid != 0:
            popen_kwargs["user"] = uid
            if gid is not None:
                popen_kwargs["group"] = gid

        decky.logger.info(f"[LBK] Launching via {method}: {cmd}")
        subprocess.Popen(cmd, **popen_kwargs)
        return {"success": True, "method": method, "deep_link": deep_link}
    except Exception as e:
        decky.logger.error(f"[LBK] Failed to launch {cmd}: {e}")
        return {"success": False, "error": str(e), "deep_link": deep_link}
