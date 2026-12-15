import AppKit
import ApplicationServices
import WebKit

// Phase 1 Audit:
// 1. Measures pure WKScriptMessageHandlerWithReply round-trip latency.
// 2. Inspects supported AX attributes/parameterized attributes on TypeX Test Pad.
// 3. Measures per-stage AX IPC, insertion, and full readback timings up to 1,000,000 chars.

final class BridgeProbe: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    var window: NSWindow!
    var view: WKWebView!

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "bench")
        view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        window = NSWindow(
            contentRect: NSRect(x: 40, y: 40, width: 300, height: 200),
            styleMask: [.titled],
            backing: .buffered,
            defer: false
        )
        window.contentView = view
        view.loadHTMLString("<html><body>ok</body></html>", baseURL: nil)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let body = message.body as? [String: Any]
        let text = body?["text"] as? String ?? ""
        replyHandler(["len": text.utf8.count], nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        view.callAsyncJavaScript("""
        async function bench(size, iters) {
          const text = 'a'.repeat(size);
          const times = [];
          for (let i = 0; i < iters; i++) {
            const t0 = performance.now();
            await window.webkit.messageHandlers.bench.postMessage({ text });
            times.push(performance.now() - t0);
          }
          const sum = times.reduce((a, b) => a + b, 0);
          return { size, iters, meanMs: Number((sum / iters).toFixed(4)), maxMs: Number(Math.max(...times).toFixed(4)) };
        }
        return [await bench(1, 200), await bench(256, 200), await bench(10000, 100)];
        """, arguments: [:], in: nil, in: .page) { result in
            print("WK_BRIDGE_LATENCY:", result)
            NSApp.stop(nil)
            // Send dummy event so NSApp.run() exits immediately
            let ev = NSEvent.otherEvent(with: .applicationDefined, location: .zero, modifierFlags: [],
                                        timestamp: 0, windowNumber: 0, context: nil, subtype: 0, data1: 0, data2: 0)!
            NSApp.postEvent(ev, atStart: true)
        }
    }
}

func runBridgeProbe() {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let probe = BridgeProbe()
    app.delegate = probe
    app.run()
}

func runAXAudit() {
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
    AXUIElementSetMessagingTimeout(root, 5.0)
    var focusedObj: CFTypeRef?
    guard AXUIElementCopyAttributeValue(root, kAXFocusedUIElementAttribute as CFString, &focusedObj) == .success,
          let focusedObj else {
        print("ERROR: failed to get focused AX element")
        exit(1)
    }
    let field = focusedObj as! AXUIElement
    AXUIElementSetMessagingTimeout(field, 5.0)

    var attrNames: CFArray?
    if AXUIElementCopyAttributeNames(field, &attrNames) == .success, let names = attrNames as? [String] {
        var settableNames: [String] = []
        for n in names {
            var s = DarwinBoolean(false)
            if AXUIElementIsAttributeSettable(field, n as CFString, &s) == .success, s.boolValue {
                settableNames.append(n)
            }
        }
        print("AX_ATTRIBUTES:", names)
        print("AX_SETTABLE_ATTRIBUTES:", settableNames)
    }
    var paramNames: CFArray?
    if AXUIElementCopyParameterizedAttributeNames(field, &paramNames) == .success, let pnames = paramNames as? [String] {
        print("AX_PARAM_ATTRIBUTES:", pnames)
    }

    func nowMs() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0 }
    func readAttr(_ key: String) -> CFTypeRef? {
        var val: CFTypeRef?
        guard AXUIElementCopyAttributeValue(field, key as CFString, &val) == .success else { return nil }
        return val
    }

    // Measure checkFocus + atEnd + readBefore + write(chunk) + readAfter at baseline sizes
    for docSize in [0, 10_000, 100_000, 1_000_000] {
        let base = String(repeating: "x", count: docSize)
        let tSet0 = nowMs()
        let setErr = AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, base as CFString)
        let tSet1 = nowMs()
        if setErr != .success {
            print("AX_SET_VALUE_FAILED at \(docSize): err=\(setErr.rawValue)")
            continue
        }
        var endRange = CFRange(location: docSize, length: 0)
        _ = AXUIElementSetAttributeValue(field, kAXSelectedTextRangeAttribute as CFString, AXValueCreate(.cfRange, &endRange)!)

        var focusSum = 0.0, rangeSum = 0.0, readBeforeSum = 0.0, insert256Sum = 0.0, readAfterSum = 0.0
        let iters = docSize >= 1_000_000 ? 3 : 5
        let chunk = String(repeating: "a", count: 256)
        for _ in 0..<iters {
            let t0 = nowMs()
            _ = readAttr(kAXFocusedUIElementAttribute)
            var pid: pid_t = 0
            _ = AXUIElementGetPid(field, &pid)
            let t1 = nowMs()
            _ = readAttr(kAXSelectedTextRangeAttribute)
            let t2 = nowMs()
            _ = readAttr(kAXValueAttribute)
            let t3 = nowMs()
            _ = AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute as CFString, chunk as CFString)
            let t4 = nowMs()
            _ = readAttr(kAXValueAttribute)
            let t5 = nowMs()

            focusSum += (t1 - t0)
            rangeSum += (t2 - t1)
            readBeforeSum += (t3 - t2)
            insert256Sum += (t4 - t3)
            readAfterSum += (t5 - t4)
        }
        let d = Double(iters)
        print(String(
            format: "DOC=%7d | bulkSetValue=%.2fms | focus=%.3fms | atEnd=%.3fms | readBefore=%.3fms | insert256=%.3fms | readAfter=%.3fms",
            docSize, tSet1 - tSet0, focusSum / d, rangeSum / d, readBeforeSum / d, insert256Sum / d, readAfterSum / d
        ))
    }
}

runBridgeProbe()
runAXAudit()
