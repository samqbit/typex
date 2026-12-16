import AppKit
import WebKit

let entry = URL(string: "typex://bundle/index.html")!

// Serve only the compiled, bundled files. No network listener or remote navigation.
final class Assets: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let types = ["html":"text/html", "js":"text/javascript", "css":"text/css",
                     "woff2":"font/woff2", "svg":"image/svg+xml"]
        let root = Bundle.main.resourceURL!.appendingPathComponent("web").resolvingSymlinksInPath()
        guard let url = task.request.url, url.host == "bundle", let type = types[url.pathExtension] else {
            task.didFailWithError(URLError(.unsupportedURL)); return
        }
        let file = root.appendingPathComponent(url.path).standardizedFileURL.resolvingSymlinksInPath()
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist)); return
        }
        task.didReceive(URLResponse(url: url, mimeType: type, expectedContentLength: data.count, textEncodingName: nil))
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

final class Host: NSObject, NSApplicationDelegate, WKScriptMessageHandlerWithReply, WKNavigationDelegate, NSWindowDelegate {
    private var window: NSWindow!
    private var view: WKWebView!
    private var panel: RunPanel!
    private var destination: Destination?
    private var cgDriver: CGEventKeyboardDriver?
    private var cgTarget: Target?
    private var lastCgTelemetry: Payload?
    private var name = ""
    private var run: String?
    private var pending: Substring = ""
    private var isBulkRun = false
    private var isHumanRun = false
    private var isLiveOcrRun = false
    private var isCgEventRun = false
    private var liveOcrTypingMode = "external"
    private var humanRequiresRangeEdit = false
    private var bulkAuthorizedText = ""
    private var cgAuthorizedText = ""
    private var phase = "idle"
    private var timer: Timer?
    private var activity: NSObjectProtocol?
    private var scheduledTimers: [String: DispatchSourceTimer] = [:]
    private let liveCapture = LiveCaptureManager()
    private let regionPicker = RegionPickerController()
    private let smoke = CommandLine.arguments.contains("--smoke")

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "typex")
        config.setURLSchemeHandler(Assets(), forURLScheme: "typex")
        view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        window = NSWindow(contentRect: NSRect(x: 70,y: 65,width: 1150,height: 800),
                          styleMask: [.titled,.closable,.miniaturizable,.resizable],backing: .buffered,defer: false)
        window.title = "TypeX"
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentView = view
        let menu = NSMenu()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Quit TypeX", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = appMenu
        let edit = NSMenu(title: "Edit")
        for (title, key, action) in [("Copy","c","copy:"),("Paste","v","paste:"),("Cut","x","cut:"),("Select All","a","selectAll:")] {
            edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        menu.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = edit
        NSApp.mainMenu = menu
        panel = RunPanel()
        panel.action = { [weak self] in self?.toggle() }
        panel.stop = { [weak self] in self?.end("stop") }
        liveCapture.onEvent = { [weak self] payload in
            DispatchQueue.main.async {
                guard let self, let data = try? JSONSerialization.data(withJSONObject: payload) else { return }
                let json = String(decoding: data, as: UTF8.self)
                self.view.evaluateJavaScript("window.dispatchEvent(new CustomEvent('typex-ocr',{detail:\(json)}))")
            }
        }
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(frontChanged),
            name: NSWorkspace.didActivateApplicationNotification, object: nil)
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(sleeping),
            name: NSWorkspace.willSleepNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(appBecameActive),
            name: NSApplication.didBecomeActiveNotification, object: nil)
        if !smoke { window.makeKeyAndOrderFront(nil) }
        view.load(URLRequest(url: entry))
    }

    func windowWillClose(_ notification: Notification) { liveCapture.stopCapture(); end(); NSApp.terminate(nil) }
    func windowWillMiniaturize(_ notification: Notification) { end("stop") }
    func applicationWillHide(_ notification: Notification) { end("stop") }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { end() }
    @objc private func sleeping() { end("stop") }
    @objc private func appBecameActive() {
        view.evaluateJavaScript("window.dispatchEvent(new CustomEvent('typex-app-active'))")
    }
    @objc private func frontChanged() {
        if phase == "active" || phase == "paused" { monitor() }
    }
    private func connectedTargetInfo() -> Payload? {
        if let destination, !destination.app.isTerminated {
            var info = destination.target.info
            info["mode"] = isHumanRun ? "human" : (isBulkRun ? "bulk" : (isLiveOcrRun ? "ocr" : "external"))
            return info
        }
        if let cgTarget, let app = cgTarget.application, !app.isTerminated {
            var info = cgTarget.info
            info["mode"] = isHumanRun ? "human" : (isBulkRun ? "bulk" : (isLiveOcrRun ? "ocr" : "external"))
            info["transport"] = "cgevent"
            info["supportsCorrection"] = true
            return info
        }
        return nil
    }
    private func event(_ action: String) {
        guard let run else { return }
        let data = try! JSONSerialization.data(withJSONObject: ["run": run, "action": action])
        view.evaluateJavaScript("window.dispatchEvent(new CustomEvent('typex-control',{detail:" + String(decoding: data, as: UTF8.self) + "}))")
    }
    private func end(_ action: String? = nil) {
        if let action { event(action) }
        timer?.invalidate()
        timer = nil
        for (_, source) in scheduledTimers { source.cancel() }
        scheduledTimers.removeAll()
        if let activity {
            ProcessInfo.processInfo.endActivity(activity)
            self.activity = nil
        }
        panel.orderOut(nil)
        destination?.releaseField()
        if let cgDriver {
            if let action { cgDriver.markAborted("host_end:\(action)") }
            cgDriver.releaseSession()
            lastCgTelemetry = cgDriver.telemetryPayload()
        }
        cgDriver = nil
        run = nil
        pending = ""
        isBulkRun = false
        isHumanRun = false
        isLiveOcrRun = false
        isCgEventRun = false
        liveOcrTypingMode = "external"
        humanRequiresRangeEdit = false
        bulkAuthorizedText = ""
        cgAuthorizedText = ""
        phase = "idle"
    }
    private func monitor() {
        guard run != nil else { return }
        do {
            guard panel.isVisible, !NSApp.isHidden, !window.isMiniaturized else { throw Failure.cancelled }
            if phase != "armed" {
                if isCgEventRun { try cgDriver?.checkFocus() }
                else { try destination?.checkFocus() }
            }
        } catch { end((error as? Failure ?? .focus).rawValue) }
    }

    private func toggle() {
        guard run != nil else { return }
        if isCgEventRun {
            guard let cgDriver else { return }
            do {
                switch phase {
                case "armed":
                    try cgDriver.pinTarget()
                    phase = "active"
                    panel.display(name, "Active (CGEvent)")
                    event("begin")
                case "active":
                    event("pause")
                case "paused":
                    try cgDriver.checkFocus()
                    phase = "active"
                    panel.display(name, "Active (CGEvent)")
                    event("resume")
                default: break
                }
            } catch { end((error as? Failure ?? .focus).rawValue) }
            return
        }
        guard let destination else { return }
        do {
            switch phase {
            case "armed":
                try destination.pin(
                    timeout: isBulkRun ? 5.0 : (isHumanRun ? 0.25 : 0.15),
                    requireRangeEdit: humanRequiresRangeEdit
                )
                phase = "active"
                panel.display(name, "Active")
                event("begin")
            case "active":
                event("pause")
            case "paused":
                try destination.checkFocus()
                phase = "active"
                panel.display(name, "Active")
                event("resume")
            default: break
            }
        } catch { end((error as? Failure ?? .focus).rawValue) }
    }

    private func handle(_ request: Payload) throws -> Payload {
        let token = request["run"] as? String
        switch request["op"] as? String {
        case "inspect":
            let layout = CgEventLayout.currentInputSource()
            var out: Payload = [
                "granted": AXIsProcessTrusted(),
                "postEventGranted": CGPreflightPostEventAccess(),
                "layoutId": layout.id,
                "layoutName": layout.name,
                "layoutSupported": layout.supported,
                "targets": Target.supported.map { $0.info },
            ]
            if let connected = connectedTargetInfo() {
                out["connectedTarget"] = connected
            }
            return out
        case "requestPermission":
            let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
            let granted = AXIsProcessTrustedWithOptions(options)
            if !granted, let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
                NSWorkspace.shared.open(url)
            }
            let layout = CgEventLayout.currentInputSource()
            var out: Payload = [
                "granted": granted,
                "postEventGranted": CGPreflightPostEventAccess(),
                "layoutId": layout.id,
                "layoutName": layout.name,
                "layoutSupported": layout.supported,
                "targets": Target.supported.map { $0.info },
            ]
            if let connected = connectedTargetInfo() {
                out["connectedTarget"] = connected
            }
            return out
        case "openSystemSettings":
            let section = (request["section"] as? String) ?? "accessibility"
            let urlString: String
            switch section {
            case "postEvent":
                urlString = "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent"
            case "screenRecording":
                urlString = "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
            default:
                urlString = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
            }
            let opened = URL(string: urlString).map { NSWorkspace.shared.open($0) } ?? false
            return ["opened": opened]
        case "connect":
            guard run == nil, let target = Target.supported.first(where: { $0.id == request["id"] as? String }) else { throw Failure.unavailable }
            if (request["transport"] as? String) == "cgevent" {
                guard CGPreflightPostEventAccess(), AXIsProcessTrusted() else { throw Failure.permission }
                guard CgEventLayout.currentInputSource().supported else { throw Failure.unsupported }
                guard target.application != nil else { throw Failure.unavailable }
                cgTarget = target
                destination = nil
                lastCgTelemetry = nil
                name = target.name
            } else {
                destination = try Destination(target: target)
                cgTarget = nil
                name = target.name
            }
        case "arm":
            guard !smoke, run == nil, let token, !token.isEmpty,
                  let text = request["text"] as? String, !text.isEmpty, request["authorized"] as? Bool == true
            else { throw Failure.unauthorized }
            isBulkRun = false
            isHumanRun = false
            isLiveOcrRun = false
            bulkAuthorizedText = ""
            if (request["transport"] as? String) == "cgevent" || (destination == nil && cgTarget != nil) {
                guard let cgTarget else { throw Failure.unauthorized }
                guard CGPreflightPostEventAccess(), AXIsProcessTrusted() else { throw Failure.permission }
                guard CgEventLayout.currentInputSource().supported else { throw Failure.unsupported }
                guard CgEventLayout.validateText(text).isEmpty else { throw Failure.unsupported }
                guard let app = cgTarget.application, !app.isTerminated else { throw Failure.unavailable }
                lastCgTelemetry = nil
                cgDriver = try CGEventKeyboardDriver(target: cgTarget, minIntervalMs: 20.0)
                isCgEventRun = true
                cgAuthorizedText = text
                panel.display(name, "Focus editable editor, then click Begin (CGEvent)")
            } else {
                guard let destination else { throw Failure.unauthorized }
                guard AXIsProcessTrusted() else { throw Failure.permission }
                guard !destination.app.isTerminated else { throw Failure.unavailable }
                isCgEventRun = false
                panel.display(name, "Focus editor, then click Begin")
            }
            phase = "armed"
            run = token
            pending = text[...]
            if activity == nil {
                activity = ProcessInfo.processInfo.beginActivity(
                    options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
                    reason: "TypeX external typing session"
                )
            }
            timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.monitor() }
        case "armBulk":
            guard !smoke, run == nil, let token, !token.isEmpty,
                  let text = request["text"] as? String, !text.isEmpty, request["authorized"] as? Bool == true
            else { throw Failure.unauthorized }
            isBulkRun = true
            isHumanRun = false
            isLiveOcrRun = false
            bulkAuthorizedText = text
            if (request["transport"] as? String) == "cgevent" || (destination == nil && cgTarget != nil) {
                guard let cgTarget else { throw Failure.unauthorized }
                guard CGPreflightPostEventAccess(), AXIsProcessTrusted() else { throw Failure.permission }
                guard CgEventLayout.currentInputSource().supported else { throw Failure.unsupported }
                guard CgEventLayout.validateText(text).isEmpty else { throw Failure.unsupported }
                guard let app = cgTarget.application, !app.isTerminated else { throw Failure.unavailable }
                lastCgTelemetry = nil
                cgDriver = try CGEventKeyboardDriver(target: cgTarget, minIntervalMs: 20.0)
                isCgEventRun = true
                cgAuthorizedText = text
                panel.display(name, "Focus editable editor, then click Begin (CGEvent Bulk)")
            } else {
                guard let destination else { throw Failure.unauthorized }
                guard AXIsProcessTrusted() else { throw Failure.permission }
                guard !destination.app.isTerminated else { throw Failure.unavailable }
                isCgEventRun = false
                panel.display(name, "Focus editor, then click Begin (Bulk)")
            }
            phase = "armed"
            run = token
            pending = text[...]
            if activity == nil {
                activity = ProcessInfo.processInfo.beginActivity(
                    options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
                    reason: "TypeX bulk text insertion"
                )
            }
            timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.monitor() }
        case "armHuman":
            guard !smoke, run == nil, let token, !token.isEmpty,
                  let text = request["text"] as? String, !text.isEmpty,
                  request["authorized"] as? Bool == true
            else { throw Failure.unauthorized }
            isBulkRun = false
            isHumanRun = true
            isLiveOcrRun = false
            humanRequiresRangeEdit = request["correctionEnabled"] as? Bool ?? false
            bulkAuthorizedText = text
            if (request["transport"] as? String) == "cgevent" || (destination == nil && cgTarget != nil) {
                guard let cgTarget else { throw Failure.unauthorized }
                guard CGPreflightPostEventAccess(), AXIsProcessTrusted() else { throw Failure.permission }
                guard CgEventLayout.currentInputSource().supported else { throw Failure.unsupported }
                guard CgEventLayout.validateText(text).isEmpty else { throw Failure.unsupported }
                guard let app = cgTarget.application, !app.isTerminated else { throw Failure.unavailable }
                lastCgTelemetry = nil
                cgDriver = try CGEventKeyboardDriver(target: cgTarget, minIntervalMs: 20.0)
                isCgEventRun = true
                cgAuthorizedText = text
                panel.display(name, "Focus editable editor, then click Begin (CGEvent Human)")
            } else {
                guard let destination else { throw Failure.unauthorized }
                guard AXIsProcessTrusted() else { throw Failure.permission }
                guard !destination.app.isTerminated else { throw Failure.unavailable }
                isCgEventRun = false
                panel.display(name, "Focus editor, then click Begin (Human)")
            }
            phase = "armed"
            run = token
            pending = ""
            if activity == nil {
                activity = ProcessInfo.processInfo.beginActivity(
                    options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
                    reason: "TypeX human typing simulation"
                )
            }
            timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.monitor() }
        case "armLiveOcr":
            guard !smoke, run == nil, let token, !token.isEmpty,
                  request["authorized"] as? Bool == true
            else { throw Failure.unauthorized }
            let typingMode = (request["typingMode"] as? String) == "human" ? "human" : "external"
            isBulkRun = false
            isLiveOcrRun = true
            liveOcrTypingMode = typingMode
            isHumanRun = typingMode == "human"
            humanRequiresRangeEdit = isHumanRun && (request["correctionEnabled"] as? Bool ?? false)
            bulkAuthorizedText = ""
            if (request["transport"] as? String) == "cgevent" || (destination == nil && cgTarget != nil) {
                guard let cgTarget else { throw Failure.unauthorized }
                guard CGPreflightPostEventAccess(), AXIsProcessTrusted() else { throw Failure.permission }
                guard CgEventLayout.currentInputSource().supported else { throw Failure.unsupported }
                guard let app = cgTarget.application, !app.isTerminated else { throw Failure.unavailable }
                lastCgTelemetry = nil
                cgDriver = try CGEventKeyboardDriver(target: cgTarget, minIntervalMs: 20.0)
                isCgEventRun = true
                cgAuthorizedText = ""
                panel.display(name, "Focus editable editor, then click Begin (CGEvent Live OCR)")
            } else {
                guard let destination else { throw Failure.unauthorized }
                guard AXIsProcessTrusted() else { throw Failure.permission }
                guard !destination.app.isTerminated else { throw Failure.unavailable }
                isCgEventRun = false
                panel.display(name, "Focus editor, then click Begin (Live OCR)")
            }
            phase = "armed"
            run = token
            pending = ""
            if activity == nil {
                activity = ProcessInfo.processInfo.beginActivity(
                    options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
                    reason: "TypeX Live OCR delivery"
                )
            }
            timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.monitor() }
        case "liveOcrAuthorizeSegment":
            guard let run, isLiveOcrRun, token == run, (phase == "active" || phase == "paused"),
                  (destination != nil || cgDriver != nil), panel.isVisible, !NSApp.isHidden, !window.isMiniaturized,
                  let text = request["text"] as? String, !text.isEmpty
            else { throw Failure.unauthorized }
            if isCgEventRun {
                guard CgEventLayout.validateText(text).isEmpty else { throw Failure.unsupported }
            }
            if liveOcrTypingMode == "external" {
                pending = Substring(String(pending) + text)
            }
            return ["authorized": true, "chars": text.unicodeScalars.count]
        case "liveOcrCommitSegment":
            guard let run, isLiveOcrRun, token == run, (phase == "active" || phase == "paused"),
                  panel.isVisible, !NSApp.isHidden, !window.isMiniaturized
            else { throw Failure.unauthorized }
            if isCgEventRun, let cgDriver {
                cgDriver.commitLiveSegmentBaseline()
                return ["committed": true]
            }
            guard let destination else { throw Failure.unauthorized }
            destination.commitLiveSegmentBaseline()
            return ["committed": true]
        case "liveOcrClearPending":
            guard let run, isLiveOcrRun, token == run else { throw Failure.unauthorized }
            pending = ""
            return ["cleared": true]
        case "ocrStatus":
            return [
                "screenPermission": liveCapture.hasPermission(),
                "granted": AXIsProcessTrusted(),
                "targets": Target.supported.map { $0.info },
            ]
        case "ocrRequestPermission":
            let screenGranted = liveCapture.requestPermission()
            return [
                "screenPermission": screenGranted,
                "granted": AXIsProcessTrusted(),
                "targets": Target.supported.map { $0.info },
            ]
        case "ocrPauseCapture":
            liveCapture.pauseCapture()
        case "ocrResumeCapture":
            liveCapture.resumeCapture()
        case "ocrStopCapture":
            liveCapture.stopCapture()
        case "cgeventInspect":
            let layout = CgEventLayout.currentInputSource()
            var out: Payload = [
                "postEventGranted": CGPreflightPostEventAccess(),
                "granted": AXIsProcessTrusted(),
                "layoutId": layout.id,
                "layoutName": layout.name,
                "layoutSupported": layout.supported,
                "targets": Target.supported.map { $0.info },
                "compatibilityMatrix": CgEventLayout.compatibilityMatrix(),
            ]
            if let connected = connectedTargetInfo() {
                out["connectedTarget"] = connected
            }
            return out
        case "cgeventRequestPermission":
            let postGranted = CGRequestPostEventAccess()
            if !postGranted, let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent") {
                NSWorkspace.shared.open(url)
            }
            let layout = CgEventLayout.currentInputSource()
            return [
                "postEventGranted": postGranted,
                "granted": AXIsProcessTrusted(),
                "layoutId": layout.id,
                "layoutName": layout.name,
                "layoutSupported": layout.supported,
                "targets": Target.supported.map { $0.info },
                "compatibilityMatrix": CgEventLayout.compatibilityMatrix(),
            ]
        case "cgeventConnect":
            guard run == nil, let target = Target.supported.first(where: { $0.id == request["id"] as? String }) else {
                throw Failure.unavailable
            }
            guard CGPreflightPostEventAccess(), AXIsProcessTrusted() else { throw Failure.permission }
            guard CgEventLayout.currentInputSource().supported else { throw Failure.unsupported }
            guard target.application != nil else { throw Failure.unavailable }
            cgTarget = target
            lastCgTelemetry = nil
            name = target.name
        case "armCgEvent":
            guard !smoke, run == nil, let cgTarget, let token, !token.isEmpty,
                  let text = request["text"] as? String, !text.isEmpty,
                  request["authorized"] as? Bool == true
            else { throw Failure.unauthorized }
            guard CGPreflightPostEventAccess(), AXIsProcessTrusted() else { throw Failure.permission }
            guard CgEventLayout.currentInputSource().supported else { throw Failure.unsupported }
            guard CgEventLayout.validateText(text).isEmpty else { throw Failure.unsupported }
            guard let app = cgTarget.application, !app.isTerminated else { throw Failure.unavailable }

            let profile = (request["profile"] as? String) == "standard" ? "standard" : "arena"
            let requestedWpm = (request["requestedWpm"] as? NSNumber)?.doubleValue ?? 30.0
            let authEscalationWpm = (request["authorizedEscalationWpm"] as? NSNumber)?.doubleValue
            if profile == "arena" {
                guard requestedWpm >= 10.0, requestedWpm <= 40.0 else { throw Failure.unauthorized }
                if requestedWpm > 30.0, authEscalationWpm != requestedWpm { throw Failure.unauthorized }
            } else {
                guard requestedWpm >= 20.0, requestedWpm <= 150.0 else { throw Failure.unauthorized }
            }
            let minIntervalMs = profile == "arena" ? 300.0 : 80.0
            lastCgTelemetry = nil
            cgDriver = try CGEventKeyboardDriver(target: cgTarget, minIntervalMs: minIntervalMs)
            isBulkRun = false
            isHumanRun = false
            isLiveOcrRun = false
            isCgEventRun = true
            bulkAuthorizedText = ""
            cgAuthorizedText = text
            phase = "armed"
            run = token
            pending = text[...]
            if activity == nil {
                activity = ProcessInfo.processInfo.beginActivity(
                    options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
                    reason: "TypeX CGEvent keyboard delivery"
                )
            }
            panel.display(name, "Focus editable editor, then click Begin (CGEvent)")
            timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.monitor() }
        case "cgeventKey":
            guard let run, isCgEventRun, token == run, phase == "active",
                  let cgDriver, panel.isVisible, !NSApp.isHidden, !window.isMiniaturized,
                  let ch = request["text"] as? String, ch.unicodeScalars.count == 1,
                  pending.unicodeScalars.starts(with: ch.unicodeScalars)
            else { throw Failure.unauthorized }
            do {
                let res = try cgDriver.dispatchChar(ch)
                if res.syncState == CgSyncState.synchronized.rawValue {
                    pending = Substring(pending.unicodeScalars.dropFirst(1))
                }
                let telemetry = cgDriver.telemetryPayload()
                lastCgTelemetry = telemetry
                var out: Payload = [
                    "dispatched": res.dispatched,
                    "verification": res.verification,
                    "latencyMs": res.latencyMs,
                    "syncState": res.syncState,
                    "expectedPrefix": res.expectedPrefix,
                    "telemetry": telemetry,
                ]
                if let confirmedText = res.confirmedText {
                    out["confirmedText"] = confirmedText
                }
                if let observedText = res.observedText {
                    out["observedText"] = observedText
                }
                if let mismatchKind = res.mismatchKind {
                    out["mismatchKind"] = mismatchKind
                }
                if let mismatchPosition = res.mismatchPosition {
                    out["mismatchPosition"] = mismatchPosition
                }
                return out
            } catch {
                lastCgTelemetry = cgDriver.telemetryPayload()
                throw error
            }
        case "cgeventRecover":
            guard let run, isCgEventRun, token == run, (phase == "active" || phase == "paused"),
                  let cgDriver, panel.isVisible, !NSApp.isHidden, !window.isMiniaturized,
                  let expectedText = request["expectedText"] as? String,
                  cgAuthorizedText.unicodeScalars.starts(with: expectedText.unicodeScalars)
            else { throw Failure.unauthorized }
            do {
                let res = try cgDriver.recoverToExpected(expectedText)
                if res.recovered && res.syncState == CgSyncState.synchronized.rawValue {
                    pending = Substring(cgAuthorizedText.unicodeScalars.dropFirst(expectedText.unicodeScalars.count))
                }
                let telemetry = cgDriver.telemetryPayload()
                lastCgTelemetry = telemetry
                var out: Payload = [
                    "recovered": res.recovered,
                    "syncState": res.syncState,
                    "correctionsAttempted": res.correctionsAttempted,
                    "correctionsVerified": res.correctionsVerified,
                    "recoveryDurationMs": res.recoveryDurationMs,
                    "telemetry": telemetry,
                ]
                if let observedText = res.observedText {
                    out["observedText"] = observedText
                }
                if let abortReason = res.abortReason {
                    out["abortReason"] = abortReason
                }
                return out
            } catch {
                lastCgTelemetry = cgDriver.telemetryPayload()
                throw error
            }
        case "cgeventVerifyFinal":
            guard let run, isCgEventRun, token == run, phase == "active",
                  let cgDriver, panel.isVisible, !NSApp.isHidden, !window.isMiniaturized,
                  pending.isEmpty, let expectedText = request["expectedText"] as? String
            else { throw Failure.unauthorized }
            do {
                let res = try cgDriver.verifyFinalDocument(expectedText)
                let telemetry = cgDriver.telemetryPayload()
                lastCgTelemetry = telemetry
                var out: Payload = [
                    "matched": res.matched,
                    "verification": res.verification,
                    "telemetry": telemetry,
                ]
                if let observedTail = res.observedTail {
                    out["observedTail"] = observedTail
                }
                return out
            } catch {
                lastCgTelemetry = cgDriver.telemetryPayload()
                throw error
            }
        case "cgeventReleaseModifiers":
            if let cgDriver {
                let telemetry = cgDriver.releaseModifiers(asAbortCleanup: true)
                lastCgTelemetry = telemetry
                return ["telemetry": telemetry]
            }
            if let lastCgTelemetry {
                return ["telemetry": lastCgTelemetry]
            }
            return [:]
        case "cgeventTelemetry":
            if let telemetry = cgDriver?.telemetryPayload() ?? lastCgTelemetry {
                return ["telemetry": telemetry]
            }
            return [:]
        case "cgeventDisconnect":
            end()
            cgTarget = nil
            lastCgTelemetry = nil
        case "write":
            guard let run, !isBulkRun, !isHumanRun, token == run, phase == "active", panel.isVisible,
                  !NSApp.isHidden, !window.isMiniaturized, let text = request["text"] as? String,
                  !text.isEmpty, text.unicodeScalars.count <= 256, pending.utf16.starts(with: text.utf16)
            else { throw Failure.unauthorized }
            if isCgEventRun, let cgDriver {
                let confirmed = try cgDispatchTextWithRecovery(text, driver: cgDriver)
                pending = Substring(pending.unicodeScalars.dropFirst(text.unicodeScalars.count))
                return ["confirmed": confirmed, "telemetry": cgDriver.telemetryPayload()]
            }
            guard let destination else { throw Failure.unauthorized }
            let confirmed = try destination.append(text)
            pending = Substring(pending.unicodeScalars.dropFirst(text.unicodeScalars.count))
            return ["confirmed":confirmed]
        case "humanInsert":
            guard let run, isHumanRun, token == run, phase == "active", panel.isVisible,
                  !NSApp.isHidden, !window.isMiniaturized, let text = request["text"] as? String,
                  !text.isEmpty
            else { throw Failure.unauthorized }
            if isCgEventRun, let cgDriver {
                let confirmed = try cgDispatchTextWithRecovery(text, driver: cgDriver)
                return ["confirmed": confirmed, "telemetry": cgDriver.telemetryPayload()]
            }
            guard let destination else { throw Failure.unauthorized }
            let confirmed = try destination.humanInsert(text)
            return ["confirmed": confirmed]
        case "humanDelete":
            guard let run, isHumanRun, humanRequiresRangeEdit, token == run, phase == "active",
                  panel.isVisible, !NSApp.isHidden, !window.isMiniaturized,
                  let countScalars = request["countScalars"] as? Int, countScalars > 0,
                  let expectedSuffix = request["expectedSuffix"] as? String, !expectedSuffix.isEmpty
            else { throw Failure.unauthorized }
            if isCgEventRun, let cgDriver {
                let deleted = try cgDriver.deleteBack(countScalars: countScalars, expectedSuffix: expectedSuffix)
                return ["deletedChars": deleted, "telemetry": cgDriver.telemetryPayload()]
            }
            guard let destination else { throw Failure.unauthorized }
            let deleted = try destination.humanDeleteBack(countScalars: countScalars, expectedSuffix: expectedSuffix)
            return ["deletedChars": deleted]
        case "humanVerify":
            guard let run, isHumanRun, token == run, phase == "active",
                  panel.isVisible, !NSApp.isHidden, !window.isMiniaturized,
                  let expectedTail = request["expectedTail"] as? String
            else { throw Failure.unauthorized }
            if isCgEventRun, let cgDriver {
                let res = try cgDriver.verifyFinalDocument(expectedTail)
                if !res.matched {
                    let rec = try cgDriver.recoverToExpected(expectedTail)
                    guard rec.recovered, rec.syncState == CgSyncState.synchronized.rawValue else {
                        throw Failure.unconfirmed
                    }
                }
                return ["confirmed": expectedTail, "telemetry": cgDriver.telemetryPayload()]
            }
            guard let destination else { throw Failure.unauthorized }
            let verified = try destination.humanVerifyFinal(expectedTail)
            return ["confirmed": verified]
        case "bulkSingle":
            guard let run, isBulkRun, token == run, phase == "active", panel.isVisible,
                  !NSApp.isHidden, !window.isMiniaturized, let text = request["text"] as? String,
                  !text.isEmpty, text.utf8.elementsEqual(bulkAuthorizedText.utf8)
            else { throw Failure.unauthorized }
            if isCgEventRun, let cgDriver {
                let tInsert0 = Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
                _ = try cgDispatchTextWithRecovery(text, driver: cgDriver)
                let tInsert1 = Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
                let v = try cgDriver.verifyFinalDocument(text)
                guard v.matched else { throw Failure.unconfirmed }
                let tVerify1 = Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
                pending = ""
                return [
                    "confirmedChars": text.unicodeScalars.count,
                    "insertionMs": max(0.01, tInsert1 - tInsert0),
                    "verificationMs": max(0.01, tVerify1 - tInsert1),
                    "telemetry": cgDriver.telemetryPayload(),
                ]
            }
            guard let destination else { throw Failure.unauthorized }
            let res = try destination.bulkInsertSingle(text)
            pending = ""
            return [
                "confirmedChars": res.confirmedChars,
                "insertionMs": res.insertionMs,
                "verificationMs": res.verificationMs,
            ]
        case "bulkChunk":
            guard let run, isBulkRun, token == run, phase == "active", panel.isVisible,
                  !NSApp.isHidden, !window.isMiniaturized, let text = request["text"] as? String,
                  !text.isEmpty, pending.utf8.starts(with: text.utf8)
            else { throw Failure.unauthorized }
            if isCgEventRun, let cgDriver {
                let tInsert0 = Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
                _ = try cgDispatchTextWithRecovery(text, driver: cgDriver)
                let tInsert1 = Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
                pending = Substring(pending.unicodeScalars.dropFirst(text.unicodeScalars.count))
                return [
                    "confirmedChars": text.unicodeScalars.count,
                    "insertionMs": max(0.01, tInsert1 - tInsert0),
                    "telemetry": cgDriver.telemetryPayload(),
                ]
            }
            guard let destination else { throw Failure.unauthorized }
            let res = try destination.bulkInsertChunk(text)
            pending = Substring(pending.unicodeScalars.dropFirst(text.unicodeScalars.count))
            return [
                "confirmedChars": res.confirmedChars,
                "insertionMs": res.insertionMs,
            ]
        case "bulkVerify":
            guard let run, isBulkRun, token == run, phase == "active", pending.isEmpty,
                  panel.isVisible, !NSApp.isHidden, !window.isMiniaturized
            else { throw Failure.unauthorized }
            if isCgEventRun, let cgDriver {
                let t0 = Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
                let res = try cgDriver.verifyFinalDocument(bulkAuthorizedText)
                guard res.matched else { throw Failure.unconfirmed }
                let t1 = Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
                return [
                    "verifiedChars": bulkAuthorizedText.unicodeScalars.count,
                    "verificationMs": max(0.01, t1 - t0),
                    "telemetry": cgDriver.telemetryPayload(),
                ]
            }
            guard let destination else { throw Failure.unauthorized }
            let res = try destination.bulkVerifyDocument(bulkAuthorizedText)
            return [
                "verifiedChars": res.verifiedChars,
                "verificationMs": res.verificationMs,
            ]
        case "schedule":
            guard let run, token == run, phase == "active" || phase == "paused",
                  let id = request["id"] as? String, !id.isEmpty,
                  let ms = request["ms"] as? Double else { return [:] }
            scheduledTimers.removeValue(forKey: id)?.cancel()
            let delayMs = max(1, Int(ms.rounded(.up)))
            let source = DispatchSource.makeTimerSource(queue: .main)
            source.schedule(deadline: .now() + .milliseconds(delayMs), leeway: .milliseconds(1))
            source.setEventHandler { [weak self] in
                guard let self else { return }
                self.scheduledTimers.removeValue(forKey: id)?.cancel()
                guard self.run == token else { return }
                let payload = try! JSONSerialization.data(withJSONObject: ["run": token, "id": id])
                self.view.evaluateJavaScript(
                    "window.dispatchEvent(new CustomEvent('typex-timer',{detail:" + String(decoding: payload, as: UTF8.self) + "}))"
                )
            }
            scheduledTimers[id] = source
            source.resume()
        case "unschedule":
            if let id = request["id"] as? String {
                scheduledTimers.removeValue(forKey: id)?.cancel()
            }
        case "pause":
            guard let run, run == token, phase == "active" else { throw Failure.cancelled }
            phase = "paused"
            panel.display(name, "Paused")
        case "resume":
            guard let run, run == token, phase == "paused" else { throw Failure.cancelled }
            toggle()
        case "cancel":
            if token == run { end() }
        case "disconnect":
            liveCapture.stopCapture()
            end()
            destination = nil
            cgTarget = nil
            lastCgTelemetry = nil
        default: throw Failure.unsupported
        }
        return [:]
    }

    private func cgDispatchTextWithRecovery(_ text: String, driver: CGEventKeyboardDriver) throws -> String {
        let scalars = Array(text.unicodeScalars)
        for (idx, scalar) in scalars.enumerated() {
            if idx > 0 {
                Thread.sleep(forTimeInterval: driver.recommendedCooldownMs() / 1000.0)
            }
            let ch = String(scalar)
            let res = try driver.dispatchChar(ch)
            if res.syncState != CgSyncState.synchronized.rawValue {
                let rec = try driver.recoverToExpected(res.expectedPrefix)
                guard rec.recovered, rec.syncState == CgSyncState.synchronized.rawValue else {
                    lastCgTelemetry = driver.telemetryPayload()
                    throw Failure.unconfirmed
                }
            }
        }
        lastCgTelemetry = driver.telemetryPayload()
        return text
    }

    private func handleAsyncOcrOp(_ op: String, body: Payload, replyHandler: @escaping (Any?, String?) -> Void) -> Bool {
        switch op {
        case "ocrListSources":
            liveCapture.listSources { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let sources):
                        replyHandler(["sources": sources.map { $0.dict }], nil)
                    case .failure(let error):
                        replyHandler([
                            "error": self.liveCapture.hasPermission() ? Failure.unavailable.rawValue : Failure.permission.rawValue,
                            "message": error.localizedDescription,
                        ], nil)
                    }
                }
            }
            return true
        case "ocrPickRegion":
            regionPicker.pick { payload in
                DispatchQueue.main.async {
                    replyHandler(payload, nil)
                }
            }
            return true
        case "ocrStartCapture":
            let sourceKind = (body["sourceKind"] as? String) ?? "display"
            let displayId = (body["displayId"] as? NSNumber)?.uint32Value
            let windowId = (body["windowId"] as? NSNumber)?.uint32Value
            var regionRect: CGRect? = nil
            if let r = body["region"] as? [String: Any],
               let rx = (r["x"] as? NSNumber)?.doubleValue,
               let ry = (r["y"] as? NSNumber)?.doubleValue,
               let rw = (r["width"] as? NSNumber)?.doubleValue,
               let rh = (r["height"] as? NSNumber)?.doubleValue,
               rw >= 16, rh >= 16 {
                regionRect = CGRect(x: rx, y: ry, width: rw, height: rh)
            }
            let fps = (body["fps"] as? NSNumber)?.doubleValue ?? 3.0
            let includePreview = (body["includePreview"] as? Bool) ?? true
            let minConfidence = (body["minConfidence"] as? NSNumber)?.doubleValue ?? 0.0
            let excludeTypeX = (body["excludeTypeX"] as? Bool) ?? true
            let cfg = OcrCaptureConfig(
                sourceKind: sourceKind,
                displayId: displayId,
                windowId: windowId,
                region: regionRect,
                fps: fps,
                includePreview: includePreview,
                minConfidence: minConfidence,
                excludeTypeX: excludeTypeX
            )
            liveCapture.startCapture(cfg) { result in
                DispatchQueue.main.async {
                    switch result {
                    case .success(let payload):
                        replyHandler(payload, nil)
                    case .failure(let error):
                        replyHandler([
                            "error": self.liveCapture.hasPermission() ? Failure.unavailable.rawValue : Failure.permission.rawValue,
                            "message": error.localizedDescription,
                        ], nil)
                    }
                }
            }
            return true
        default:
            return false
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url == entry,
              let body = message.body as? Payload else { replyHandler(nil, "Unauthorized frame"); return }
        if let op = body["op"] as? String, handleAsyncOcrOp(op, body: body, replyHandler: replyHandler) {
            return
        }
        do { replyHandler(try handle(body), nil) }
        catch {
            if let token = body["run"] as? String, token == run { end() }
            replyHandler(["error": (error as? Failure ?? .transport).rawValue], nil)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard action.request.url == entry, action.targetFrame?.isMainFrame == true else { decisionHandler(.cancel); return }
        end()
        destination = nil
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard smoke else { return }
        view.callAsyncJavaScript("""
          const api=window.webkit.messageHandlers.typex;
          const info=await api.postMessage({op:'inspect'});
          const connection=await api.postMessage({op:'connect',id:'local.typex.testpad'});
          await api.postMessage({op:'disconnect'});
          const nav=[...document.querySelectorAll('nav button')].find(n=>n.textContent==='External');
          nav.click();
          await new Promise(r=>setTimeout(r,300));
          return JSON.stringify({info,connection,workspace:document.querySelector('main').innerText.slice(0,400)});
          """, arguments: [:], in: nil, in: .page) { result in
              print(result)
              if case .failure = result { exit(1) }
              exit(0)
          }
    }
}

if let idx = CommandLine.arguments.firstIndex(of: "--test-ocr-image"),
   idx + 1 < CommandLine.arguments.count {
    let imagePath = CommandLine.arguments[idx + 1]
    let url = URL(fileURLWithPath: imagePath)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
        fputs("{\"error\":\"Failed to load image at \(imagePath)\"}\n", stderr)
        exit(1)
    }
    do {
        let res = try LiveOcrEngine.recognizeCGImage(cg, sourceId: "file:\(url.lastPathComponent)", timestampMs: 0, frameSeq: 1)
        let out: [String: Any] = [
            "ok": true,
            "width": cg.width,
            "height": cg.height,
            "durationMs": res.durationMs,
            "observations": res.observations,
        ]
        let data = try JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted, .sortedKeys])
        print(String(decoding: data, as: UTF8.self))
        exit(0)
    } catch {
        fputs("{\"error\":\"\(error.localizedDescription)\"}\n", stderr)
        exit(1)
    }
}

if CommandLine.arguments.contains("--test-sck") {
    let manager = LiveCaptureManager()
    let granted = manager.hasPermission()
    if !granted {
        let out: [String: Any] = ["ok": false, "granted": false, "error": "screenPermission"]
        let data = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
        print(String(decoding: data, as: UTF8.self))
        exit(2)
    }
    let sem = DispatchSemaphore(value: 0)
    var sourceCount = 0
    var frameResult: Payload?
    var capturedError: String?
    manager.onEvent = { ev in
        if (ev["kind"] as? String) == "ocrFrame" && frameResult == nil {
            frameResult = ev
            manager.stopCapture()
            sem.signal()
        } else if (ev["kind"] as? String) == "captureError" {
            capturedError = ev["message"] as? String
            sem.signal()
        }
    }
    manager.listSources { res in
        switch res {
        case .success(let list):
            sourceCount = list.count
            guard let display = list.first(where: { $0.kind == "display" }) else {
                capturedError = "No display found"
                sem.signal()
                return
            }
            manager.startCapture(OcrCaptureConfig(
                sourceKind: "display",
                displayId: display.displayId,
                windowId: nil,
                region: nil,
                fps: 3,
                includePreview: false,
                minConfidence: 0.0,
                excludeTypeX: true
            )) { startRes in
                if case .failure(let err) = startRes {
                    capturedError = err.localizedDescription
                    sem.signal()
                }
            }
        case .failure(let err):
            capturedError = err.localizedDescription
            sem.signal()
        }
    }
    _ = sem.wait(timeout: .now() + 8)
    manager.stopCapture()
    let out: [String: Any] = [
        "ok": frameResult != nil,
        "granted": true,
        "sourceCount": sourceCount,
        "observationsCount": (frameResult?["observations"] as? [Any])?.count ?? 0,
        "ocrDurationMs": frameResult?["ocrDurationMs"] as Any,
        "error": capturedError as Any,
    ]
    let data = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
    print(String(decoding: data, as: UTF8.self))
    exit(frameResult != nil ? 0 : 1)
}

let application = NSApplication.shared
application.setActivationPolicy(.regular)
let host = Host()
application.delegate = host
if CommandLine.arguments.contains("--smoke") {
    DispatchQueue.main.asyncAfter(deadline: .now()+15) { print("Smoke test timed out"); exit(1) }
}
application.run()
