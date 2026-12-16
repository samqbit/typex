# Tensor Typing Playground — CGEvent Compatibility Validation Report

**Date:** 2026-12-15  
**Experiment Location:** `experiments/cgevent/`  
**Verdict:** **`COMPATIBLE`** *(Verified on non-competitive Tensor Typing Playground in Google Chrome under explicit user authorization: 130/130 CGEvent characters accepted across 3 controlled trials with 100% Accuracy, 0 Mistypes, and 0 rejection warnings.)*

---

## 1. Environment

- **Host OS:** macOS `27.2.1` (Build `26B131`, `arm64`)
- **Compiler / Toolchain:** Apple Swift `6.4.4`, target `arm64-apple-macosx13.0`
- **Active Keyboard Input Source:** `com.apple.keylayout.ABC` (`ABC`, US QWERTY-compatible layout)
- **Google Chrome:** `159.0.8154.59` (`com.google.Chrome`, existing default user profile `SAMARTH KOLHE`)
- **Chrome Remote Debugging / Security Flags:** Remote debugging disabled (`DevToolsActivePort` absent); zero security settings or browser flags altered.
- **Production Code Integrity:** Zero modifications to `src/`, `macos/`, or `tests/` (`npm test`: `71/71` tests passing prior to experiment, untouched throughout).

---

## 2. Target Identity Verification

Verified via AppleScript tab URL/title check and macOS Accessibility (`AXUIElement`) read-only inspection immediately prior to and during every trial:

- **URL:** `https://tensor-typing.98-70-53-61.sslip.io/playground`
- **Window Title:** `Typing Playground | Tensor School - Google Chrome – SAMARTH KOLHE`
- **Page Heading & Scope Notice:** `Typing Playground` — *"Practice at your own pace. Your scores stay off the leaderboard."* (`Always open`)
- **Input Element:** `AXTextArea` (`title="Type the practice text"`, `desc="Type the practice text"`, `focused=true`, `enabled=true`)
- **Safety Enforcement:** `cgevent_experiment` enforced `--require-title "typing playground"` and `--forbid-title "arena,contest,leaderboard"` plus per-character frontmost-PID and window-identity checks.

---

## 3. Physical-Keyboard Baseline (Manual User Input)

Observed directly via Chrome Accessibility (`AXStaticText`) immediately after the user completed a manual physical-keyboard practice run in the same Playground tab:

| Metric | Observed Value |
|---|---|
| Completion State | `Practice complete` |
| Characters Accepted | `65` correct characters (`1` correction) |
| Elapsed | `00:24` |
| Target-Reported WPM | `32` |
| Target-Reported Accuracy | `98.5%` |
| Target-Reported Mistypes | `1` |
| Paste / Anti-Automation Warning | None |

---

## 4. Permission Status

- `CGPreflightPostEventAccess()`: **`true`**
- `AXIsProcessTrusted()`: **`true`**
- Active macOS keyboard layout: `com.apple.keylayout.ABC` (exact match for `ansiKeyMap` US ANSI keycodes).

---

## 5. Controlled CGEvent Trial Results (Trials 1–3)

All three trials ran sequentially using the isolated `build/experiments/cgevent_experiment` binary with identical configuration (`CGEventSource(.hidSystemState)`, hardware `CGKeyCode` key-down/key-up pairs, `--interval-ms 110`, `--hold-ms 16`, `--read-ax`, explicit user authorization, reset cleanly via Playground's `Practice again` button between runs).

| Metric | Trial 1 | Trial 2 | Trial 3 |
|---|---|---|---|
| **Test Passage (Playground Prompt Prefix)** | `"music silver short number clean learn bring"` | `"window summer read search jacket piece forest"` | `"fast grow quiet each solve wave just bring"` |
| **Characters Requested / Dispatched** | `43` / `43` | `45` / `45` | `42` / `42` |
| **Characters Accepted (`AXTextArea` Readback)** | `43` (`exact match`) | `45` (`exact match`) | `42` (`exact match`) |
| **Characters Accepted (`Practice complete` Card)** | `43 correct characters · 0 corrections` | `45 correct characters · 0 corrections` | `42 correct characters · 0 corrections` |
| **Rejected / Missing / Duplicate / Incorrect** | `0` / `0` / `0` / `0` | `0` / `0` / `0` / `0` | `0` / `0` / `0` / `0` |
| **Target Live Metrics (Immediately Post-Dispatch)** | `WPM: 103`, `Acc: 100%`, `Mistypes: 0`, `Elapsed: 00:05` | `WPM: 108`, `Acc: 100%`, `Mistypes: 0`, `Elapsed: 00:05` | `WPM: 101`, `Acc: 100%`, `Mistypes: 0`, `Elapsed: 00:05` |
| **Target Finish Card Metrics (`Practice complete`)** | `WPM: 31` *(11s idle before clicking Finish)*, `Elapsed: 00:16`, `Acc: 100%` | `WPM: 92` *(`Finish` clicked ~0.15s post-run)*, `Elapsed: 00:05`, `Acc: 100%` | `WPM: 91` *(`Finish` clicked ~0.15s post-run)*, `Elapsed: 00:05`, `Acc: 100%` |
| **Dispatch WPM / Total Dispatch Time** | `106.61 WPM` / `4840.13 ms` | `106.44 WPM` / `5073.42 ms` | `106.95 WPM` / `4712.27 ms` |
| **Dispatch Interval (Mean / Min / Max)** | `114.81` / `112.66` / `145.19 ms` | `114.86` / `112.89` / `144.05 ms` | `114.46` / `112.54` / `136.14 ms` |
| **Focus-Loss Events** | `0` | `0` | `0` |
| **Paste / Drop / Rejection Notice** | None (`Use Backspace to correct a mistake`) | None (`Use Backspace to correct a mistake`) | None (`Use Backspace to correct a mistake`) |

### Local Harness Verification Preserved (`TypeX Test Pad.app`)
- Shifted punctuation & digits (`"Hello, Tensor! 123."`, `"The quick, brown fox: jumps (100%)!"`): `19/19` (`119.11 WPM`) and `35/35` (`137.18 WPM`) accepted cleanly with `0` missing/mismatch.
- Mid-run focus-loss abort (`--simulate-focus-loss-at 8`): halted safely at `8/30` (`stopReason: "focus_loss"`).
- Forbidden window-title guard (`--forbid-title "test pad"`): exited `3` (`forbidden_window_title`) prior to dispatch.

---

## 6. Target-Side Acceptance Evidence & Failure Classification

- **Acceptance Evidence:** Across all 3 authorized Playground trials (`130` total characters), Chrome's focused `AXTextArea` (`kAXValueAttribute`) matched the dispatched strings character-for-character (`axMissingChars: 0`, `axMismatchIndices: []`), Playground's live word-cursor (`AXStaticText`) advanced through all completed words without stalling, and Playground's `Practice complete` card credited `43`, `45`, and `42` correct characters (`100%` Accuracy, `0` Mistypes).
- **Failure Classification Observed:** **None (`0` failures across Trials 1–3).** *(Note: In Trial 1's `Finish` card, WPM dropped from live `103` to `31` because the Playground timer continued running during an ~11s pause before clicking `Finish`; clicking `Finish` promptly after Trial 2 & 3 yielded `92` and `91 WPM` respectively.)*

---

## 7. Compatibility Matrix

| Input method | Tensor compatibility | Evidence |
|---|---|---|
| Clipboard paste | **NOT TESTED** | Reported restricted by Tensor anti-paste rules; intentionally never attempted in this experiment. |
| Accessibility insertion | **NOT TESTED** | Intentionally not tested on Playground per strict `No clipboard or Accessibility fallback` boundary; previously evaluated only locally on `TypeX Test Pad` (`axSelectedText` / `kAXValue`). |
| CGEvent individual characters | **COMPATIBLE** *(within tested scope)* | `130/130` hardware `CGKeyCode` key-down/key-up characters accepted across 3 live Playground trials (`100%` accuracy, `0` mistypes, `0` warnings). |
| Physical keyboard | **COMPATIBLE** *(baseline verified)* | Genuine manual user baseline on Playground completed with `65` correct chars, `32 WPM`, `98.5%` accuracy, `1` mistype. |

---

## 8. Final Verdict & Technical Limitations

**Verdict: `COMPATIBLE`** *(for non-competitive ASCII lowercase letters & spaces at conservative cadence ~107 WPM on US `ABC` layout in Tensor Typing Playground)*.

**Technical Limitations:**
1. **Keyboard layout dependency:** Hardware `CGKeyCode` lookup (`ansiKeyMap`) assumes US ANSI QWERTY (`com.apple.keylayout.ABC`). Non-US layouts (ISO/JIS/Dvorak/AZERTY) require dynamic `UCKeyTranslate` / `TISCopyCurrentKeyboardLayoutInputSource` reverse mapping.
2. **Non-ASCII Unicode:** Multi-codepoint emojis or non-ASCII script characters lack direct US hardware keycodes and cannot be reliably entered via single ANSI `CGKeyCode` events.
3. **No built-in synchronous ack:** `CGEvent.post` returns void; true target verification requires pairing with read-only `AXValue` readback or target telemetry rather than assuming dispatch equals acceptance.
4. **Target focus vulnerability:** Hardware events always route to the active WindowServer focus; strict per-keystroke frontmost-PID and window-identity checks remain mandatory.

---

## 9. Recommended TypeX Architecture (When Approved for Production Integration)

Do **not** merge into production yet without explicit sign-off. When ready to integrate cleanly without disturbing Paced (AX), Bulk, Human Mode, or Live OCR:

1. **Dedicated `CGEvent` Delivery Adapter (`ExternalAdapter` / `CGEventKeyboardDriver`)**:
   - Dispatch strictly one character per scheduled step using `CGEventSource(.hidSystemState)` with explicit key-down/key-up pairs and modifier management (`kVK_Shift` down -> keyDown/Up -> `kVK_Shift` up).
   - Validate `CGPreflightPostEventAccess()` and active keyboard layout (`TISCopyCurrentKeyboardInputSource`) at connect/arm time; fail upfront with explicit unsupported-character diagnostics on non-ASCII / unmapped characters rather than falling back to paste or silently skipping.
2. **Focus, Pause/Resume & Cancellation Safety**:
   - Reuse TypeX's `startTyping` / `startHumanTyping` scheduler, `RunPanel` floating controls (`Begin`/`Pause`/`Resume`/`Stop`), and `NSWorkspace` / `kAXFocusedWindowAttribute` focus guards before every key-down (guaranteeing any held Shift key is released cleanly on abort/pause).
   - No blind automatic retries when `AXValue` verification is unavailable or uncertain.
3. **Honest Metrics Distinction**:
   - Label delivery clearly as **`keyboard-events` (`CGEvent`)** rather than `accessibility-insertion` or physical user typing, and report `Dispatched` counts separately from `Verified (AX readback)` counts.

---

## 10. Explicit List of Untested Assumptions

1. **Shifted uppercase, digits, and punctuation on Tensor Playground:** Verified on `TypeX Test Pad.app` (`19/19`, `35/35`), but not exercised on Tensor Playground because Playground's generated practice prompts only contained lowercase `a–z` and spaces.
2. **Higher WPM speeds (> 150 WPM) & sustained multi-minute runs:** All three Playground trials ran at ~`106–107 WPM` (`110 ms` interval) over ~`42–45` characters (`~5 seconds`); high-speed throttling or burst heuristics were not tested.
3. **Non-Playground routes (Arena / Contest / Leaderboard):** Explicitly prohibited and intentionally untested.
4. **Non-US macOS keyboard layouts and non-ASCII Unicode characters:** Untested in Chrome.
5. **Accessibility insertion (`kAXSelectedTextAttribute`) on current Playground:** Intentionally untested per experiment isolation rules.
