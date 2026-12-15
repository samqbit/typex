# Native benchmark validation

## Scope and method

Measured on 14 December 2026 with headless Google Chrome 159.0.8154.58, a 1280 × 960 viewport and the local Vite production preview. The browser harness drives the application controls, reads the metrics shown by the app and independently compares the complete textarea value with the expected repeated passage. The displayed rates are rounded to two decimal places. Lag and latency are shown to three places, which does not imply microsecond timer precision.

The test used the built-in Short passage plus a space on every repetition. A closed loop writes to TypeX's read-only textarea via `setRangeText` and reads back the appended substring. This measures in-page text delivery. It does not exercise keyboard events, OS input, other applications or screen paint. No external application receives input.

## Initial 15-second trials

Each row is a single trial. All seven text comparisons passed with zero incorrect or missed characters. Scheduled and actual rates match because every dispatched character was confirmed and correct. The application divides both independent counts by the same observed active time, including timer overshoot. Dispatch lag and write latency distinguish scheduling from destination work.

| Requested WPM | Scheduled WPM | Actual WPM | Characters | Active s | Mean / max dispatch lag, ms | Mean / max write, ms | Delayed |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 20 | 20.00 | 20.00 | 25 | 15.001 | 1.652 / 2.800 | 0.440 / 1.000 | 0 |
| 60 | 59.99 | 59.99 | 75 | 15.002 | 1.884 / 3.000 | 0.391 / 0.900 | 0 |
| 100 | 99.98 | 99.98 | 125 | 15.003 | 1.712 / 2.900 | 0.329 / 1.400 | 0 |
| 300 | 299.97 | 299.97 | 375 | 15.002 | 1.823 / 3.000 | 0.381 / 1.100 | 0 |
| 500 | 499.96 | 499.96 | 625 | 15.001 | 1.616 / 3.400 | 0.362 / 1.000 | 0 |
| 1,000 | 999.89 | 999.89 | 1,250 | 15.002 | 1.541 / 9.400 | 0.294 / 1.300 | 0 |
| 1,500 | 1,499.80 | 1,499.80 | 1,875 | 15.002 | 1.347 / 10.800 | 0.267 / 1.200 | 1 |

## Final 15-second trials

After moving timer rounding to the browser boundary and checking fractional deadlines directly, I repeated the seven trials. Each run completed with 100% accuracy and zero missed characters. At 1,500 WPM one dispatch exceeded the 8 ms interval in each round. Both recovered before the deadline.

| Requested WPM | Scheduled WPM | Actual WPM | Characters | Active s | Mean / max dispatch lag, ms | Mean / max write, ms | Delayed |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 20 | 20 | 20 | 25 | 15.001 | 1.836 / 2.600 | 0.372 / 0.900 | 0 |
| 60 | 59.99 | 59.99 | 75 | 15.002 | 1.849 / 3.000 | 0.373 / 0.700 | 0 |
| 100 | 99.98 | 99.98 | 125 | 15.002 | 1.605 / 2.800 | 0.333 / 0.800 | 0 |
| 300 | 299.98 | 299.98 | 375 | 15.001 | 1.847 / 2.900 | 0.283 / 0.800 | 0 |
| 500 | 499.96 | 499.96 | 625 | 15.001 | 1.659 / 3.000 | 0.330 / 1.000 | 0 |
| 1,000 | 999.92 | 999.92 | 1250 | 15.001 | 1.519 / 8.100 | 0.311 / 1.100 | 0 |
| 1,500 | 1,499.79 | 1,499.79 | 1875 | 15.002 | 1.312 / 10.600 | 0.238 / 1.700 | 1 |

## Sustained trial

At a target of 1,000 WPM over 120 seconds, Chrome confirmed 10,000 correct characters in 120.001 seconds. Both the scheduled and actual rates displayed as 1,000 WPM after rounding. There were zero delayed, missed or incorrect characters. Mean and maximum dispatch lag were 1.520 and 6.800 ms respectively. Mean and maximum write latency were 0.494 and 2.200 ms. The 12 ms target interval is the threshold for counting a delayed dispatch at this speed.

## Lifecycle and layout

Chrome checks exercised a multiline custom passage containing an emoji, pause and resume, stop, reset, and history isolation. A custom three-second window at 1,000 WPM delivered 250 correct characters. The layout was checked for horizontal document overflow at widths of 320, 390, 768 and 1,024 pixels. The separate 30- and 60-second presets were tested with a deterministic clock.

## Reproduce

Run `npm test` for deterministic unit tests. These exercise a fake monotonic clock and controlled adapters, including substitutions, dropped input, unexpected input, stale timers, timeouts, cancellation and pause. They cannot establish browser throughput.

For the live checks, run `npm run build` and `npm run preview -- --host 127.0.0.1`. In another terminal, use an installed Chrome and Playwright Core. The optional harness uses Playwright Core 1.66.0 installed separately from the app. From the project directory, the following commands install the browser driver in a temporary folder and run both checks.

```sh
driver_dir=$(mktemp -d)
npm install --prefix "$driver_dir" playwright-core@1.66.0
NODE_PATH="$driver_dir/node_modules" node tests/browser.mjs
NODE_PATH="$driver_dir/node_modules" node tests/browser.mjs --sustained
```

Pass the preview URL as an additional argument if Vite selects a different port.

## Limitations

- A single browser on one host provides no cross-machine guarantee. Background throttling, CPU load, garbage collection and power management can change timing.
- Timed windows schedule only whole characters. A short custom window can therefore fall below the requested WPM even when every eligible character arrives.
- Late callbacks may batch characters. Matching throughput does not guarantee evenly spaced keystrokes. A missed deadline is a failure and is excluded from completed-session analytics.
- Very long runs can become more expensive as the textarea grows. Reading the field and updating its scroll position can add layout work. The rolling preview is bounded, but the underlying delivered text remains in memory.
- Code points count separately in multi-code-point graphemes. Native input uses browser-normalized line endings.
