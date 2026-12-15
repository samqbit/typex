#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/.."

VERSION=$(node -e "console.log(JSON.parse(require('fs').readFileSync('package.json','utf8')).version)")
ARCH=$(uname -m)
OUT_DIR="dist-packages"

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

npm run build
bash macos/build.sh
build/TypeX.app/Contents/MacOS/TypeX --smoke >/dev/null

# 1. macOS zip archive containing TypeX.app and TypeX Test Pad.app
STAGE_DIR="$OUT_DIR/stage"
mkdir -p "$STAGE_DIR"
cp -R "build/TypeX.app" "$STAGE_DIR/"
cp -R "build/TypeX Test Pad.app" "$STAGE_DIR/"
ln -s /Applications "$STAGE_DIR/Applications"

ZIP_NAME="TypeX-${VERSION}-macos-${ARCH}.zip"
ditto -c -k --sequesterRsrc "$STAGE_DIR" "$OUT_DIR/$ZIP_NAME"

# 2. macOS DMG disk image
DMG_NAME="TypeX-${VERSION}-macos-${ARCH}.dmg"
hdiutil create -volname "TypeX ${VERSION}" -srcfolder "$STAGE_DIR" -ov -format UDZO "$OUT_DIR/$DMG_NAME" >/dev/null

rm -rf "$STAGE_DIR"

# 3. Standalone web static bundle archive
WEB_NAME="typex-${VERSION}-web.tar.gz"
tar -czf "$OUT_DIR/$WEB_NAME" -C dist .

# 4. npm package tarball
TGZ_NAME=$(npm pack --pack-destination "$OUT_DIR" | tail -n 1)

# 5. SHA256 checksums
(
  cd "$OUT_DIR"
  shasum -a 256 "$DMG_NAME" "$ZIP_NAME" "$WEB_NAME" "$TGZ_NAME" > SHA256SUMS.txt
)

echo "Packaged release artifacts in $OUT_DIR:"
ls -lh "$OUT_DIR"
