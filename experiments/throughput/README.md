# 50,000 WPM Architecture Research Prototypes

Isolated experimental benchmarks for high-throughput verified text insertion on macOS (`TypeX Test Pad.app` and `TextEdit`). These scripts do not modify production TypeX adapters.

## Scripts

- `phase1_audit.swift`: Measures `WKScriptMessageHandlerWithReply` bridge latency, discovers supported Accessibility attributes on `TypeX Test Pad.app`, and profiles per-stage AX costs up to `1,000,000` characters.
- `prototype_bench.swift`: Benchmarks `Baseline-256`, `Proto-A1` (64 Ki-scalar chunked `AXSelectedText` + final full `AXValue` readback), `Proto-A2` (single-shot `AXSelectedText` + final full `AXValue` readback), and `Proto-B` (bulk `AXValue` + caret restore + final full `AXValue` readback) across `10,000`, `100,000`, and `1,000,000` characters (5 trials each) plus strict verification edge cases (`ASCII`, `Unicode`, `Newlines`, `Repeated`, `Long-100k`, `Long-1M`, `Existing-100k+100k`).
- `paced_and_pasteboard_bench.swift`: Tests sustained paced `50,000 WPM` (`4,166.67 chars/s`) 5-second windows on `TypeX Test Pad.app` (`0` and `100,000`-char prefill) and `NSPasteboard` + `AXMenuItem` `Edit → Paste` on `TextEdit`.

## Reproduce

```sh
# 1. Phase 1 audit
swiftc -O experiments/throughput/phase1_audit.swift -o /tmp/phase1_audit
"./build/TypeX Test Pad.app/Contents/MacOS/TypeX Test Pad" &
PID_PAD=$!; sleep 1; /tmp/phase1_audit; kill $PID_PAD; rm -f /tmp/phase1_audit

# 2. Prototype benchmarks and strict verification
swiftc -O experiments/throughput/prototype_bench.swift -o /tmp/prototype_bench
"./build/TypeX Test Pad.app/Contents/MacOS/TypeX Test Pad" &
PID_PAD=$!; sleep 1; /tmp/prototype_bench bench; /tmp/prototype_bench verify; kill $PID_PAD; rm -f /tmp/prototype_bench

# 3. Paced 50k WPM and TextEdit Pasteboard benchmarks
swiftc -O experiments/throughput/paced_and_pasteboard_bench.swift -o /tmp/paced_and_pasteboard_bench
"./build/TypeX Test Pad.app/Contents/MacOS/TypeX Test Pad" &
PID_PAD=$!; sleep 1; /tmp/paced_and_pasteboard_bench paced0; /tmp/paced_and_pasteboard_bench paced100k; kill $PID_PAD
```
