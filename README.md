# TypeX

TypeX is an open-source macOS desktop and React/TypeScript workbench for verified typing throughput benchmarking and authorized macOS Accessibility automation across four isolated execution modes: **Native Benchmark**, **External Paced**, **External Bulk**, and **Human Mode**.

## Download & Packages

Prebuilt packages and checksums are published on [GitHub Releases](https://github.com/samqbit/typex/releases):

- **macOS Desktop DMG (`arm64`)**: `TypeX-0.1.0-macos-arm64.dmg` (contains `TypeX.app` and `TypeX Test Pad.app`)
- **macOS Archive (`arm64`)**: `TypeX-0.1.0-macos-arm64.zip`
- **Web Static Bundle**: `typex-0.1.0-web.tar.gz`
- **npm Package (`@samqbit/typex`)**: available as `.tgz` release asset and via GitHub Packages (`https://npm.pkg.github.com`)
- **Checksums**: `SHA256SUMS.txt`

To build all release packages locally on macOS:

```sh
npm ci
npm run package:macos
```

## Run and verify

Use Node.js 22.18 or newer with npm. From this directory, run the following commands.

```sh
npm ci
npm run dev -- --host 127.0.0.1
```

Open the URL printed by Vite. The **Benchmark** navigation item opens an idle session. **Start benchmark** on the dashboard starts typing immediately. The short passage takes about 25.8 seconds at the default 20 WPM. Choose a default passage in Settings. On the benchmark page, select **Full text** to type one passage, or select 15, 30, 60, 120 or a custom whole number of seconds. The passage selector also accepts **Custom text**. Timed runs repeat the sample, using one space between built-in passages and repeating custom text verbatim. The preview and counters use Unicode code points.

Pause freezes the active clock after any outstanding write finishes. Resume preserves the remaining delay. Stop shows partial results. Reset cancels the current run and clears its output without removing completed history. Leaving the page stops the run and discards local passage and duration overrides. Only completed runs enter history.

- `npm test` runs the engine and analytics tests using the Node.js test runner and built-in TypeScript support.
- `npm run build` checks application and test code under strict TypeScript, then produces a static build in `dist/`.
- `npm run preview` serves the production build locally.

## Architecture

| Location | Responsibility |
| --- | --- |
| [App.tsx](src/App.tsx) | Holds navigation, preferences and completed results in React state. Reloading clears them. |
| [components](src/components/) and [pages](src/pages/) | Shared controls and illustrations, dashboard, performance and settings screens. |
| [modes/benchmark](src/modes/benchmark/) | Native test UI and the text field adapter. |
| [modes/external](src/modes/external/) | Separate external UI, authorization contract and empty provider list. |
| [engine](src/engine/) | Pure scheduler, session accounting, metric functions, adapter contract and controller. No React or DOM elements. |
| [hooks](src/hooks/) | Connects the controller to React and cancels a run on unmount. |
| [analytics](src/analytics/) | Mode-specific aggregation and a chart loaded on demand for completed runs. |
| [settings](src/settings/), [types](src/types/) and [utils](src/utils/) | Passages, defaults, application types and formatting. |

See [native benchmark validation](BENCHMARK.md) for the browser measurements, limitations and reproduction steps.

### Scheduling and delivery

The adaptive scheduler computes how many characters are due from monotonic elapsed time and the requested WPM. At 20 WPM, one character is due every 600 ms. Late callbacks can catch up in batches of up to 256 characters. The controller waits for each acknowledgement before scheduling more work. The batch size and timer yield bound work per callback. There is no fixed maximum WPM in the input. Browser timer resolution, background throttling and destination latency limit achievable throughput.

The interval is 12,000 / requested WPM in milliseconds. **Full text** schedules its first character after one interval. **Timed** windows schedule the whole number of characters that fit, placing each at its interval midpoint. For example, 20 WPM in 15 seconds schedules 25 characters from 0.3 s through 14.7 s. This leaves half an interval for the last write. No catch-up writes start at or after the deadline. A missed dispatch or a late confirmation fails the run. A successful timed run waits through the end of the window, including any timer overshoot. The UI throttles live metric updates independently from delivery.

The native adapter inserts text into a visible read-only textarea and reads the inserted text back. This measures delivery to TypeX's own field. It does not measure OS keyboard events, paint latency or third-party application throughput. A rejected write ends the run. A partial acknowledgement counts only the confirmed prefix and ends the run without retrying. Stopping aborts pending work and ignores late responses.

### Measurement

- A character is a Unicode code point, including spaces. The bundled passages use ASCII.
- Requested WPM is the configured target. Scheduled WPM uses characters dispatched to the adapter. Actual WPM uses correct characters confirmed by readback. Both rates divide the character count by five and then by active elapsed minutes. Substitutions reduce actual WPM. A partial or extra acknowledgement fails the run and retains the measured counts.
- Active time uses `performance.now()` from launch through final readback for full text or through the end of a timed run. Paused intervals are excluded. Wall-clock time only labels history.
- Lag is the time between each character's scheduled instant and its dispatch tick. A delayed character is at least one interval late. Missed characters are due but unconfirmed when the session ends. Future slots after a manual stop do not count as missed.
- Write latency measures the adapter call through its return or asynchronous confirmation, including the native field's readback and scroll update. Mean and peak latency are per acknowledged batch. Lag is per character.
- Accuracy = correct characters / delivered characters × 100. A character is correct when it matches the expected character at that position.
- A missing denominator produces an unavailable metric. The UI displays a dash for unavailable values.
- Performance includes only completed runs for the selected mode. Average WPM uses combined correct characters and elapsed time. Accuracy uses combined counts. Peak WPM is the fastest completed run by measured WPM.

### External integration and macOS host

External Paced, External Bulk, and Human Mode run through the native macOS `WKWebView` host (`macos/build.sh` → `build/TypeX.app`) using macOS Accessibility APIs with readback verification (`kAXSelectedTextAttribute` on native editors `TypeX Test Pad` / `TextEdit`, and commit-verified `kAXValueAttribute` on browser editors `Google Chrome`, `Opera GX`, and `Safari`). Each session requires explicit target and text authorization, foreground focus with the caret at the end of the editor, and `RunPanel` `Begin` / `Pause` / `Resume` / `Stop` controls that keep the destination app in the foreground. There is no global `CGEvent` injection, clipboard workaround, or permission bypass.

By default, `macos/build.sh` ad-hoc signs both bundles (`codesign --force --sign -`), which sets a per-build `cdhash` designated requirement. Rebuilding `TypeX.app` without a stable certificate (`TYPEX_SIGN_IDENTITY`) changes its `CDHash` and can invalidate existing macOS Accessibility trust; if Accessibility remains denied after clicking **Refresh**, remove and re-add `TypeX` in **System Settings → Privacy & Security → Accessibility**, then quit and reopen `TypeX.app`.

The speed preference is shared. Analytics stay separate by mode (`native`, `external`, `bulk`, `human`). There is no cloud backend.

## License & Contributing

TypeX is licensed under the [MIT License](LICENSE). See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.
