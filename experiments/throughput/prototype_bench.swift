import AppKit
import ApplicationServices
import Darwin

// Isolated 50,000 WPM research prototype & benchmark harness.
// Tests viable bulk text-insertion architectures against TypeX Test Pad.app
// with full-document exact UTF-8 verification. Does not modify production adapters.

enum PrototypeMethod: String, CaseIterable {
    case baseline256 = "Baseline-256 (AXSelectedText + per-batch full readback)"
    case batched64k = "Proto-A1 (64Ki-chunk AXSelectedText + final full readback)"
    case singleSelectedText = "Proto-A2 (Single-shot AXSelectedText + final full readback)"
    case bulkAXValue = "Proto-B (Bulk AXValue + caret restore + final full readback)"
}

struct TrialMetrics {
    let method: String
    let length: Int
    let trial: Int
    let totalMs: Double
    let charsPerSec: Double
    let effectiveWpm: Double
    let exactMatch: Bool
    let missingChars: Int
    let duplicateChars: Int
    let targetRssMbAfter: Double
    let targetPingMs: Double
}

func nowMs() -> Double {
    Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
}

func processRssMb(pid: pid_t) -> Double {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    var task: mach_port_t = 0
    guard task_for_pid(mach_task_self_, pid, &task) == KERN_SUCCESS else {
        // Fallback to `ps` RSS in KB if task_for_pid is restricted
        let pipe = Pipe()
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/ps")
        p.arguments = ["-o", "rss=", "-p", String(pid)]
        p.standardOutput = pipe
        try? p.run()
        p.waitUntilExit()
        let out = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        let kb = Double(out.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
        return kb / 1024.0
    }
    let kerr = withUnsafeMutablePointer(to: &info) {
        $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
            task_info(task, task_flavor_t(TASK_VM_INFO), $0, &count)
        }
    }
    mach_port_deallocate(mach_task_self_, task)
    if kerr == KERN_SUCCESS {
        return Double(info.phys_footprint) / (1024.0 * 1024.0)
    }
    return 0
}

func readAttr(_ el: AXUIElement, _ key: String) -> CFTypeRef? {
    var val: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, key as CFString, &val) == .success else { return nil }
    return val
}

func atEnd(_ field: AXUIElement, expectedUtf16Len: Int) -> Bool {
    guard let range = readAttr(field, kAXSelectedTextRangeAttribute),
          CFGetTypeID(range) == AXValueGetTypeID() else { return false }
    var sel = CFRange()
    guard AXValueGetValue(range as! AXValue, .cfRange, &sel) else { return false }
    return sel.length == 0 && sel.location == expectedUtf16Len
}

func checkFocus(_ root: AXUIElement, _ field: AXUIElement, _ app: NSRunningApplication) -> Bool {
    guard NSWorkspace.shared.frontmostApplication == app,
          let focused = readAttr(root, kAXFocusedUIElementAttribute),
          CFGetTypeID(focused) == AXUIElementGetTypeID() else { return false }
    return CFEqual(focused, field)
}

func exactUtf8Match(actual: String, expectedPrefix: String, expectedPayload: String) -> Bool {
    let pCount = expectedPrefix.utf8.count
    let aCount = expectedPayload.utf8.count
    return actual.utf8.count == pCount + aCount
        && actual.utf8.starts(with: expectedPrefix.utf8)
        && actual.utf8.dropFirst(pCount).elementsEqual(expectedPayload.utf8)
}

func verifyAndCount(actual: String, expectedPrefix: String, expectedPayload: String) -> (Bool, Int, Int) {
    let exact = exactUtf8Match(actual: actual, expectedPrefix: expectedPrefix, expectedPayload: expectedPayload)
    if exact { return (true, 0, 0) }
    let expCount = expectedPrefix.unicodeScalars.count + expectedPayload.unicodeScalars.count
    let actCount = actual.unicodeScalars.count
    return (false, max(0, expCount - actCount), max(0, actCount - expCount))
}

func deliver(method: PrototypeMethod,
             app: NSRunningApplication,
             root: AXUIElement,
             field: AXUIElement,
             prefix: String,
             payload: String) -> (elapsedMs: Double, exact: Bool, missing: Int, duplicate: Int)? {
    let t0 = nowMs()
    guard checkFocus(root, field, app),
          let before = readAttr(field, kAXValueAttribute) as? String,
          before.utf8.elementsEqual(prefix.utf8),
          atEnd(field, expectedUtf16Len: before.utf16.count) else {
        return nil
    }

    switch method {
    case .baseline256:
        var running = before
        let scalars = Array(payload.unicodeScalars)
        var idx = 0
        while idx < scalars.count {
            let end = min(scalars.count, idx + 256)
            var chunk = ""
            chunk.unicodeScalars.append(contentsOf: scalars[idx..<end])
            guard checkFocus(root, field, app),
                  atEnd(field, expectedUtf16Len: running.utf16.count),
                  AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute as CFString, chunk as CFString) == .success,
                  checkFocus(root, field, app),
                  let after = readAttr(field, kAXValueAttribute) as? String,
                  exactUtf8Match(actual: after, expectedPrefix: running, expectedPayload: chunk) else {
                let cur = (readAttr(field, kAXValueAttribute) as? String) ?? ""
                let (_, miss, dup) = verifyAndCount(actual: cur, expectedPrefix: prefix, expectedPayload: payload)
                return (nowMs() - t0, false, miss, dup)
            }
            running = after
            idx = end
        }
        let elapsed = nowMs() - t0
        let (exact, miss, dup) = verifyAndCount(actual: running, expectedPrefix: prefix, expectedPayload: payload)
        return (elapsed, exact, miss, dup)

    case .batched64k:
        let scalars = Array(payload.unicodeScalars)
        var idx = 0
        var expectedScalars = before.unicodeScalars.count
        while idx < scalars.count {
            let end = min(scalars.count, idx + 65_536)
            var chunk = ""
            chunk.unicodeScalars.append(contentsOf: scalars[idx..<end])
            guard checkFocus(root, field, app),
                  AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute as CFString, chunk as CFString) == .success else {
                let cur = (readAttr(field, kAXValueAttribute) as? String) ?? ""
                let (_, miss, dup) = verifyAndCount(actual: cur, expectedPrefix: prefix, expectedPayload: payload)
                return (nowMs() - t0, false, miss, dup)
            }
            expectedScalars += (end - idx)
            if let charCount = readAttr(field, kAXNumberOfCharactersAttribute) as? Int, charCount < expectedScalars {
                let cur = (readAttr(field, kAXValueAttribute) as? String) ?? ""
                let (_, miss, dup) = verifyAndCount(actual: cur, expectedPrefix: prefix, expectedPayload: payload)
                return (nowMs() - t0, false, miss, dup)
            }
            idx = end
        }
        guard checkFocus(root, field, app),
              let after = readAttr(field, kAXValueAttribute) as? String else {
            return (nowMs() - t0, false, payload.unicodeScalars.count, 0)
        }
        let elapsed = nowMs() - t0
        let (exact, miss, dup) = verifyAndCount(actual: after, expectedPrefix: prefix, expectedPayload: payload)
        return (elapsed, exact, miss, dup)

    case .singleSelectedText:
        guard AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute as CFString, payload as CFString) == .success,
              checkFocus(root, field, app),
              let after = readAttr(field, kAXValueAttribute) as? String else {
            let cur = (readAttr(field, kAXValueAttribute) as? String) ?? ""
            let (_, miss, dup) = verifyAndCount(actual: cur, expectedPrefix: prefix, expectedPayload: payload)
            return (nowMs() - t0, false, miss, dup)
        }
        let elapsed = nowMs() - t0
        let (exact, miss, dup) = verifyAndCount(actual: after, expectedPrefix: prefix, expectedPayload: payload)
        return (elapsed, exact, miss, dup)

    case .bulkAXValue:
        var full = before
        full.reserveCapacity(before.utf8.count + payload.utf8.count)
        full.append(payload)
        var endRange = CFRange(location: full.utf16.count, length: 0)
        guard AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, full as CFString) == .success,
              let rangeVal = AXValueCreate(.cfRange, &endRange),
              AXUIElementSetAttributeValue(field, kAXSelectedTextRangeAttribute as CFString, rangeVal) == .success,
              checkFocus(root, field, app),
              let after = readAttr(field, kAXValueAttribute) as? String else {
            let cur = (readAttr(field, kAXValueAttribute) as? String) ?? ""
            let (_, miss, dup) = verifyAndCount(actual: cur, expectedPrefix: prefix, expectedPayload: payload)
            return (nowMs() - t0, false, miss, dup)
        }
        let elapsed = nowMs() - t0
        let (exact, miss, dup) = verifyAndCount(actual: after, expectedPrefix: prefix, expectedPayload: payload)
        return (elapsed, exact, miss, dup)
    }
}

func makePassage(length: Int) -> String {
    let base = "the quick brown fox jumps over the lazy dog 0123456789\n"
    let baseScalars = Array(base.unicodeScalars)
    var out = String()
    out.reserveCapacity(length)
    var i = 0
    while i < length {
        let take = min(baseScalars.count, length - i)
        out.unicodeScalars.append(contentsOf: baseScalars[0..<take])
        i += take
    }
    return out
}

func resetField(_ field: AXUIElement, to text: String = "") {
    _ = AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, text as CFString)
    var endRange = CFRange(location: text.utf16.count, length: 0)
    if let r = AXValueCreate(.cfRange, &endRange) {
        _ = AXUIElementSetAttributeValue(field, kAXSelectedTextRangeAttribute as CFString, r)
    }
}

guard AXIsProcessTrusted() else {
    print("ERROR: AXIsProcessTrusted is false")
    exit(1)
}
guard let padApp = NSRunningApplication.runningApplications(withBundleIdentifier: "local.typex.testpad").first else {
    print("ERROR: TypeX Test Pad not running")
    exit(1)
}
padApp.activate()
Thread.sleep(forTimeInterval: 0.4)

let root = AXUIElementCreateApplication(padApp.processIdentifier)
AXUIElementSetMessagingTimeout(root, 10.0)
guard let focusedObj = readAttr(root, kAXFocusedUIElementAttribute),
      CFGetTypeID(focusedObj) == AXUIElementGetTypeID() else {
    print("ERROR: could not pin Test Pad field")
    exit(1)
}
let field = focusedObj as! AXUIElement
AXUIElementSetMessagingTimeout(field, 10.0)

let phase = CommandLine.arguments.dropFirst().first ?? "bench"

if phase == "bench" {
    let lengths = [10_000, 100_000, 1_000_000]
    let trials = 5

    for method in PrototypeMethod.allCases {
        for length in lengths {
            // Baseline-256 on 1,000,000 chars performs 3,907 full readbacks (O(N^2), several minutes per trial).
            // Skip >100k for Baseline-256 unless explicitly requested.
            if method == .baseline256 && length > 100_000 {
                print("SKIP method=\(method.rawValue) length=\(length) (O(N^2) exceeds target latency budget)")
                continue
            }
            let payload = makePassage(length: length)
            var times: [Double] = []
            var wpms: [Double] = []
            var pings: [Double] = []
            var allExact = true
            var rssLast = 0.0

            for t in 1...trials {
                resetField(field)
                Thread.sleep(forTimeInterval: 0.05)
                guard let res = deliver(method: method, app: padApp, root: root, field: field, prefix: "", payload: payload) else {
                    print("FAIL_PRECHECK method=\(method.rawValue) length=\(length) trial=\(t)")
                    allExact = false
                    continue
                }
                let tPing0 = nowMs()
                _ = readAttr(field, kAXNumberOfCharactersAttribute)
                let pingMs = nowMs() - tPing0
                let cps = Double(length) / (res.elapsedMs / 1000.0)
                let wpm = (cps * 60.0) / 5.0
                rssLast = processRssMb(pid: padApp.processIdentifier)
                times.append(res.elapsedMs)
                wpms.append(wpm)
                pings.append(pingMs)
                if !res.exact { allExact = false }
                print(String(
                    format: "TRIAL | %@ | len=%7d | t=%d | time=%.2fms | cps=%.0f | wpm=%.0f | exact=%@ | miss=%d | dup=%d | rss=%.1fMB | ping=%.2fms",
                    method.rawValue, length, t, res.elapsedMs, cps, wpm, res.exact ? "true" : "false",
                    res.missing, res.duplicate, rssLast, pingMs
                ))
            }
            if !times.isEmpty {
                let meanMs = times.reduce(0, +) / Double(times.count)
                let minWpm = wpms.min() ?? 0
                let meanWpm = wpms.reduce(0, +) / Double(wpms.count)
                let meanPing = pings.reduce(0, +) / Double(pings.count)
                print(String(
                    format: "SUMMARY | %@ | len=%7d | meanMs=%.2f | meanWpm=%.0f | minWpm=%.0f | allExact=%@ | rss=%.1fMB | meanPing=%.2fms",
                    method.rawValue, length, meanMs, meanWpm, minWpm, allExact ? "true" : "false", rssLast, meanPing
                ))
            }
        }
    }
} else if phase == "verify" {
    let cases: [(name: String, prefix: String, payload: String)] = [
        ("ASCII", "", "the quick brown fox jumps over the lazy dog 0123456789"),
        ("Unicode", "", "a🌒é漢字🚀 café naïve Ω≈ç√∫˜µ≤≥÷"),
        ("Newlines", "", "line one\nline two\n\nline four\n"),
        ("Repeated", "", String(repeating: "a", count: 50_000)),
        ("Long-100k", "", makePassage(length: 100_000)),
        ("Long-1M", "", makePassage(length: 1_000_000)),
        ("Existing-100k+100k", makePassage(length: 100_000), makePassage(length: 100_000)),
    ]
    for method in [PrototypeMethod.batched64k, .singleSelectedText, .bulkAXValue] {
        for c in cases {
            resetField(field, to: c.prefix)
            Thread.sleep(forTimeInterval: 0.03)
            let res = deliver(method: method, app: padApp, root: root, field: field, prefix: c.prefix, payload: c.payload)
            let ok = res?.exact ?? false
            print(String(
                format: "VERIFY | %@ | case=%-18s | ok=%@ | time=%.2fms | miss=%d | dup=%d",
                method.rawValue, (c.name as NSString).utf8String!, ok ? "true" : "false",
                res?.elapsedMs ?? -1, res?.missing ?? -1, res?.duplicate ?? -1
            ))
            guard ok else {
                print("STRICT VERIFICATION FAILED for \(method.rawValue) on \(c.name)")
                exit(1)
            }
        }
    }
}
