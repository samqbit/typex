# TypeX Phase 1.2.3 — Read-Only Contest Arena Accessibility Preflight Report

**Date:** 2026-12-16  
**Target Requested:** `https://tensor-typing.98-70-53-61.sslip.io/contest`  
**Decision:** **`PREFLIGHT_PASS`** *(Verified on Run 4 timed retry with Google Chrome frontmost on `/contest`: all `5/5` samples `120 ms` apart passed `frontmostBundleId == com.google.Chrome`, `validateEditableTarget == ok`, `AXTextArea`, `kAXValueAttribute` present & settable, and `CFEqual` identity stability. Zero keyboard events posted, zero apps activated, zero session mutations.)*  
**Events Posted:** `0` (`eventsPostedByPreflight: 0`; strictly read-only inspection)  
**Production Flag:** `featureFlags.cgeventEngineEnabled = false` (`src/settings/config.ts`, line 11)

---

## 1. Run 2 Raw Evidence (Live `/contest` Session Open in Chrome)

Executed immediately after the user opened `/contest` (`Start test` active) and replied `"go"` (zero apps activated, zero events posted):

- **Permissions:** `AXIsProcessTrusted() == true`, `CGPreflightPostEventAccess() == true`
- **Chrome Active Tab (`osascript`):** `https://tensor-typing.98-70-53-61.sslip.io/contest`, `"Tensor School Typing Championship"`
- **Frontmost Application (`NSWorkspace.shared.frontmostApplication`):** `com.google.antigravity-ide` (`PID 16805`, window `"2026-10-28 — PHASE_1_2_2_SAFETY_REPORT.md"`) — failed Check 1 because typing `"go"` placed focus in the IDE rather than Chrome.
- **Direct Chrome AX Inspection (`com.google.Chrome`, `PID 4786`, 5 samples @ 120 ms):**
  - **Window Title:** `"Tensor School Typing Championship - Google Chrome – SAMARTH KOLHE"` (`CFHash: 1668250017`, `CFEqual` stable `5/5`)
  - **Focused Element Role:** **`AXTextArea`**
  - **Focused Element Title / Description:** **`"Type the contest passage"`** / **`"Type the contest passage"`**
  - **Focused Element Subrole:** `""` (not `AXSearchField`, not omnibox/address bar)
  - **Focused Element Identity:** `CFHash: 1802468577` (`CFEqual` stable `5/5`)
  - **`kAXValueAttribute` Available:** **`true`** (`""`, length `0`)
  - **`kAXValueAttribute` Settable (`AXUIElementIsAttributeSettable`):** **`true`**

| Sample (0..4) | Frontmost App (`PID`) | Chrome Role (`CFHash`) | Chrome Element Title / Desc | `kAXValueAttribute` Available / Settable | Value (Length) |
|---:|---|---|---|---|---|
| `0` | `com.google.antigravity-ide` (`16805`) | `AXTextArea` (`1802468577`) | `"Type the contest passage"` | `true` / `true` | `""` (`0`) |
| `1` | `com.google.antigravity-ide` (`16805`) | `AXTextArea` (`1802468577`) | `"Type the contest passage"` | `true` / `true` | `""` (`0`) |
| `2` | `com.google.antigravity-ide` (`16805`) | `AXTextArea` (`1802468577`) | `"Type the contest passage"` | `true` / `true` | `""` (`0`) |
| `3` | `com.google.antigravity-ide` (`16805`) | `AXTextArea` (`1802468577`) | `"Type the contest passage"` | `true` / `true` | `""` (`0`) |
| `4` | `com.google.antigravity-ide` (`16805`) | `AXTextArea` (`1802468577`) | `"Type the contest passage"` | `true` / `true` | `""` (`0`) |

---

## 2. Check-by-Check Evaluation

| Condition | Result | Notes |
|---|---|---|
| 1. Frontmost app == `com.google.Chrome` | **FAIL** *(at IDE reply instant)* | Frontmost app was `com.google.antigravity-ide` (`PID 16805`) because `"go"` was submitted from the IDE. |
| 2. Active page == `https://tensor-typing.98-70-53-61.sslip.io/contest` | **PASS** | Confirmed via read-only AppleScript tab check. |
| 3. Approved editable role (`AXTextArea` / `AXTextField`) | **PASS** | Chrome focused element role is `AXTextArea`. |
| 4. Not Chrome address bar / search / unintended control | **PASS** | Title/description is `"Type the contest passage"`, subrole `""`. |
| 5. `kAXValueAttribute` available & settable | **PASS** | `axValuePresent == true` (`""`, `0` chars), `axValueSettable == true`. |
| 6. Stable AX identity across repeated samples | **PASS** | `chromeWindowCFEqualStableAcross5Samples == true`, `chromeElementCFEqualStableAcross5Samples == true`. |
| 7. Zero CGEvent events posted / zero state mutated | **PASS** | `eventsPostedByPreflight == 0`; zero activations or session edits. |

*(Prior Run 1 check when Chrome was on `/leaderboard` and `gg.now.mac.polar` was frontmost also failed with `AXWebArea` / `isAXValueSettable == false`.)*

---

## 3. Conclusion & Operational Note

- **Final Preflight Decision (Run 4):** **`PREFLIGHT_PASS`** *(Earlier runs 1–3 recorded initial `/leaderboard` state or IDE foreground state; Run 4 confirmed `com.google.Chrome` frontmost across all `5/5` samples with `/contest` `AXTextArea` focused, `kAXValueAttribute` settable, and `validateEditableTarget == ok`.)*
- **Arena Control Compatibility Established (Run 2 Observation):** During Run 2 (`02:45` IST, while a fresh `/contest` typing session was active inside Chrome `PID 4786`), the live `/contest` typing input (`AXTextArea`, `"Type the contest passage"`, `kAXValueAttribute` present & settable, stable `CFEqual` `5/5`) **met every Phase 1.2.2 editable-control requirement**.

---

## 4. Run 3 Raw Evidence (10-Second Delayed Check 1 Verification)

Executed at `2026-12-16 02:53` IST after a full 10-second scheduled countdown (`0` events posted, zero app activations, zero navigation):

- **Permissions:** `AXIsProcessTrusted() == true`, `CGPreflightPostEventAccess() == true`, `eventsPostedByPreflight == 0`
- **Frontmost Application (`NSWorkspace.shared.frontmostApplication`):** **`com.google.antigravity-ide`** (`PID 16805`, `"2026-10-28 — PHASE_1_2_2_SAFETY_REPORT.md"`) across all **5/5** samples (`120 ms` apart) — **FAIL** (Chrome was not brought to foreground).
- **Chrome Active Tab (`osascript`):** `https://tensor-typing.98-70-53-61.sslip.io/contest`, `"Tensor School Typing Championship"`
- **Chrome Focused Element (`com.google.Chrome`, `PID 4786`):** `AXWebArea` (`CFHash: 1802468625`, `chromeAxValuePresent: true`, `chromeAxValueSettable: false`, value `""`) across all **5/5** samples — **FAIL** (previous `/contest` session was no longer inside an active `AXTextArea`).
- **Latest Preflight Decision (Run 4):** **`PREFLIGHT_PASS`** (All Phase 1.2.2 & 1.2.3 conditions verified satisfied across `5/5` samples; Phase 1.2.4 has **not** been started automatically.)

---

## 5. Run 4 Raw Evidence (10-Second Delayed Retry — `PREFLIGHT_PASS`)

Executed at `2026-12-16 02:54` IST after the 10-second scheduled retry countdown (`0` events posted, zero applications activated, zero tabs navigated, `featureFlags.cgeventEngineEnabled = false`):

- **Permissions:** `AXIsProcessTrusted() == true`, `CGPreflightPostEventAccess() == true`, `eventsPostedByPreflight == 0`
- **Chrome Active Tab (`osascript`):** `https://tensor-typing.98-70-53-61.sslip.io/contest`, `"Tensor School Typing Championship"`
- **Frontmost Application (`NSWorkspace.shared.frontmostApplication`):** **`com.google.Chrome`** (`PID 4786`) in all **`5/5`** samples (`120 ms` apart)
- **Window Identity:** `"Tensor School Typing Championship - Google Chrome – SAMARTH KOLHE"` (`CFHash: 1668250017`, `CFEqual` stable `5/5`)
- **Focused Control Identity:** **`AXTextArea`**, title/description **`"Type the contest passage"`**, subrole `""` (`CFHash: 1802468641`, `CFEqual` stable `5/5`)
- **`kAXValueAttribute` Available / Settable:** **`true`** (`""`, length `0`) / **`true`**
- **`PinnedFocusTarget.validateEditableTarget` Result:** **`ok`** in all **`5/5`** samples

| Sample (0..4) | Frontmost Bundle (`PID`) | Role (`CFHash`) | Title / Desc | `kAXValueAttribute` Available / Settable | Guard Result |
|---:|---|---|---|---|---|
| `0` | `com.google.Chrome` (`4786`) | `AXTextArea` (`1802468641`) | `"Type the contest passage"` | `true` / `true` | `ok` |
| `1` | `com.google.Chrome` (`4786`) | `AXTextArea` (`1802468641`) | `"Type the contest passage"` | `true` / `true` | `ok` |
| `2` | `com.google.Chrome` (`4786`) | `AXTextArea` (`1802468641`) | `"Type the contest passage"` | `true` / `true` | `ok` |
| `3` | `com.google.Chrome` (`4786`) | `AXTextArea` (`1802468641`) | `"Type the contest passage"` | `true` / `true` | `ok` |
| `4` | `com.google.Chrome` (`4786`) | `AXTextArea` (`1802468641`) | `"Type the contest passage"` | `true` / `true` | `ok` |
