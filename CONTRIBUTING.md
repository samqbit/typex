# Contributing to TypeX

Thank you for contributing to TypeX!

## Development Setup

Requirements:
- Node.js 22.18+ (26.x supported)
- macOS 13+ with Xcode Command Line Tools (`swiftc`, `codesign`) for native desktop builds

```sh
npm ci
npm run dev -- --host 127.0.0.1
```

## Verification Checks

Run all checks before opening a pull request:

```sh
npx tsc --noEmit
npm test
npm run build
bash macos/build.sh
build/TypeX.app/Contents/MacOS/TypeX --smoke
```

## Guidelines

- Preserve isolation between execution modes (`native`, `external`, `bulk`, `human`) and their recorded metrics.
- Never bypass macOS Accessibility permission checks, focus protections, or exact readback verification.
- Keep `accessibility-insertion` explicit and authorized; do not add bot-detection evasion or permission workarounds.
- Keep comments and docs accurate to observed behavior and measured outputs.
