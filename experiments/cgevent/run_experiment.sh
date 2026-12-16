#!/bin/bash
set -eu
cd "$(dirname "$0")/../.."
mkdir -p build/experiments
swiftc -swift-version 5 -parse-as-library -target "$(uname -m)-apple-macosx13.0" \
  experiments/cgevent/cgevent_experiment.swift \
  -o build/experiments/cgevent_experiment

exec ./build/experiments/cgevent_experiment \
  --target-bundle "${TYPEX_CGEVENT_BUNDLE:-com.google.Chrome}" \
  --hud \
  --interval-ms "${TYPEX_CGEVENT_INTERVAL_MS:-110}" \
  --read-ax \
  "$@"
