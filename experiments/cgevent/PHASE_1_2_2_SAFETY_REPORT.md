# TypeX Phase 1.2.2 — Final CGEvent Safety Corrections Report

**Date:** 2026-12-16  
**Audited Harness:** `experiments/cgevent/arena_experiment.swift` (lines `1–1270`)  
**Isolated Test Suite:** `experiments/cgevent/arena_audit_tests.swift` (lines `1–593`)  
**Production Isolation:** `featureFlags.cgeventEngineEnabled = false` (`src/settings/config.ts`); zero modifications to TypeX production typing engines, Live OCR, production UI, `src/`, `macos/`, or `tests/`.

---

## 1. Findings Resolved & Remaining

### Resolved Defects
1. **Shift Cleanup State Bug (`shiftHeld` Cleared on Normal-Path Construction Failure):**
   - Previously, `shiftHeld = false` ran even when normal-path `createEvent(.shiftUp)` returned `nil`, preventing `defer` retry cleanup and allowing subsequent iterations to proceed while Shift could still be held.
   - **Fix (`arena_experiment.swift`, lines 834–850, 931–950):** `shiftHeld` now remains `true` until `.shiftUp` is both constructed and post-invoked; normal-path `.shiftUp` failure increments `modifierNormalConstructionFailures`, calls `markAbort("modifier_cleanup_failed")`, breaks immediately, and triggers the outer `defer` retry (`modifierCleanupAttempted`). If retry also fails, `modifierPossiblyHeldAfterExit` stays `true` and both errors are recorded in `modifierCleanupErrors`.

2. **Misleading Cleanup Completion Terminology (`modifierCleanupSucceeded`):**
   - Previously named `modifierCleanupSucceeded`, implying confirmed OS-level modifier release despite `CGEvent.post()` returning `Void`.
   - **Fix (`arena_experiment.swift`, lines 546–551, 1036–1044):** Renamed to `modifierCleanupPostInvoked`, separated normal vs. cleanup construction/failure counters (`modifierEventObjectsCreated`, `modifierNormalConstructionFailures`, `modifierCleanupObjectsCreated`, `modifierCleanupConstructionFailures`, `modifierCleanupAttempted`, `modifierCleanupPostInvoked`), and added explicit `modifierReleaseAcknowledged: false` + `modifierReleaseNote`.

3. **Unvalidated Target Control Type & Editability:**
   - Previously pinned any focused `AXUIElement` regardless of role/editability (even buttons or address bars).
   - **Fix (`arena_experiment.swift`, lines 315–476):** Added `PinnedFocusTarget.validateEditableTarget(_:)` requiring `AXTextArea` or `AXTextField`, rejecting `AXSearchField` and address/search/omnibox metadata hints, requiring `axValue != nil` and `AXUIElementIsAttributeSettable(..., kAXValueAttribute) == true` (`isValueSettable == true`), and failing closed pre-dispatch (`unapproved_focused_control`, `disallowed_browser_control`, `non_editable_focused_control`). Added periodic hold-interval focus checks (`lines 906–925`) tracking `focusLostDuringHoldAtIndex`.

4. **Hardcoded `postAbortEventsCount = 0` Replaced by Live Post-Abort Instrumentation:**
   - Removed the constant `postAbortEventsCount = 0`.
   - **Fix (`arena_experiment.swift`, lines 717–747):** Routed all `eventSink.postEvent` invocations through `invokePost(_:kind:keyCode:isCleanup:)` guarded by `abortTriggered`, separating `postAbortCharKeyDownAttempts` (must always be `0`), `postAbortCharUpCleanupAttempts`, `postAbortModifierDownAttempts`, `postAbortModifierCleanupAttempts`, and `postAbortEventSequence` (recording kind, keyCode, monotonic timestamp, and `"cleanup"` vs `"unexpected_new_input"`).

---

## 2. Exact Files & Line Ranges Changed

| File | Changed / Added Lines | Summary |
|---|---|---|
| `experiments/cgevent/arena_experiment.swift` | Lines `315–476`, `534–558`, `710–1065` *(total 1270 lines)* | Editable-control AX validation (`validateEditableTarget`, `isAXAttributeSettable`), hold-interval focus rechecks, `shiftHeld` state-preserving retry, renamed cleanup telemetry (`modifierCleanupPostInvoked`, `modifierPossiblyHeldAfterExit`, `modifierReleaseAcknowledged: false`), and live `invokePost` post-abort instrumentation. |
| `experiments/cgevent/arena_audit_tests.swift` | Lines `1–593` | Updated existing 10 tests for new telemetry/control fields and added 5 new failure-injection & focus-validation tests (15 tests total). |
| `experiments/cgevent/PHASE_1_2_2_SAFETY_REPORT.md` | New deliverable report | Records Phase 1.2.2 fixes, test results, failure-case event sequence evidence, limitations, and eligibility decision. |

---

## 3. Test Results

### A. Isolated Deterministic Audit Suite (`build/experiments/arena_audit_tests`)
Command: `swiftc -DTESTING -swift-version 5 -parse-as-library -target "$(uname -m)-apple-macosx13.0" experiments/cgevent/arena_experiment.swift experiments/cgevent/arena_audit_tests.swift -o build/experiments/arena_audit_tests && ./build/experiments/arena_audit_tests`

- **`15 / 15` passed (`0` failed):**
  1. `rolling_window_wpm_calculation` — PASS
  2. `cumulative_vs_rolling_distinction` — PASS
  3. `same_window_control_focus_change` — PASS
  4. `app_focus_loss` — PASS
  5. `shift_down_followed_by_event_construction_failure` — PASS
  6. `cancellation_during_shifted_character` — PASS
  7. `no_events_after_abort` — PASS
  8. `no_catchup_burst_after_pause_resume` — PASS
  9. `hard_40_wpm_ceiling_under_jitter` — PASS
  10. `exact_delivery_and_final_text_equality` — PASS
  11. `shift_up_failure_after_completed_shifted_char` — PASS
  12. `shift_up_failure_during_cancellation` — PASS
  13. `repeated_shift_up_cleanup_failure` — PASS
  14. `initial_focus_validation_matrix` — PASS (`AXTextArea` allowed; `AXButton` → `unapproved_focused_control`, non-editable `AXTextField` → `non_editable_focused_control`, browser address bar → `disallowed_browser_control`)
  15. `focus_loss_during_character_hold` — PASS

### B. Live Local Validation (`TypeX Test Pad.app` & Non-Editable Finder Guard — Zero Arena Runs)
1. **Test Pad `"Abc! 12"` (`40 WPM`, `--authorize-speed 40 --read-ax`):**
   - `ok: true`, `stopReason: "completed"`, `attemptedChars: 7`, `completedCharacters: 7`
   - `charEventObjectsCreated: 14`, `charDownPostInvoked: 7`, `charUpPostInvoked: 7`, `modifierEventObjectsCreated: 4`, `modifierDownPostInvoked: 2`, `modifierUpPostInvoked: 2`, `modifierCleanupAttempted: 0`, `modifierPossiblyHeldAfterExit: false`
   - `axObservedDelta: "Abc! 12"` (`axDeltaMatchedDispatched: true`)
   - `characterIntervalsMs`: `[306.07, 309.87, 308.83, 306.21, 306.19, 306.55]` (`mean: 307.29 ms`, `peakRollingWindowWpm: 39.21`)
   - `postAbortCharKeyDownAttempts: 0`, `postAcknowledgedByTarget: false`, `modifierReleaseAcknowledged: false`
2. **Test Pad Pause/Resume (`"Pause, Ok!"`, `--simulate-pause-at 3 --pause-ms 600`):**
   - `ok: true`, `pauseEvents: 1`, `axObservedDelta: "Pause, Ok!"` (`axDeltaMatchedDispatched: true`), `minMeasuredIntervalMs: 305.45 ms`, `peakRollingWindowWpm: 39.16`
3. **Test Pad Focus Loss (`"FocusTest"`, `--simulate-focus-loss-at 3`):**
   - `ok: false`, `stopReason: "focus_loss"`, `focusLostAtIndex: 3`, `completedCharacters: 3`, `postAbortCharKeyDownAttempts: 0`
4. **Live Non-Editable Target Rejection (`com.apple.finder`):**
   - Exited `1` pre-dispatch with `{"error": "unapproved_focused_control", "ok": false, "windowTitle": ""}`, zero events created/posted.

### C. Production Regression Check
- `npm test`: **79 / 79 tests passed** (`0` failed, `0` skipped)
- `npx tsc --noEmit`: **PASS**
- Feature flag check: `featureFlags.cgeventEngineEnabled = false` preserved.

---

## 4. Actual Event Sequence Evidence for Failure Cases

Verified by `arena_audit_tests.swift` inspecting `MockKeyboardEventSink.postedLog`, monotonic timestamps, and `postAbortEventSequence`:

- **Shift-up construction failure after completed `'A'` (`testShiftUpFailureAfterCompletedShiftedChar`):**
  - Posted sequence: `[.shiftDown, .keyDown, .keyUp, .shiftUp]` (`'B'` never starts).
  - Telemetry: `completedCharacters = 1`, `modifierNormalConstructionFailures = 1`, `modifierCleanupAttempted = 1`, `modifierCleanupObjectsCreated = 1`, `modifierCleanupPostInvoked = 1`, `modifierCleanupConstructionFailures = 0`, `modifierPossiblyHeldAfterExit = false`, `postAbortCharKeyDownAttempts = 0`, `postAbortModifierCleanupAttempts = 1`, `stopReason = "modifier_cleanup_failed"`.
- **Shift-up failure during cancellation (`testShiftUpFailureDuringCancellation`) & repeated cleanup failure (`testRepeatedShiftUpCleanupFailure`):**
  - Posted sequence: `[.shiftDown, .keyDown, .keyUp]` (cancel) / `[.shiftDown, .keyDown, .keyUp]` (repeated normal+cleanup failure).
  - Telemetry confirms `modifierCleanupAttempted = 1`, `modifierCleanupConstructionFailures = 1`, `modifierCleanupPostInvoked = 0`, `modifierPossiblyHeldAfterExit = true` (explicitly warning Shift may remain held), `modifierCleanupErrors.count == 2` on repeated failure.
- **Cancellation or focus loss during hold of shifted `'A'` (`testCancellationDuringShiftedCharacter`, `testFocusLossDuringCharacterHold`):**
  - Posted sequence: `[.shiftDown, .keyDown, .keyUp, .shiftUp]` with non-decreasing monotonic timestamps.
  - `postAbortCharKeyDownAttempts = 0` (no new character key-down initiated after abort), `postAbortCharUpCleanupAttempts = 1` (`kind: "keyUp"`, `classification: "cleanup"`), `postAbortModifierCleanupAttempts = 1` (`kind: "shiftUp"`, `classification: "cleanup"`), `focusLostDuringHoldAtIndex = 0` on hold-time focus loss.
- **Button / non-editable / browser address bar focus (`testInitialFocusValidationMatrix`):**
  - `createdLog.count == 0`, `postedLog.count == 0`, aborted pre-dispatch with `unapproved_focused_control`, `non_editable_focused_control`, or `disallowed_browser_control`.

---

## 5. Remaining Limitations & Eligibility Decision

### Remaining Limitations
1. **Unavoidable WindowServer Focus Race:** Focus switching in the microsecond window between final AX `CFEqual` validation and `CGEvent.post()` cannot be eliminated at the application layer.
2. **Unacknowledged OS Dispatch:** `CGEvent.post()` provides zero kernel/target delivery or modifier-release acknowledgement (`postAcknowledgedByTarget: false`, `modifierReleaseAcknowledged: false`).
3. **US ANSI & `AXValue`-Settable Requirement:** `ansiKeyMap` supports US `ABC` ASCII characters only, and `validateEditableTarget` assumes the target input exposes readable and settable `kAXValueAttribute` (targets that hide `kAXValueAttribute` or report it non-settable will fail closed).
4. **End-of-Contest Submission Unverified:** Full 90-second Arena completion/score submission remains intentionally untested.

### Decision
**Eligible for another isolated controlled test** *(at `<= 40 WPM`, `>= 300.0 ms` floor, with explicit user target authorization and `featureFlags.cgeventEngineEnabled = false`)*. Not certified for production integration or unattended Arena submission.
