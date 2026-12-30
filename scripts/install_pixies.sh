#!/usr/bin/env bash
# Install the released pixies binary, pinned by version and SHA-256, and print its path.
# Usage: install_pixies.sh <destination-dir>
set -euo pipefail

VERSION="v0.4.0-rc.1"
DEST="${1:?usage: install_pixies.sh <destination-dir>}"

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64)
    TARGET="linux-x86_64"
    SHA256="f9b164cebc0ac61159ae0883aa765bf9aad41bcab5a07be77c6f6069ccd378e9"
    ;;
  Darwin-arm64)
    TARGET="macos-arm64"
    SHA256="7a598adeb55eb517aa510dd7afe2f2abc7aacefe71af9620f0161b2b3e4d8616"
    ;;
  *)
    echo "install_pixies: no released binary for $(uname -s)-$(uname -m)" >&2
    exit 1
    ;;
esac

ARCHIVE="chapeleira-${VERSION}-${TARGET}.tar.gz"
mkdir -p "$DEST"
trap 'rm -f "$DEST/$ARCHIVE"' EXIT
curl -fsSL --proto '=https' --tlsv1.2 --retry 3 --connect-timeout 20 --max-time 120 -o "$DEST/$ARCHIVE" \
  "https://github.com/Xbuka/chapeleira/releases/download/${VERSION}/${ARCHIVE}"
if command -v sha256sum >/dev/null; then
  ACTUAL="$(sha256sum "$DEST/$ARCHIVE" | cut -d' ' -f1)"
else
  ACTUAL="$(shasum -a 256 "$DEST/$ARCHIVE" | cut -d' ' -f1)"
fi
if [ "$ACTUAL" != "$SHA256" ]; then
  echo "install_pixies: checksum mismatch for $ARCHIVE" >&2
  exit 1
fi
tar -xzf "$DEST/$ARCHIVE" -C "$DEST" pixies
echo "$DEST/pixies"
