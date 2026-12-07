#!/bin/sh
set -eu

REPO="yataktyni/decky-lang-badge"
PLUGIN_DIR="${DECKY_PLUGIN_DIR:-$HOME/homebrew/plugins}"
INSTALL_DIR="$PLUGIN_DIR/decky-lang-badge"
DOWNLOAD_URL="https://github.com/$REPO/releases/latest/download/release.zip"
RESTART_LOADER=0

for arg in "$@"; do
  case "$arg" in
    --restart-loader)
      RESTART_LOADER=1
      ;;
    -h|--help)
      echo "Usage: sh install.sh [--restart-loader]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

if [ ! -d "$PLUGIN_DIR" ]; then
  echo "Error: Decky Loader not found ($PLUGIN_DIR does not exist)" >&2
  echo "Install Decky Loader first: https://decky.xyz" >&2
  exit 1
fi

TMPDIR=$(mktemp -d)
BACKUP_DIR=""

cleanup() {
  if [ -n "$BACKUP_DIR" ] && [ -d "$BACKUP_DIR" ] && [ ! -d "$INSTALL_DIR" ]; then
    mv "$BACKUP_DIR" "$INSTALL_DIR" 2>/dev/null || sudo mv "$BACKUP_DIR" "$INSTALL_DIR" || true
  fi
  rm -rf "$TMPDIR"
}
trap cleanup EXIT INT TERM

echo "Downloading $DOWNLOAD_URL ..."
curl -fSL -o "$TMPDIR/release.zip" "$DOWNLOAD_URL"

mkdir -p "$TMPDIR/extracted" "$TMPDIR/staged"
unzip -q -o "$TMPDIR/release.zip" -d "$TMPDIR/extracted"

ENTRY_COUNT=$(find "$TMPDIR/extracted" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')
SRC_DIR="$TMPDIR/extracted"
if [ "$ENTRY_COUNT" -eq 1 ]; then
  ONLY_ENTRY=$(find "$TMPDIR/extracted" -mindepth 1 -maxdepth 1)
  if [ -d "$ONLY_ENTRY" ]; then
    SRC_DIR="$ONLY_ENTRY"
  fi
fi

if [ ! -f "$SRC_DIR/plugin.json" ] || [ ! -f "$SRC_DIR/dist/index.js" ]; then
  echo "Error: downloaded archive does not look like a valid Decky plugin package" >&2
  exit 1
fi

cp -R "$SRC_DIR"/. "$TMPDIR/staged/"

echo "Installing to $INSTALL_DIR..."
if [ -d "$INSTALL_DIR" ]; then
  BACKUP_DIR=$(mktemp -d "$PLUGIN_DIR/.decky-lang-badge.backup.XXXXXX")
  rmdir "$BACKUP_DIR"
  if ! mv "$INSTALL_DIR" "$BACKUP_DIR" 2>/dev/null; then
    sudo mv "$INSTALL_DIR" "$BACKUP_DIR"
  fi
fi

if ! mv "$TMPDIR/staged" "$INSTALL_DIR" 2>/dev/null; then
  sudo mv "$TMPDIR/staged" "$INSTALL_DIR"
fi

OWNER_USER=$(id -un)
OWNER_GROUP=$(id -gn)
chown -R "$OWNER_USER:$OWNER_GROUP" "$INSTALL_DIR" 2>/dev/null || sudo chown -R "$OWNER_USER:$OWNER_GROUP" "$INSTALL_DIR"

if [ -n "$BACKUP_DIR" ] && [ -d "$BACKUP_DIR" ]; then
  rm -rf "$BACKUP_DIR" 2>/dev/null || sudo rm -rf "$BACKUP_DIR"
  BACKUP_DIR=""
fi

if [ "$RESTART_LOADER" -eq 1 ] && command -v systemctl >/dev/null 2>&1; then
  echo "Restarting Decky plugin loader..."
  sudo systemctl restart plugin_loader
else
  echo "Installed without restarting plugin_loader. Reload Decky Localization Badge in Decky settings or restart Decky when convenient."
fi

echo "Decky Localization Badge (decky-lang-badge) installed successfully!"
