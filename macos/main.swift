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
    private var name = ""
    private var run: String?
    private var pending: Substring = ""
    private var isBulkRun = false
    private var isHumanRun = false
    private var humanRequiresRangeEdit = false
    private var bulkAuthorizedText = ""
    private var phase = "idle"
    private var timer: Timer?
    private var activity: NSObjectProtocol?
    private var scheduledTimers: [String: DispatchSourceTimer] = [:]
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
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(frontChanged),
            name: NSWorkspace.didActivateApplicationNotification, object: nil)
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(sleeping),
            name: NSWorkspace.willSleepNotification, object: nil)
        if !smoke { window.makeKeyAndOrderFront(nil) }
        view.load(URLRequest(url: entry))
    }

    func windowWillClose(_ notification: Notification) { end(); NSApp.terminate(nil) }
    func windowWillMiniaturize(_ notification: Notification) { end("stop") }
    func applicationWillHide(_ notification: Notification) { end("stop") }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { end() }
    @objc private func sleeping() { end("stop") }
    @objc private func frontChanged() {
        if phase == "active" || phase == "paused" { monitor() }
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
        run = nil
        pending = ""
        isBulkRun = false
        isHumanRun = false
        humanRequiresRangeEdit = false
        bulkAuthorizedText = ""
        phase = "idle"
    }
    private func monitor() {
        guard run != nil else { return }
        do {
            guard panel.isVisible, !NSApp.isHidden, !window.isMiniaturized else { throw Failure.cancelled }
            if phase != "armed" { try destination?.checkFocus() }
        } catch { end((error as? Failure ?? .focus).rawValue) }
    }

    private func toggle() {
        guard let destination, run != nil else { return }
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
            return ["granted":AXIsProcessTrusted(), "targets":Target.supported.map { $0.info }]
        case "requestPermission":
            let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
            let granted = AXIsProcessTrustedWithOptions(options)
            if !granted, let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
                NSWorkspace.shared.open(url)
            }
            return ["granted": granted, "targets": Target.supported.map { $0.info }]
        case "connect":
            guard run == nil, let target = Target.supported.first(where: { $0.id == request["id"] as? String }) else { throw Failure.unavailable }
            destination = try Destination(target: target)
            name = target.name
        case "arm":
            guard !smoke, run == nil, let destination, let token, !token.isEmpty,
                  let text = request["text"] as? String, !text.isEmpty, request["authorized"] as? Bool == true
            else { throw Failure.unauthorized }
            guard AXIsProcessTrusted() else { throw Failure.permission }
            guard !destination.app.isTerminated else { throw Failure.unavailable }
            isBulkRun = false
            bulkAuthorizedText = ""
            phase = "armed"
            run = token
            pending = text[...]
            if activity == nil {
                activity = ProcessInfo.processInfo.beginActivity(
                    options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
                    reason: "TypeX external typing session"
                )
            }
            panel.display(name, "Focus editor, then click Begin")
            timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.monitor() }
        case "armBulk":
            guard !smoke, run == nil, let destination, let token, !token.isEmpty,
                  let text = request["text"] as? String, !text.isEmpty, request["authorized"] as? Bool == true
            else { throw Failure.unauthorized }
            guard AXIsProcessTrusted() else { throw Failure.permission }
            guard !destination.app.isTerminated else { throw Failure.unavailable }
            isBulkRun = true
            bulkAuthorizedText = text
            phase = "armed"
            run = token
            pending = text[...]
            if activity == nil {
                activity = ProcessInfo.processInfo.beginActivity(
                    options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
                    reason: "TypeX bulk text insertion"
                )
            }
            panel.display(name, "Focus editor, then click Begin (Bulk)")
            timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.monitor() }
        case "armHuman":
            guard !smoke, run == nil, let destination, let token, !token.isEmpty,
                  let text = request["text"] as? String, !text.isEmpty,
                  request["authorized"] as? Bool == true
            else { throw Failure.unauthorized }
            guard AXIsProcessTrusted() else { throw Failure.permission }
            guard !destination.app.isTerminated else { throw Failure.unavailable }
            isBulkRun = false
            isHumanRun = true
            humanRequiresRangeEdit = request["correctionEnabled"] as? Bool ?? false
            bulkAuthorizedText = text
            phase = "armed"
            run = token
            pending = ""
            if activity == nil {
                activity = ProcessInfo.processInfo.beginActivity(
                    options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
                    reason: "TypeX human typing simulation"
                )
            }
            panel.display(name, "Focus editor, then click Begin (Human)")
            timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.monitor() }
        case "write":
            guard let run, !isBulkRun, !isHumanRun, token == run, phase == "active", let destination, panel.isVisible,
                  !NSApp.isHidden, !window.isMiniaturized, let text = request["text"] as? String,
                  !text.isEmpty, text.unicodeScalars.count <= 256, pending.utf16.starts(with: text.utf16)
            else { throw Failure.unauthorized }
            let confirmed = try destination.append(text)
            pending = Substring(pending.unicodeScalars.dropFirst(text.unicodeScalars.count))
            return ["confirmed":confirmed]
        case "humanInsert":
            guard let run, isHumanRun, token == run, phase == "active", let destination, panel.isVisible,
                  !NSApp.isHidden, !window.isMiniaturized, let text = request["text"] as? String,
                  !text.isEmpty
            else { throw Failure.unauthorized }
            let confirmed = try destination.humanInsert(text)
            return ["confirmed": confirmed]
        case "humanDelete":
            guard let run, isHumanRun, humanRequiresRangeEdit, token == run, phase == "active",
                  let destination, panel.isVisible, !NSApp.isHidden, !window.isMiniaturized,
                  let countScalars = request["countScalars"] as? Int, countScalars > 0,
                  let expectedSuffix = request["expectedSuffix"] as? String, !expectedSuffix.isEmpty
            else { throw Failure.unauthorized }
            let deleted = try destination.humanDeleteBack(countScalars: countScalars, expectedSuffix: expectedSuffix)
            return ["deletedChars": deleted]
        case "humanVerify":
            guard let run, isHumanRun, token == run, phase == "active",
                  let destination, panel.isVisible, !NSApp.isHidden, !window.isMiniaturized,
                  let expectedTail = request["expectedTail"] as? String
            else { throw Failure.unauthorized }
            let verified = try destination.humanVerifyFinal(expectedTail)
            return ["confirmed": verified]
        case "bulkSingle":
            guard let run, isBulkRun, token == run, phase == "active", let destination, panel.isVisible,
                  !NSApp.isHidden, !window.isMiniaturized, let text = request["text"] as? String,
                  !text.isEmpty, text.utf8.elementsEqual(bulkAuthorizedText.utf8)
            else { throw Failure.unauthorized }
            let res = try destination.bulkInsertSingle(text)
            pending = ""
            return [
                "confirmedChars": res.confirmedChars,
                "insertionMs": res.insertionMs,
                "verificationMs": res.verificationMs,
            ]
        case "bulkChunk":
            guard let run, isBulkRun, token == run, phase == "active", let destination, panel.isVisible,
                  !NSApp.isHidden, !window.isMiniaturized, let text = request["text"] as? String,
                  !text.isEmpty, pending.utf8.starts(with: text.utf8)
            else { throw Failure.unauthorized }
            let res = try destination.bulkInsertChunk(text)
            pending = Substring(pending.unicodeScalars.dropFirst(text.unicodeScalars.count))
            return [
                "confirmedChars": res.confirmedChars,
                "insertionMs": res.insertionMs,
            ]
        case "bulkVerify":
            guard let run, isBulkRun, token == run, phase == "active", pending.isEmpty,
                  let destination, panel.isVisible, !NSApp.isHidden, !window.isMiniaturized
            else { throw Failure.unauthorized }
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
            end()
            destination = nil
        default: throw Failure.unsupported
        }
        return [:]
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url == entry,
              let body = message.body as? Payload else { replyHandler(nil, "Unauthorized frame"); return }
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

let application = NSApplication.shared
application.setActivationPolicy(.regular)
let host = Host()
application.delegate = host
if CommandLine.arguments.contains("--smoke") {
    DispatchQueue.main.asyncAfter(deadline: .now()+15) { print("Smoke test timed out"); exit(1) }
}
application.run()
