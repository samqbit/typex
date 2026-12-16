#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
mkdir -p build
bundle() {
  local name="$1" id="$2"
  shift 2
  local contents="build/$name.app/Contents"
  mkdir -p "$contents/MacOS" "$contents/Resources"
  cat > "$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>$name</string>
<key>CFBundleIdentifier</key><string>$id</string>
<key>CFBundleName</key><string>$name</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>2</string>
<key>CFBundleShortVersionString</key><string>0.2.0</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSScreenCaptureUsageDescription</key><string>TypeX observes your selected screen region locally to recognize new text via on-device Vision OCR.</string>
</dict></plist>
PLIST
  swiftc -swift-version 5 -module-cache-path "$PWD/build/ModuleCache" -target "$(uname -m)-apple-macosx13.0" "$@" -o "$contents/MacOS/$name"
  if [ "$name" = TypeX ]; then
    test -f dist/index.html
    mkdir -p "$contents/Resources/web"
    /usr/bin/rsync -a --delete dist/ "$contents/Resources/web/"
  fi
  codesign --force --sign "${TYPEX_SIGN_IDENTITY:--}" "$contents/../"
}
bundle "TypeX Test Pad" local.typex.testpad macos/TestPad.swift
bundle TypeX local.typex.desktop macos/main.swift macos/Accessibility.swift macos/Panel.swift macos/LiveCaptureOCR.swift macos/CGEventKeyboard.swift
