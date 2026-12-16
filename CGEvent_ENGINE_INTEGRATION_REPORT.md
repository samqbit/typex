# CGEvent Engine Integration Report (Phase 1)

**Date:** 2026-12-15  
**Repository:** `/Users/qbimatric/Documents/Qoder/2026-10-28/typex`  
**Experiments Preserved:** `experiments/cgevent/` (untouched, including `TENSOR_COMPATIBILITY_REPORT.md` and `ARENA_COMPATIBILITY_REPORT.md`)

---

## 1. Files Created and Modified

### Created
- [src/engine/governor.ts](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/engine/governor.ts) — Independent, reusable `SpeedGovernor` and `validateGovernorConfig` enforcing `arena` (default `30 WPM`, ceiling `40 WPM`, `300.0 ms` floor, `+4 ms` jitter margin, escalation auth above `30 WPM`, zero catch-up bursts, runtime overspeed watchdog) and `standard` (`20–150 WPM`) profiles.
- [src/engine/cgevent.ts](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/engine/cgevent.ts) — `startCgEventTyping` controller driving single-character dispatch (`CGEventDriver`), upfront US ANSI validation (`validateCgEventText`), pause write draining, zero-burst resume, guaranteed `releaseModifiers()` cleanup, and separate `dispatched` vs `verified` (`ax-readback` vs `dispatch-only`) accounting.
- [macos/CGEventKeyboard.swift](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/macos/CGEventKeyboard.swift) — Native `CGEventKeyboardDriver` & `CgEventLayout` using `CGEventSource(.hidSystemState)`, `Carbon.HIToolbox` US ANSI `CGKeyCode` mapping, explicit Shift key-down/key-up pairing + sticky-modifier release, `TISCopyCurrentKeyboardInputSource()` layout validation, frontmost-PID + `AXFocusedWindow` focus enforcement, host-side `minIntervalMs` guard, and read-only `kAXValueAttribute` verification (no Accessibility text insertion).
- [src/modes/cgevent/connection.ts](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/modes/cgevent/connection.ts) — `CgEventAdapter` & `CgEventAvailability` contracts.
- [src/modes/cgevent/macos/adapter.ts](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/modes/cgevent/macos/adapter.ts) — `MacCgEventAdapter` enforcing `idle -> armed -> active (RunPanel Begin) -> paused` lifecycle, in-flight key drain before pause, layout/permission gating, and modifier release on abort/focus loss.
- [src/hooks/useCgEvent.ts](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/hooks/useCgEvent.ts) — React hook bridging `MacCgEventAdapter`, `startCgEventTyping`, and isolated `'cgevent'` session history.
- [src/modes/cgevent/CgEvent.tsx](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/modes/cgevent/CgEvent.tsx) — Dedicated feature-flagged UI panel displaying Post-Event permission, AX readback availability, active keyboard layout, Arena vs Standard profile controls, upfront unsupported-character errors, and split Dispatched vs AX-Verified telemetry.
- [tests/cgevent.test.ts](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/tests/cgevent.test.ts) — 6 automated unit & mocked-bridge tests covering keycode/character validation, governor boundaries, overspeed abort, zero-burst pause/resume, modifier release on focus loss, partial delivery / mismatch halting, `ax-readback` vs `dispatch-only` distinction, and analytics isolation.

### Modified
- [macos/main.swift](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/macos/main.swift) — Added `cgeventInspect`, `cgeventRequestPermission`, `cgeventConnect`, `armCgEvent`, `cgeventKey`, `cgeventReleaseModifiers`, `cgeventDisconnect`, `RunPanel` Begin/Pause/Resume/Stop handling for `isCgEventRun`, and `!isCgEventRun` guard preventing AX `write` fallback.
- [macos/build.sh](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/macos/build.sh) — Included `macos/CGEventKeyboard.swift` in `TypeX.app`.
- [src/modes/external/macos/bridge.ts](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/modes/external/macos/bridge.ts) — Added CGEvent IPC command/reply typings.
- [src/settings/config.ts](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/settings/config.ts), [src/types/app.ts](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/types/app.ts), [src/App.tsx](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/App.tsx), [src/pages/Settings.tsx](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/pages/Settings.tsx), [src/pages/Dashboard.tsx](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/pages/Dashboard.tsx), [src/components/PerformanceSummary.tsx](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/components/PerformanceSummary.tsx), [src/pages/Performance.tsx](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/pages/Performance.tsx), [src/styles.css](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/src/styles.css) — Added feature flag (`cgeventEngineEnabled: false` by default), Settings toggle, isolated `'cgevent'` Mode/Page registration, and separate Performance table.
- [README.md](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/README.md) — Updated architecture table & macOS delivery documentation.

---

## 2. Architecture Decisions

1. **Zero AX Insertion Fallback:** `CGEventKeyboardDriver` never sets `kAXSelectedTextAttribute` or `kAXValueAttribute` and `macos/main.swift` blocks `write` during `isCgEventRun`. Accessibility is used strictly read-only for window pinning (`kAXFocusedWindowAttribute`) and optional post-key verification (`kAXValueAttribute`).
2. **Dual-Layer Speed Governor Enforcement:** `SpeedGovernor` (`src/engine/governor.ts`) enforces escalation authorization, `300 ms` floor, `40 WPM` Arena ceiling, no catch-up bursts, and rolling WPM watchdogs in TypeScript; `Host` (`macos/main.swift`) and `CGEventKeyboardDriver` (`macos/CGEventKeyboard.swift`) enforce matching server-side `minIntervalMs` (`300.0 ms` Arena / `80.0 ms` Standard) before dispatching `CGEvent`.
3. **Feature-Flagged Isolation:** `featureFlags.cgeventEngineEnabled` defaults to `false`, leaving default Native Benchmark, External Paced, External Bulk, Human Mode, and Live OCR behavior and default navigation untouched until explicitly enabled in **Settings**.
4. **Honest Verification Accounting:** Every dispatched character records whether it was confirmed via `ax-readback` or remained `dispatch-only`; `verifiedWpm` remains `null` unless `verified > 0`.

---

## 3. Tests Executed and Exact Results

- **`npm test` (`tests/*.test.ts`)**: **`77 / 77` passed, `0` failed**:
  - `59` existing core, External Paced, External Bulk, Human Mode, and analytics tests preserved.
  - `12` Live OCR unit tests preserved.
  - `6` new CGEvent & Governor tests in [tests/cgevent.test.ts](file:///Users/qbimatric/Documents/Qoder/2026-10-28/typex/tests/cgevent.test.ts) passed (covering US ANSI keymap + unsupported char rejection, Arena 30/40 governor + overspeed watchdog, zero-burst pause/resume + modifier release, `MacCgEventAdapter` layout/permission/pause-drain/focus-loss cleanup, `dispatch-only` vs `ax-readback` + partial mismatch abort, and analytics isolation).
- **`npm run build` (`tsc --noEmit && vite build`)**: **`0` errors** (`dist/` built cleanly).
- **`bash macos/build.sh` + `./build/TypeX.app/Contents/MacOS/TypeX --smoke`**: **passed** (`exit 0`, native Accessibility `granted: true`).
- **Headless Chrome Feature Flag & UI Validation**: **passed** (`0` console/page errors; confirmed CGEvent nav absent when flag off, enabled via Settings toggle, Arena default profile loaded, `"bad café"` inline rejection `"Unsupported character(s) rejected: 'é' (U+00E9) at #7"` shown).
- **Native Benchmark Browser Regression (`tests/browser.mjs` in Chrome 159)**: **passed** across lifecycle checks and `20, 60, 100, 300, 500, 1000, 1500` WPM 15s trials (`100%` accuracy, `0` missed, `0` errors).
- **Live Production Native Driver Integration (`CGEventKeyboardDriver` → `TypeX Test Pad.app`)**: **passed** (`ok: true`, `layoutId: com.apple.keylayout.ABC`, `unsupportedCount: 1` for `"café"`, `verifiedCount: 7/7` `"ax-readback"` for `"Abc! 12"`, `overspeedBlocked: true` for `<300ms` dispatch, `focusLossBlocked: true` on Finder switch, observed document `"Abc! 12x"`).

---

## 4. Existing Modes Confirmed Unchanged

- **Native Benchmark**: Preserved (`tests/engine.test.ts`, `tests/analytics.test.ts`, `tests/browser.mjs` 100% pass).
- **External Paced**: Preserved (`tests/external.test.ts` pass; `MacAdapter` / `Destination.append` untouched).
- **External Bulk**: Preserved (`tests/bulk.test.ts` pass).
- **Human Mode**: Preserved (`tests/human.test.ts` pass).
- **Live OCR**: Preserved (`tests/ocr.test.ts` pass).

---

## 5. Known Limitations & Remaining Release Blockers

1. **Keyboard Layout Scope**: Restricted explicitly to US QWERTY layouts (`com.apple.keylayout.ABC`, `com.apple.keylayout.US`, `com.apple.keylayout.USExtended`) and printable US ASCII + space/tab/newline; non-US layouts and non-ASCII Unicode scalars are rejected upfront rather than approximated.
2. **Target Readback Granularity**: Targets that do not synchronously update `kAXValueAttribute` report `dispatch-only` (`unverified`) rather than claiming character verification.
3. **Production App Live Browser Run Deferred**: During this Phase 1 integration milestone, live end-to-end `TypeX.app` → Tensor Arena GUI trials were intentionally not launched to avoid unrequested competitive submissions (`TypeX Test Pad.app` was tested live; full Playground/Arena UI certification of `TypeX.app`'s integrated CGEvent UI remains a Phase 2 release blocker before enabling the feature flag by default).
4. **Ad-Hoc Signing**: Without a Developer ID certificate (`TYPEX_SIGN_IDENTITY`), rebuilding `TypeX.app` changes `CDHash` and can require re-toggling Accessibility / Input Monitoring in System Settings.
