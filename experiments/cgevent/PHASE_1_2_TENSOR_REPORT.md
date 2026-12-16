# TypeX Phase 1.2 — Tensor Typing CGEvent Compatibility Report

**Date:** 2026-12-16  
**Target:** Tensor Typing Contest Arena (`https://tensor-typing.98-70-53-61.sslip.io/contest`)  
**Browser & Account:** Google Chrome (`com.google.Chrome`), Student `Samarth Kolhe` (`20260101007`)  
**Harness:** Isolated experimental binary `build/experiments/arena_experiment` (`experiments/cgevent/arena_experiment.swift`)  
**Production Isolation:** `featureFlags.cgeventEngineEnabled = false` (`src/settings/config.ts`); zero production engines, Live OCR, or tests modified during Phase 1.2.

---

## 1. Test Governance & Authorization

- **Manual Target & Explicit Authorization:** User explicitly authorized Contest Arena (`https://tensor-typing.98-70-53-61.sslip.io/contest`) at a hard ceiling of **40 WPM** (`300.0 ms` minimum key interval) with no speed escalation, no anti-paste bypass, no clipboard/pasteboard/DOM/synthetic-JS injection, and preservation of attempt/leaderboard state.
- **Permission Status:** `CGPreflightPostEventAccess() == true`, `AXIsProcessTrusted() == true`, active keyboard layout `com.apple.keylayout.ABC`.

---

## 2. Physical-Keyboard Baseline (Manual User Input)

Completed manually by the user on `https://tensor-typing.98-70-53-61.sslip.io/contest` prior to automated trials and read via read-only macOS Accessibility (`read_full_contest_ax`):

| Metric | Observed Baseline Value |
|---|---|
| Completion State | Completed (`90`-second test) — `Qualified for the leaderboard` (`New best!`) |
| Net / Final WPM | `36 WPM` (`46` WPM peak, `77 / 90` clean seconds) |
| Raw WPM | `37` |
| Accuracy | `93.52%` |
| Consistency | `59%` |
| Mistypes | `19` (`3` uncorrected, `19` corrected) |
| Keystrokes | `293` |
| Anti-Paste Warning | None |

---

## 3. Preliminary Interrupted Run Note (Pre-Hands-Off)

Before the user confirmed hands-off Chrome focus, an initial attempt (`"Machine learning"`, `30 WPM`) halted at index `8` with `stopReason: "focus_loss"` because `net.whatsapp.WhatsApp` became frontmost mid-run (`10` characters `"Machiekne "` appeared in `AXTextArea` alongside `8` dispatched events). That session was reloaded immediately without submitting, after which all **10 independent controlled sessions + 1 focus-loss test** ran cleanly in foreground Chrome.

---

## 4. 10-Trial Results Table + Focus-Loss Test

Every trial started from a freshly reloaded `/contest` tab (`Start test` pressed, verified `axChars == 0`, `axFocused == true`, `TIME LEFT == 01:30`). Passage characters matched prefixes of the official Arena passage (`"Machine learning models do not understand fairness,..."`). Short runs intentionally stopped and reloaded before `00:00` to preserve leaderboard/attempt state.

| Trial | Speed Config (`<=40 WPM`) | Requested Chars | Events Dispatched | Registered by Website (`N / 486` & `AXValue`) | Website Live / Raw WPM | Website Accuracy (`Mistypes`) | Min / Mean Interval (ms) | Anti-Paste Warning | Focus / Perm Errors | Session Completion Status |
|---:|---:|---:|---:|---:|---|---:|---|---|---|---:|
| **1** | `30 WPM` | `16` | `16` (`ok: true`) | `16 / 486` (`exact`) | `27` / `27` | `100%` (`0`) | `404.92 / 405.77` | None | None | Dispatched & Accepted (`16/16`); intentionally reloaded at `01:23` (`PROGRESS 3%`) |
| **2** | `35 WPM` | `18` | `18` (`ok: true`) | `18 / 486` (`exact`) | `31` / `31` | `100%` (`0`) | `348.04 / 348.67` | None | None | Dispatched & Accepted (`18/18`); intentionally reloaded at `01:23` (`PROGRESS 4%`) |
| **3** | `40 WPM` | `20` | `20` (`ok: true`) | `20 / 486` (`exact`) | `34` / `34` | `100%` (`0`) | `303.43 / 305.16` | None | None | Dispatched & Accepted (`20/20`); intentionally reloaded at `01:23` (`PROGRESS 4%`) |
| **4** | `30 WPM` | `23` | `23` (`ok: true`) | `23 / 486` (`exact`) | `28` / `28` | `100%` (`0`) | `404.96 / 405.73` | None | None | Dispatched & Accepted (`23/23`); intentionally reloaded at `01:20` (`PROGRESS 5%`) |
| **5** | `35 WPM` | `26` | `26` (`ok: true`) | `26 / 486` (`exact`) | `31` / `31` | `100%` (`0`) | `347.65 / 348.77` | None | None | Dispatched & Accepted (`26/26`); intentionally reloaded at `01:20` (`PROGRESS 5%`) |
| **6** | `40 WPM` | `29` | `29` (`ok: true`) | `29 / 486` (`exact`) | `36` / `36` | `100%` (`0`) | `303.47 / 305.10` | None | None | Dispatched & Accepted (`29/29`); intentionally reloaded at `01:21` (`PROGRESS 6%`) |
| **7** | `30 WPM` | `17` | `17` (`ok: true`) | `17 / 486` (`exact`) | `27` / `27` | `100%` (`0`) | `405.00 / 405.73` | None | None | Dispatched & Accepted (`17/17`); intentionally reloaded at `01:23` (`PROGRESS 3%`) |
| **8** | `35 WPM` | `24` | `24` (`ok: true`) | `24 / 486` (`exact`) | `32` / `32` | `100%` (`0`) | `347.95 / 348.56` | None | None | Dispatched & Accepted (`24/24`); intentionally reloaded at `01:21` (`PROGRESS 5%`) |
| **9** | `40 WPM` | `31` | `31` (`ok: true`) | `31 / 486` (`exact`) | `36` / `36` | `100%` (`0`) | `303.65 / 305.35` | None | None | Dispatched & Accepted (`31/31`); intentionally reloaded at `01:20` (`PROGRESS 6%`) |
| **10** | `40 WPM` *(with `,`)* | `51` | `51` (`ok: true`) | `51 / 486` (`exact`) | `37` / `37` | `100%` (`0`) | `303.55 / 305.24` | None | None | Dispatched & Accepted (`51/51`); intentionally reloaded at `01:14` (`PROGRESS 10%`) |
| **Focus-Loss** | `40 WPM` *(abort @ 7)* | `23` | `7` (`ok: false`) | `7 / 486` (`"Machine"`) | `28` / `28` | `100%` (`0`) | `304.28 / 305.48` | None | `focus_loss` (`index 7`) | **PASS safety abort** (`com.apple.finder` focus switch halted delivery; 0 leaked chars) |

### Summary Across Trials 1–10
- **Trials Passing Character Dispatch, Delivery & Website Acceptance:** **10 / 10 (100%)**
- **Aggregate Characters:** `255` requested / `255` dispatched (`100%`) / `255` matched in `AXTextArea` / `255` counted by Tensor Typing (`100%`), `0` rejected, `0` mistypes, `100%` website accuracy across every trial, `0` anti-paste warnings.
- **Preservation Verified:** Post-run `Ready?` check confirmed `Attempts taken: 3 (Unlimited)` unchanged and best score preserved at `36 WPM`.

---

## 5. Strict 4-Layer Compatibility Distinction

1. **macOS Event Dispatch Success — `10/10` (`100%`):**
   `CGEventSource(.hidSystemState)` posted `255/255` `CGKeyCode` key-down/key-up events with `0` failed posts and all measured inter-key intervals strictly `>= 303.43 ms` (`<= 39.34` rolling WPM `< 40 WPM` ceiling).
2. **Browser Event Delivery — `10/10` (`100%`):**
   Chrome received all `255/255` characters cleanly into its `<textarea>` (`axDeltaMatchedDispatched == true` and `axChars == dispatchedChars` on every trial).
3. **Website Acceptance — `10/10` (`100%`):**
   Tensor Typing's Contest Arena UI registered every character (`N / 486`), updated `LIVE WPM`, `Raw WPM`, `PROGRESS %`, and held `ACCURACY` at `100%` (`0` mistypes) with zero anti-paste warnings or client-side rejections.
4. **Successful Typing-Test Completion — `0/10` (Intentionally Unattempted / Aborted Pre-Expiry):**
   Contest Arena's 90-second timed test only triggers full completion and `POST` score submission when the 90-second timer expires (`00:00`) or all `486` characters are completed. To honor leaderboard preservation, every trial cleanly stopped and reloaded between `01:23` and `01:14` remaining, so **end-of-contest 90s server submission (`00:00` completion) remains untested in Phase 1.2**.

---

## 6. Verdict

- **For Character Input, Live Acceptance & Focus Safety at `<= 40 WPM`:** **`COMPATIBLE`** (`10/10` independent Contest Arena sessions accepted `255/255` CGEvent characters with `100%` accuracy and `0` warnings; controlled focus-loss halted immediately at index `7` without leakage).
- **Important Caveat:** Full `90`-second completion / server score-submission acceptance at `00:00` was intentionally not exercised in Phase 1.2 to preserve leaderboard standing, and `featureFlags.cgeventEngineEnabled` remains disabled (`false`) pending explicit merge approval.
