# TypeX Phase 1.2.1 — CGEvent Harness Safety Audit Report

**Date:** 2026-12-16  
**Audited Harness:** `experiments/cgevent/arena_experiment.swift`  
**Isolated Test Suite:** `experiments/cgevent/arena_audit_tests.swift`  
**Production Isolation:** `featureFlags.cgeventEngineEnabled = false` (`src/settings/config.ts`); zero modifications to TypeX production typing engines, Live OCR, `src/`, `macos/`, or `tests/`.

---

## 1. Audit Findings by Severity

### High Severity
1. **Stuck Shift Modifier Key on Event Construction Failure or Early Exit (Previous `postKey()`, lines 394–420):**
   - *Defect:* After `shiftDown` was posted (`kVK_Shift` down), returning `false` when `down` or `up` `CGEvent` creation failed left macOS Shift physically held down with no cleanup attempt. Creation failure of `shiftUp` was also silently ignored without diagnostic telemetry.
   - *Fix:* Replaced `postKey()` with structured `defer`-guarded per-character dispatch in `ArenaRunner.execute` (`experiments/cgevent/arena_experiment.swift`, lines 731–858) backed by `KeyboardEventSink`, guaranteeing Shift-up attempt on every exit path (event construction failure, mid-character cancellation, overspeed abort, or focus loss) and explicitly counting `modifierCleanupAttempted`, `modifierCleanupSucceeded`, `modifierCleanupFailures`, and `modifierCleanupErrors`.

2. **Missing Focused UI Element Pinning (Previous `focusedAXSummary()` and Wait/Dispatch Checks, lines 384–392 & 578–606):**
   - *Defect:* Focus verification pinned only frontmost process PID and `kAXFocusedWindowAttribute`, never pinning `kAXFocusedUIElementAttribute` (`CFEqual`). Focus shifting to a different control inside the same window (e.g., Chrome address bar/search box) was not detected. Wait loops checked only PID.
   - *Fix:* Added `FocusSnapshot`, `PinnedFocusTarget`, and `FocusVerificationError` (`experiments/cgevent/arena_experiment.swift`, lines 315–434) pinning `pid`, `bundleId`, `axWindow`, and `axElement` (`CFEqual`) pre-start, throughout wait loops, immediately before Shift/character construction, and post-Shift wait. Abort distinguishes `focus_loss`, `window_focus_loss`, `control_focus_loss`, `focused_control_unavailable`, and `target_terminated`.

### Medium Severity
3. **Misleading `maxMeasuredRollingWpm` Cumulative Formula (Previous `ArenaSpeedGovernor`, lines 121–128):**
   - *Defect:* `projectedWpm` divided cumulative `dispatchedCount + 1` by total active elapsed time (`t = 0 .. now`), mislabeling cumulative throughput as rolling WPM while hiding local bursts after slow stretches.
   - *Fix:* Renamed cumulative telemetry to `cumulativeDispatchRateWpm` / `peakCumulativeDispatchRateWpm` and implemented genuine sliding-window cadence `rollingWindowWpm(atActiveMs:)` over trailing `5_000 ms` active character `keyDown` timestamps (`experiments/cgevent/arena_experiment.swift`, lines 131–199). Enforces `>= 300.0 ms` inter-character floor, `<= 40.0 WPM` rolling cadence, and `<= 40.0 WPM` cumulative rate without catch-up bursts.

4. **Conflated Event-Dispatch Accounting (`dispatchedChars` vs. Creation, Posting & Target Delivery):**
   - *Defect:* Reported only a single `dispatchedChars` integer, conflating `CGEvent` construction, `CGEvent.post()` invocation, and observed target text insertion.
   - *Fix:* Added explicit `DispatchAccounting` (`experiments/cgevent/arena_experiment.swift`, lines 479–496) separating `charEventObjectsCreated`, `charEventObjectsFailed`, `charDownPostAttempts`, `charUpPostAttempts`, `completedCharacters`, modifier counters, `postAbortEventsCount`, `deliverySemantics: "unacknowledged_cgevent_post"`, `postAcknowledgedByTarget: false`, and `axReadbackSupported` / `axDeltaMatchedDispatched` / `axObservedDelta`.

5. **Unseparated Monotonic Boundary Timing & Modifier Delay Coupling:**
   - *Defect:* `authorizeAndRecordDispatch()` previously ran before `postKey()` (`holdMs` + Shift delays), rather than measuring the exact monotonic `keyDown` dispatch boundary separately from modifier events.
   - *Fix:* Captured monotonic `clock.nowMs()` (`DispatchTime.now().uptimeNanoseconds / 1_000_000.0`) right at each character `keyDown` call boundary (`characterDispatchTimestampsMs`, lines 794–805) and recorded `shiftDown`/`shiftUp` boundaries separately (`modifierDispatchTimestampsMs`), computing `characterIntervalsMs` strictly from key-down-to-key-down deltas with `timingSource: "monotonic_dispatch_call_boundary_not_physical_keyboard"`.

---

## 2. Exact Files and Lines Changed

| File | Scope | Description |
|---|---|---|
| `experiments/cgevent/arena_experiment.swift` | Lines `1–1152` *(refactored audit target)* | Added `ClockSource`/`MonotonicClock`, separated `rollingWindowWpm` vs `cumulativeDispatchRateWpm`, `FocusSnapshot`/`PinnedFocusTarget`/`FocusInspector`, `KeyboardEventSink`/`LiveCGEventSink`, `DispatchAccounting`, `defer`-guarded cleanup in `ArenaRunner`, and `#if !TESTING` entry wrapper. |
| `experiments/cgevent/arena_audit_tests.swift` | Lines `1–453` *(new isolated test file)* | Added 10 deterministic isolated tests covering rolling-window WPM, cumulative vs rolling distinction, same-window control focus switch, app focus loss, Shift-down + event-construction failure cleanup (and `shiftUp` failure tracking), mid-hold cancellation of shifted char, zero events after abort, no post-pause catch-up burst, 40 WPM jitter enforcement, and exact/mismatch AX delivery equality. |
| `experiments/cgevent/PHASE_1_2_1_AUDIT_REPORT.md` | New report | Documents Phase 1.2.1 findings, fixes, test results, limitations, and safety assessment. |

---

## 3. Verification Results

### A. Isolated Deterministic Audit Tests (`build/experiments/arena_audit_tests`)
Command: `swiftc -DTESTING -swift-version 5 -parse-as-library -target "$(uname -m)-apple-macosx13.0" experiments/cgevent/arena_experiment.swift experiments/cgevent/arena_audit_tests.swift -o build/experiments/arena_audit_tests && ./build/experiments/arena_audit_tests`

- **`10 / 10` passed (`0` failed):**
  1. `rolling_window_wpm_calculation` — PASS
  2. `cumulative_vs_rolling_distinction` — PASS
  3. `same_window_control_focus_change` — PASS (`stopReason == "control_focus_loss"`, `2/5` chars)
  4. `app_focus_loss` — PASS (`stopReason == "focus_loss"`, `3/6` chars)
  5. `shift_down_followed_by_event_construction_failure` — PASS (`shiftUp` cleanup runs via `defer`; `shiftUp == nil` records `modifierCleanupFailures == 1`)
  6. `cancellation_during_shifted_character` — PASS (`[.shiftDown, .keyDown, .keyUp, .shiftUp]`, `0` subsequent events)
  7. `no_events_after_abort` — PASS (`postAbortEventsCount == 0`, exit code `5`)
  8. `no_catchup_burst_after_pause_resume` — PASS (`minMeasuredIntervalMs >= 300.0 ms`, `peakRollingWindowWpm <= 40.0`)
  9. `hard_40_wpm_ceiling_under_jitter` — PASS (`40.1 WPM` / unapproved `35 WPM` rejected upfront; `294 ms` jitter aborts via `overspeedViolation`)
  10. `exact_delivery_and_final_text_equality` — PASS (exact match passes; dropped character fails `ok == false`)

### B. Live Local Validation (`TypeX Test Pad.app` Only — Zero Arena Runs)
Command: `arena_experiment` compiled standalone (`swiftc -swift-version 5 -parse-as-library ...`) against reset empty `TypeX Test Pad.app`:
1. **Mixed shifted/punctuation/digit delivery (`"Abc! 12"` @ `40 WPM`):**
   - `ok: true`, `attemptedChars: 7`, `completedCharacters: 7`, `charEventObjectsCreated: 14`, `charDownPostAttempts: 7`, `charUpPostAttempts: 7`, `modifierCleanupAttempted: 2`, `modifierCleanupSucceeded: 2`, `modifierCleanupFailures: 0`
   - `axObservedDelta: "Abc! 12"` (`axDeltaMatchedDispatched: true`)
   - `characterIntervalsMs`: `304.93 – 307.54 ms` (`mean: 305.75 ms`), `peakRollingWindowWpm: 39.34`, `peakCumulativeDispatchRateWpm: 38.49`, `postAcknowledgedByTarget: false`
2. **Pause/Resume (`"Pause, Ok!"` @ `40 WPM`, `--simulate-pause-at 3 --pause-ms 600`):**
   - `ok: true`, `pauseEvents: 1`, `axObservedDelta: "Pause, Ok!"` (`axDeltaMatchedDispatched: true`)
   - `minMeasuredIntervalMs: 305.58 ms`, `maxMeasuredIntervalMs: 308.21 ms`, `peakRollingWindowWpm: 39.25` (zero catch-up burst)
3. **Focus Loss (`"FocusTest"` @ `40 WPM`, `--simulate-focus-loss-at 3`):**
   - `stopReason: "focus_loss"`, `focusLostAtIndex: 3`, `completedCharacters: 3`, `modifierCleanupSucceeded: 1`, `modifierCleanupFailures: 0`, `postAbortEventsCount: 0`

### C. Production Suite Regression Check
- `npm test`: **79 / 79 tests passed** (`0` failed, `0` skipped)
- `npx tsc --noEmit`: **PASS**
- `src/settings/config.ts`: `featureFlags.cgeventEngineEnabled = false` verified unchanged (`git diff --stat src/ macos/ tests/` confirmed zero new changes to production files).

---

## 4. Remaining Limitations

1. **Unavoidable WindowServer Focus TOCTOU Race:** `CGEvent.post(tap: .cghidEventTap)` dispatches asynchronously to macOS WindowServer; if OS focus changes in the microsecond window between the final `CFEqual` AX check (`arena_experiment.swift`, line 725) and `eventSink.postEvent(downEv, ...)` (line 805), macOS routes that single keystroke to the newly focused window before the next check aborts.
2. **Unacknowledged Fire-and-Forget Posting:** `CGEvent.post()` returns `Void`; confirmation relies solely on read-only `kAXValueAttribute` observation where supported (`axReadbackSupported`).
3. **US ANSI Layout & ASCII Keymap:** `ansiKeyMap` assumes `com.apple.keylayout.ABC` and ASCII characters; non-US keyboard layouts and non-ASCII Unicode remain unsupported.
4. **Full 90-Second Arena End-of-Contest Submission Untested:** No new Arena sessions were run during this audit, and full `00:00` timer score submission remains uncertified.

---

## 5. Safety Verdict

**SAFE FOR ANOTHER ISOLATED CONTROLLED TEST ONLY** (under explicit user target authorization, foreground observation, `<= 40 WPM` / `>= 300.0 ms` floor, and `featureFlags.cgeventEngineEnabled = false`). **Not** ready for production enablement or unattended/competitive Arena certification.
