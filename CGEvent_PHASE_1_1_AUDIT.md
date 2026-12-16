# TypeX — CGEvent Phase 1.1 Correctness Audit

**Status:** RESOLVED (Local Test Pad Verified — Arena Production Certification Remains Held Until Explicitly Authorized)  
**Repository:** `/Users/qbimatric/Documents/Qoder/2026-10-28/typex`  
**Feature Flag State:** `featureFlags.cgeventEngineEnabled = false` (`src/settings/config.ts`)

---

## 1. Executive Summary & Exact Root Cause

During Phase 1 integration testing against `TypeX Test Pad.app`, the live harness output reported:
- Expected text: `"Abc! 12"`
- `verifiedCount`: `7`
- `observedDocument`: `"Abc! 12x"`

### Root Cause
Auditing the Phase 1 scratch runner (`prod_cgevent_driver_test.swift`, lines 1–82), `macos/CGEventKeyboard.swift`, `macos/main.swift`, `src/engine/governor.ts`, and `src/engine/cgevent.ts` established two facts:

1. **Test Harness Contamination (Direct Cause of `'x'`):**
   In `prod_cgevent_driver_test.swift` (lines 23–42), the harness dispatched `"Abc! 12"` (`7/7` characters verified cleanly) and then, **in the same process without clearing `TypeX Test Pad`**, executed an inline overspeed check:
   - First it called `driver.dispatchChar("x")` (which legally succeeded after the `305 ms` sleep and appended `"x"` to `"Abc! 12"` → `"Abc! 12x"`).
   - Immediately afterward (`< 300 ms`), it called `driver.dispatchChar("y")`, which threw `Failure.unauthorized`.
   - `CGEventKeyboardDriver` did **not** emit an extra phantom keystroke during `"Abc! 12"`.

2. **Verification & Continuity Gaps Found in Production Path:**
   Even though `"x"` came from the test script, the audit revealed real correctness gaps that prevented TypeX from detecting unexpected trailing/external characters automatically:
   - `CGEventKeyboardDriver.dispatchChar` verified `current == before + charString` locally, without verifying pre-write document continuity (`before == axExpectedValue`).
   - `startCgEventTyping`, `MacCgEventAdapter`, and `CGEventKeyboardDriver` had no end-of-run full-document equality assertion (`verifyFinal`), so any character appended after per-character readback or via target mutation went undetected.
   - `macos/main.swift` (`cgeventKey`) checked pending characters via `pending.starts(with: ch)` instead of Unicode scalar comparison (`pending.unicodeScalars.starts(with: ch.unicodeScalars)`).
   - `startCgEventTyping` (`finish()`) did not reset `pauseRequested = false`.

---

## 2. Fixes Implemented

| File | Change | Purpose |
|---|---|---|
| `macos/CGEventKeyboard.swift` | Added `axInitialPrefix`, pre-write `before != axExpectedValue` (`Failure.unconfirmed`) check, and `verifyFinalDocument(_ expectedPayload: String)`. | Guarantees continuous AX document integrity before every keystroke and exact `axInitialPrefix + expectedPayload` equality at completion. |
| `macos/main.swift` | Switched `cgeventKey` check to `pending.unicodeScalars.starts(with: ch.unicodeScalars)` and added `cgeventVerifyFinal` bridge handler. | Ensures multi-scalar safety and exposes native `verifyFinalDocument` over the TypeX bridge. |
| `src/modes/external/macos/bridge.ts` | Added `cgeventVerifyFinal` command and `matched?` / `observedTail?` response fields. | Typed bridge support for final-document equality check. |
| `src/modes/cgevent/connection.ts`, `src/modes/cgevent/macos/adapter.ts`, `src/hooks/useCgEvent.ts` | Added `verifyFinal(expectedText, signal)` across controller connection and macOS adapter. | Connects UI/engine lifecycle cleanly to native AX final verification. |
| `src/engine/cgevent.ts` | Added `CgEventFinalReceipt`, `finalizeCompletion()` check calling `driver.verifyFinal?`, and `pauseRequested = false` in `finish()`. | Fails completion whenever `observedTail !== text` instead of trusting cumulative per-key counts. |
| `tests/cgevent.test.ts` | Added `onVerifyFinal` test hook and 2 new regression tests. | Verifies detection of unexpected trailing `'x'` (`7/7` per-key reads notwithstanding) and guarantees zero events after completion or stop. |

All unrelated TypeX modes (`Native Benchmark`, `External Paced`, `External Bulk`, `Human Mode`, `Live OCR`) and `experiments/cgevent/` were left untouched. `featureFlags.cgeventEngineEnabled` remains `false`.

---

## 3. Audit Notes & Behavioral Findings

- **Required Assertions Audited:**
  - Requested count `==` dispatched count `==` verified count when AX readback is available.
  - Pre-write continuity guard + `verifyFinalDocument` reject mid-run edits or unexpected trailing characters (`Abcx`).
  - `releaseModifiers()` runs on Shift key-up, transport errors, `releaseSession()`, and focus/abort teardown.
  - After completion or `stop()`, `status` transitions immediately and `clearScheduled()` bumps generation + cancels timers + aborts signals so zero extra keystrokes occur.
- **Interval Watchdog Timing Observation:**
  In `macos/CGEventKeyboard.swift` (`dispatchChar`), the overspeed check (`nowNs - lastKeyDownNs < minIntervalMs`) executes before `readCurrentAxValue()`, whereas `lastKeyDownNs` is recorded right before `down.post(...)` (after `beforeAx` readback and optional Shift press). Consequently, callers scheduling from *before* `dispatchChar` returns rather than *after* confirmation must account for AX IPC latency (~5–20 ms) so legitimate 40 WPM runs do not falsely trip the `300.0 ms` floor. `startCgEventTyping` and the v2 live test schedule post-completion intervals safely above the floor (`334.83–369.13 ms` observed).

---

## 4. Verification & Regression Results

### Automated Checks (Mocked Driver & Unit Suite)
All executed **after** the final edits:

| Command | Result | Scope / Evidence |
|---|---|---|
| `npm test` | **PASS (79/79 tests, 0 failed, 0 skipped)** | Full unit test suite including `tests/cgevent.test.ts` (Phase 1 + both Phase 1.1 regression tests), scheduler, external paced, bulk, human calibration, and Live OCR suites. |
| `npx tsc --noEmit` | **PASS** | Strict TypeScript type-check across all source and test modules. |
| `npm run build` | **PASS** | Production Vite bundle (`2331 modules transformed`, built cleanly). |
| `bash macos/build.sh` | **PASS** | Compiled and ad-hoc signed `TypeX Test Pad.app` and `TypeX.app`. |
| `./build/TypeX.app/Contents/MacOS/TypeX --smoke` | **PASS** | Native Accessibility permissions verified (`"granted": true`), bridge initialization OK. |

### Live Native Integration (`TypeX Test Pad.app`, Empty Document Reset)
Executed via compiled Swift harness `prod_cgevent_driver_test_v2.swift` linked directly against production `macos/Accessibility.swift` and `macos/CGEventKeyboard.swift`:

1. **Trial 1 — Clean Empty-Document Delivery (`"Abc! 12"`):**
   - `preDocument`: `""` (explicitly reset and verified empty before pinning)
   - `requestedCount`: `7`
   - `dispatchedCount`: `7`
   - `verifiedCount`: `7` (`ax-readback`)
   - `verifyFinalMatched`: `true` (`ax-readback`)
   - `verifyFinalObservedTail`: `"Abc! 12"`
   - `postDocument`: `"Abc! 12"`
   - `exactEquality`: `true` (zero trailing `'x'`)
   - Observed dispatch interval range: `334.83 ms – 369.13 ms` (`>= 300.0 ms` ceiling)
2. **Trial 2 — Unexpected Trailing Character Tamper Test (`"Abc"` + injected `'x'` → `"Abcx"`):**
   - `verifyFinalDocument("Abc")` returned `matched: false`, `observedTail: "Abcx"`
   - Subsequent `dispatchChar("d")` aborted with `Failure.unconfirmed`
3. **Trial 3 — Isolated Speed Governor Check (`< 300.0 ms`):**
   - Dispatched `"x"`, immediate `"y"` blocked with `Failure.unauthorized`; `postDocument: "x"`
4. **Trial 4 — Isolated Focus-Loss Check (`Finder` activated mid-run):**
   - Dispatched `"k"`, switched frontmost app to `com.apple.finder`, attempted `"m"` → aborted with `Failure.focus`; `postDocument: "k"` and modifiers released cleanly.

---

## 5. Final Verdict

- **Phase 1.1 Status:** **PASS (Local Correctness & Exact Equality Restored)**
- The Phase 1 trailing `'x'` discrepancy is conclusively traced to un-reset inline overspeed testing in the temporary harness, and production delivery now enforces continuous AX pre-write checks plus `verifyFinal` full-document equality so unexpected trailing characters can no longer be masked by per-character counts.
- `featureFlags.cgeventEngineEnabled` remains disabled (`false`), and Arena production certification remains paused pending explicit next-phase authorization.
