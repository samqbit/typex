# TypeX Phase 1.2.4 — Single Arena Smoke Test Report

**Date:** 2026-12-16  
**Target:** Tensor Typing Contest Arena (`https://tensor-typing.98-70-53-61.sslip.io/contest`)  
**Verdict:** **`PASS`** *(Exactly 1 controlled smoke test executed at 30 WPM for 20 characters using the Phase 1.2.2 safety-corrected harness; all 12 pass criteria satisfied; reloaded before timer expiry with attempt count and best leaderboard score preserved.)*  
**Production Flag:** `featureFlags.cgeventEngineEnabled = false` (`src/settings/config.ts`, line 11)

---

## 1. Preflight Verification Evidence (All 8 Conditions Satisfied Before Dispatch)

| # | Preflight Condition | Measured Evidence | Result |
|---:|---|---|---|
| 1 | Chrome is frontmost application | `NSWorkspace.shared.frontmostApplication` = `com.google.Chrome` (`PID 4786`) across `5/5` samples (`120 ms` apart) | **PASS** |
| 2 | Active URL is `/contest` | `https://tensor-typing.98-70-53-61.sslip.io/contest` (`"Tensor School Typing Championship"`) | **PASS** |
| 3 | Arena typing input is focused | `axFocused == true`, `frontmostValidationResult == "ok"` across `5/5` samples | **PASS** |
| 4 | Same approved editable `AXTextArea` identity | Role `AXTextArea`, title/desc `"Type the contest passage"`, subrole `""`, `CFHash: 1802468849` (`CFEqual` stable `5/5`) | **PASS** |
| 5 | `kAXValueAttribute` available & settable | `axValuePresent == true`, `axValueSettable == true` (`5/5` samples) | **PASS** |
| 6 | Fresh session, empty input & passage prefix verified | `axChars == 0`, `axValue == ""`, `0 / 486`, `TIME LEFT 00:54`, passage prefix `PREFIX20=[Machine learning mod]` | **PASS** |
| 7 | Production feature flag remains `false` | `featureFlags.cgeventEngineEnabled = false` (`src/settings/config.ts`, line 11) | **PASS** |
| 8 | Binary matches Phase 1.2.2 audited source | `build/experiments/arena_experiment` (`394,096` bytes, `Dec 16 02:28:31`) built after `experiments/cgevent/arena_experiment.swift` (`55,198` bytes, `Dec 16 02:27:51`) | **PASS** |

---

## 2. Requested Text, Dispatched Text & Pass Criteria Verification

- **Requested & Verified Prefix Passage (20 characters):** `"Machine learning mod"`
- **Configuration:** `--wpm 30`, `--arena-authorized`, `--read-ax`, `--require-title "tensor school typing championship"`, `--forbid-title "leaderboard"`, scheduled interval `404.0 ms` (`29.70 WPM`), hard ceiling `40 WPM` (`300.0 ms` floor).
- **Abort Reason:** None (`stopReason: "completed"`).

### All 12 Pass Criteria Checklist
1. `20` characters requested: **PASS** (`attemptedChars: 20`)
2. `20` character key-down attempts: **PASS** (`charDownPostInvoked: 20`)
3. `20` character key-up attempts: **PASS** (`charUpPostInvoked: 20`)
4. Final AX text delta matches `"Machine learning mod"`: **PASS** (`axObservedDelta: "Machine learning mod"`, `axObservedCharCount: 20`, `axDeltaMatchedDispatched: true`)
5. Arena registers all `20` characters: **PASS** (`20 / 486`, `PROGRESS 4%`)
6. Zero mistypes: **PASS** (`0 mistypes`, `0 corrected`, `ACCURACY 100%`)
7. Zero anti-paste warnings: **PASS** (`warningsOrStatus: ["Click to focus • Input is auto-locked at "]`, zero paste/bot warnings)
8. Every measured character interval `>= 300 ms`: **PASS** (`min: 405.20 ms`, `mean: 406.09 ms`, `max: 407.65 ms`)
9. Rolling cadence `<= 40 WPM`: **PASS** (`rollingWindowWpm: 29.56`, `peakRollingWindowWpm: 29.57`, `cumulativeDispatchRateWpm: 29.37`, `peakCumulativeDispatchRateWpm: 29.43`)
10. Zero new character key-down attempts after abort: **PASS** (`postAbortCharKeyDownAttempts: 0`, `postAbortEventSequence: []`)
11. No modifier cleanup construction failures: **PASS** (`modifierNormalConstructionFailures: 0`, `modifierCleanupConstructionFailures: 0`, `modifierPossiblyHeldAfterExit: false`)
12. No unexpected trailing or duplicate characters: **PASS** (`axChars: 20`, `axValue == "Machine learning mod"`)

*(Explicit caveat preserved: `postAcknowledgedByTarget: false` and `modifierReleaseAcknowledged: false` — target acceptance is verified via Chrome `AXTextArea` readback and Arena counters rather than `CGEvent.post()` return value.)*

---

## 3. Per-Character Timing Measurements (`monotonic_dispatch_call_boundary_not_physical_keyboard`)

- **Character Key-Down Dispatch Timestamps (ms):**
  `[56337270.11, 56337677.00, 56338083.02, 56338488.73, 56338894.73, 56339301.82, 56339709.47, 56340114.85, 56340521.24, 56340927.26, 56341332.47, 56341738.02, 56342144.32, 56342549.85, 56342955.89, 56343361.76, 56343767.41, 56344173.48, 56344579.24, 56344985.80]`
- **Inter-Character Intervals (19 deltas, ms):**
  `[406.88, 406.03, 405.71, 405.99, 407.09, 407.65, 405.38, 406.39, 406.03, 405.20, 405.55, 406.30, 405.54, 406.04, 405.87, 405.64, 406.07, 405.76, 406.56]`
  - **Min / Mean / Max:** `405.20 ms` / `406.09 ms` / `407.65 ms` (scheduled target: `404.00 ms`, active elapsed: `8170.58 ms`)
- **Modifier Dispatch Timestamps (ms, separated for `'M'` at index `0`):**
  `[56337239.81 (shiftDown), 56337288.97 (shiftUp)]`

---

## 4. AX Readback, Arena Registration & Event Accounting Telemetry

### Arena UI Telemetry (`read_arena_stats`)
- **Before Smoke Test:** `axChars: 0`, `axFocused: true`, `axValue: ""`, `TIME LEFT 00:54`, `LIVE WPM 0`, `ACCURACY 100%`, `PROGRESS 0%`, `0 / 486`, `0 mistypes`.
- **Immediately After Smoke Test:** `axChars: 20`, `axFocused: true`, `axValue: "Machine learning mod"`, `TIME LEFT 00:44`, `LIVE WPM 5`, `Raw 5 WPM`, `ACCURACY 100%`, `PROGRESS 4%`, **`20 / 486`**, `0 mistypes`, `0 corrected`. *(Note: Arena `LIVE WPM` / `Raw WPM` = `5` reflects ~36s elapsed since the user started the 90s timer before typing `"read"`.)*

### Event Accounting & Cleanup Telemetry
- `charEventObjectsCreated`: `40` (`charEventObjectsFailed: 0`)
- `charDownPostInvoked`: `20` / `charUpPostInvoked`: `20` / `completedCharacters`: `20`
- `modifierEventObjectsCreated`: `2` (`modifierNormalConstructionFailures: 0`)
- `modifierDownPostInvoked`: `1` / `modifierUpPostInvoked`: `1`
- `modifierCleanupAttempted`: `0` / `modifierCleanupObjectsCreated`: `0` / `modifierCleanupConstructionFailures`: `0` / `modifierCleanupPostInvoked`: `0`
- `modifierPossiblyHeldAfterExit`: `false` / `modifierReleaseAcknowledged`: `false`
- `postAbortCharKeyDownAttempts`: `0` / `postAbortCharUpCleanupAttempts`: `0` / `postAbortModifierCleanupAttempts`: `0` / `postAbortModifierDownAttempts`: `0`
- `focusLostAtIndex`: `null` / `focusLostDuringHoldAtIndex`: `null`

---

## 5. Before / After Attempt Count & Leaderboard State

- **Before Phase 1.2.4:** `Attempts taken: 3 (Unlimited)`, Best score: `36 WPM`.
- **After Reloading Before Countdown Expiry (`00:44` remaining → `Ready?`):** `Attempts taken: 3 (Unlimited)`, Best score preserved at `36 WPM` (no score submitted; zero trials beyond the single smoke test).

---

## 6. Final Verdict

**`PASS`** — Single controlled Phase 1.2.4 smoke test verified cleanly (`20/20` characters dispatched and Arena-registered at `30 WPM`, `100%` accuracy, zero mistypes/warnings, zero attempt/leaderboard mutation). No further phase started.
