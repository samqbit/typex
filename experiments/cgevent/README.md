# CGEvent Compatibility Experiment (Isolated)

Isolated macOS `CGEvent` keyboard dispatch experiment to evaluate whether genuine per-character hardware `CGEvent` key-down / key-up events (`CGEventSource(.hidSystemState)`) are accepted by Tensor Typing's anti-paste typing input without modifying any TypeX production code.

## Build
```bash
mkdir -p build/experiments
swiftc -swift-version 5 -parse-as-library -target "$(uname -m)-apple-macosx13.0" \
  experiments/cgevent/cgevent_experiment.swift \
  -o build/experiments/cgevent_experiment
```

## Run Safely Against Authorized Focus
1. Open the target app (e.g., Tensor Typing Playground in Chrome, or `TypeX Test Pad`).
2. Manually click/focus the target input box.
3. Run with the floating non-activating Begin HUD (`--hud`), which does not steal focus from the target browser:
```bash
./build/experiments/cgevent_experiment \
  --target-bundle com.google.Chrome \
  --hud \
  --interval-ms 110 \
  --text "The quick, brown fox jumps!"
```
4. Click **Begin CGEvent** in the floating panel.

## Constraints Respected
- Does not modify TypeX production typing engines or Live OCR.
- Does not use clipboard/pasteboard, Accessibility `kAXSelectedText`/`kAXValue` insertion, DOM value assignment, or synthetic JS `KeyboardEvent`s.
- Enforces frontmost application + focused window identity before every key-down event.
