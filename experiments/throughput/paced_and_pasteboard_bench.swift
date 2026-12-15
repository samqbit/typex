import AppKit
import ApplicationServices

func nowMs() -> Double {
    Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
}

func readAttr(_ el: AXUIElement, _ key: String) -> CFTypeRef? {
    var val: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, key as CFString, &val) == .success else { return nil }
    return val
}

func findMenuItem(_ el: AXUIElement, title targetTitle: String) -> AXUIElement? {
    var titleObj: CFTypeRef?
    if AXUIElementCopyAttributeValue(el, kAXRoleAttribute as CFString, &titleObj) == .success,
       (titleObj as? String) == kAXMenuItemRole {
        var nameObj: CFTypeRef?
        if AXUIElementCopyAttributeValue(el, kAXTitleAttribute as CFString, &nameObj) == .success,
           (nameObj as? String) == targetTitle {
            return el
        }
    }
    var childrenObj: CFTypeRef?
    if AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &childrenObj) == .success,
       let children = childrenObj as? [AXUIElement] {
        for c in children {
            if let found = findMenuItem(c, title: targetTitle) { return found }
        }
    }
    return nil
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

func exactUtf8Match(_ actual: String, _ prefix: String, _ payload: String) -> Bool {
    let p = prefix.utf8.count
    return actual.utf8.count == p + payload.utf8.count
        && actual.utf8.starts(with: prefix.utf8)
        && actual.utf8.dropFirst(p).elementsEqual(payload.utf8)
}

func runPaced50kTest(prefillLen: Int) {
    guard let padApp = NSRunningApplication.runningApplications(withBundleIdentifier: "local.typex.testpad").first else {
        print("TypeX Test Pad not running")
        exit(1)
    }
    padApp.activate()
    Thread.sleep(forTimeInterval: 0.4)
    let root = AXUIElementCreateApplication(padApp.processIdentifier)
    AXUIElementSetMessagingTimeout(root, 5.0)
    let field = readAttr(root, kAXFocusedUIElementAttribute) as! AXUIElement
    AXUIElementSetMessagingTimeout(field, 5.0)

    let targetWpm = 50_000.0
    let durationMs = 5_000.0 // 5s window -> 20,833 chars
    let totalSlots = Int(floor((durationMs * targetWpm) / 12_000.0))
    let intervalMs = 12_000.0 / targetWpm // 0.24 ms
    let payload = makePassage(length: totalSlots)
    let scalars = Array(payload.unicodeScalars)
    let prefix = prefillLen > 0 ? makePassage(length: prefillLen) : ""

    for trial in 1...5 {
        _ = AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, prefix as CFString)
        var endRange = CFRange(location: prefix.utf16.count, length: 0)
        _ = AXUIElementSetAttributeValue(field, kAXSelectedTextRangeAttribute as CFString, AXValueCreate(.cfRange, &endRange)!)
        Thread.sleep(forTimeInterval: 0.05)

        var running = prefix
        var sent = 0
        var batches = 0
        var maxWriteMs = 0.0
        var writeSumMs = 0.0
        var failed = false
        let tStart = nowMs()

        // Step on 20 ms ticks (<= 256 chars per batch, matching scheduler batch cap)
        while sent < totalSlots {
            let elapsed = nowMs() - tStart
            if elapsed >= durationMs {
                failed = true
                break
            }
            let due = min(totalSlots, Int(floor(elapsed / intervalMs + 0.5)))
            let count = min(256, max(0, due - sent))
            if count > 0 {
                var chunk = ""
                chunk.unicodeScalars.append(contentsOf: scalars[sent..<(sent + count)])
                let tw0 = nowMs()
                let err = AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute as CFString, chunk as CFString)
                let after = readAttr(field, kAXValueAttribute) as? String
                let tw1 = nowMs()
                let wMs = tw1 - tw0
                writeSumMs += wMs
                maxWriteMs = max(maxWriteMs, wMs)
                batches += 1
                guard err == .success, let after, exactUtf8Match(after, running, chunk) else {
                    failed = true
                    break
                }
                running = after
                sent += count
            } else {
                Thread.sleep(forTimeInterval: 0.005)
            }
        }
        // Wait until end of 5s window if all sent early
        while nowMs() - tStart < durationMs {
            Thread.sleep(forTimeInterval: 0.002)
        }
        let totalElapsedMs = nowMs() - tStart
        let exact = !failed && exactUtf8Match(running, prefix, payload)
        let cps = Double(sent) / (totalElapsedMs / 1000.0)
        let wpm = (cps * 60.0) / 5.0
        print(String(
            format: "PACED_50K | prefill=%6d | t=%d | sent=%5d/%5d | time=%.2fms | cps=%.1f | wpm=%.1f | exact=%@ | batches=%d | meanWrite=%.2fms | maxWrite=%.2fms",
            prefillLen, trial, sent, totalSlots, totalElapsedMs, cps, wpm, exact ? "true" : "false",
            batches, writeSumMs / Double(max(1, batches)), maxWriteMs
        ))
    }
}

func runPasteboardTextEditTest() {
    guard let teApp = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.TextEdit").first else {
        print("TextEdit not running")
        return
    }
    teApp.activate()
    Thread.sleep(forTimeInterval: 0.5)
    let root = AXUIElementCreateApplication(teApp.processIdentifier)
    AXUIElementSetMessagingTimeout(root, 5.0)
    guard let fieldObj = readAttr(root, kAXFocusedUIElementAttribute),
          CFGetTypeID(fieldObj) == AXUIElementGetTypeID() else {
        print("TextEdit has no focused text area")
        return
    }
    let field = fieldObj as! AXUIElement
    AXUIElementSetMessagingTimeout(field, 5.0)

    guard let menuBarObj = readAttr(root, kAXMenuBarAttribute),
          CFGetTypeID(menuBarObj) == AXUIElementGetTypeID(),
          let pasteItem = findMenuItem(menuBarObj as! AXUIElement, title: "Paste") else {
        print("TextEdit Paste AXMenuItem not found")
        return
    }

    let previousClip = NSPasteboard.general.string(forType: .string)
    for length in [10_000, 100_000] {
        let payload = makePassage(length: length)
        for trial in 1...5 {
            _ = AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, "" as CFString)
            var endRange = CFRange(location: 0, length: 0)
            _ = AXUIElementSetAttributeValue(field, kAXSelectedTextRangeAttribute as CFString, AXValueCreate(.cfRange, &endRange)!)
            Thread.sleep(forTimeInterval: 0.05)

            let t0 = nowMs()
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(payload, forType: .string)
            let pErr = AXUIElementPerformAction(pasteItem, kAXPressAction as CFString)
            // Poll briefly until TextEdit finishes processing Paste or timeout
            var after = ""
            var matched = false
            let deadline = nowMs() + 2000.0
            while nowMs() < deadline {
                if let val = readAttr(field, kAXValueAttribute) as? String, exactUtf8Match(val, "", payload) {
                    after = val
                    matched = true
                    break
                }
                Thread.sleep(forTimeInterval: 0.002)
            }
            let elapsed = nowMs() - t0
            let cps = Double(length) / (elapsed / 1000.0)
            let wpm = (cps * 60.0) / 5.0
            print(String(
                format: "PASTE_AX_MENU | TextEdit | len=%6d | t=%d | err=%d | time=%.2fms | cps=%.0f | wpm=%.0f | exact=%@ | gotLen=%d",
                length, trial, pErr.rawValue, elapsed, cps, wpm, matched ? "true" : "false", after.utf8.count
            ))
        }
    }
    NSPasteboard.general.clearContents()
    if let previousClip { NSPasteboard.general.setString(previousClip, forType: .string) }
}

let mode = CommandLine.arguments.dropFirst().first ?? "paced"
if mode == "paced0" { runPaced50kTest(prefillLen: 0) }
else if mode == "paced100k" { runPaced50kTest(prefillLen: 100_000) }
else if mode == "paste" { runPasteboardTextEditTest() }
