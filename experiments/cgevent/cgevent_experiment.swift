import AppKit
import ApplicationServices
import Carbon.HIToolbox
import CoreGraphics
import Foundation

struct KeyStroke {
    let keyCode: CGKeyCode
    let shift: Bool
}

let ansiKeyMap: [Character: KeyStroke] = [
    "a": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_A), shift: false),
    "b": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_B), shift: false),
    "c": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_C), shift: false),
    "d": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_D), shift: false),
    "e": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_E), shift: false),
    "f": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_F), shift: false),
    "g": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_G), shift: false),
    "h": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_H), shift: false),
    "i": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_I), shift: false),
    "j": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_J), shift: false),
    "k": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_K), shift: false),
    "l": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_L), shift: false),
    "m": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_M), shift: false),
    "n": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_N), shift: false),
    "o": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_O), shift: false),
    "p": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_P), shift: false),
    "q": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Q), shift: false),
    "r": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_R), shift: false),
    "s": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_S), shift: false),
    "t": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_T), shift: false),
    "u": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_U), shift: false),
    "v": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_V), shift: false),
    "w": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_W), shift: false),
    "x": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_X), shift: false),
    "y": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Y), shift: false),
    "z": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Z), shift: false),

    "A": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_A), shift: true),
    "B": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_B), shift: true),
    "C": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_C), shift: true),
    "D": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_D), shift: true),
    "E": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_E), shift: true),
    "F": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_F), shift: true),
    "G": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_G), shift: true),
    "H": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_H), shift: true),
    "I": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_I), shift: true),
    "J": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_J), shift: true),
    "K": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_K), shift: true),
    "L": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_L), shift: true),
    "M": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_M), shift: true),
    "N": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_N), shift: true),
    "O": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_O), shift: true),
    "P": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_P), shift: true),
    "Q": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Q), shift: true),
    "R": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_R), shift: true),
    "S": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_S), shift: true),
    "T": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_T), shift: true),
    "U": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_U), shift: true),
    "V": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_V), shift: true),
    "W": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_W), shift: true),
    "X": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_X), shift: true),
    "Y": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Y), shift: true),
    "Z": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Z), shift: true),

    "0": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_0), shift: false),
    "1": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_1), shift: false),
    "2": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_2), shift: false),
    "3": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_3), shift: false),
    "4": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_4), shift: false),
    "5": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_5), shift: false),
    "6": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_6), shift: false),
    "7": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_7), shift: false),
    "8": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_8), shift: false),
    "9": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_9), shift: false),

    "!": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_1), shift: true),
    "@": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_2), shift: true),
    "#": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_3), shift: true),
    "$": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_4), shift: true),
    "%": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_5), shift: true),
    "^": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_6), shift: true),
    "&": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_7), shift: true),
    "*": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_8), shift: true),
    "(": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_9), shift: true),
    ")": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_0), shift: true),

    " ": KeyStroke(keyCode: CGKeyCode(kVK_Space), shift: false),
    "\n": KeyStroke(keyCode: CGKeyCode(kVK_Return), shift: false),
    "\t": KeyStroke(keyCode: CGKeyCode(kVK_Tab), shift: false),
    "-": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Minus), shift: false),
    "_": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Minus), shift: true),
    "=": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Equal), shift: false),
    "+": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Equal), shift: true),
    "[": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_LeftBracket), shift: false),
    "{": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_LeftBracket), shift: true),
    "]": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_RightBracket), shift: false),
    "}": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_RightBracket), shift: true),
    "\\": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Backslash), shift: false),
    "|": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Backslash), shift: true),
    ";": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Semicolon), shift: false),
    ":": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Semicolon), shift: true),
    "'": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Quote), shift: false),
    "\"": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Quote), shift: true),
    ",": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Comma), shift: false),
    "<": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Comma), shift: true),
    ".": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Period), shift: false),
    ">": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Period), shift: true),
    "/": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Slash), shift: false),
    "?": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Slash), shift: true),
    "`": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Grave), shift: false),
    "~": KeyStroke(keyCode: CGKeyCode(kVK_ANSI_Grave), shift: true),
]

struct Config {
    var targetBundle = "com.google.Chrome"
    var text = "the quick brown fox jumps, over lazy dogs."
    var intervalMs: Double = 110.0
    var holdMs: Double = 16.0
    var hudMode = false
    var waitFocusSec: Double = 20.0
    var readAxAfter = false
    var switchFocusAtIndex: Int? = nil
    var switchBundle = "com.apple.finder"
    var axSelectedTextProbe = false
    var requireTitleSubstrings: [String] = []
    var forbidTitleSubstrings: [String] = ["arena", "contest"]
}

func parseArgs() -> Config {
    var cfg = Config()
    let args = CommandLine.arguments
    var i = 1
    while i < args.count {
        switch args[i] {
        case "--target-bundle":
            i += 1; if i < args.count { cfg.targetBundle = args[i] }
        case "--text":
            i += 1; if i < args.count { cfg.text = args[i] }
        case "--interval-ms":
            i += 1; if i < args.count, let v = Double(args[i]) { cfg.intervalMs = max(20.0, v) }
        case "--hold-ms":
            i += 1; if i < args.count, let v = Double(args[i]) { cfg.holdMs = max(5.0, min(80.0, v)) }
        case "--wait-focus-sec":
            i += 1; if i < args.count, let v = Double(args[i]) { cfg.waitFocusSec = max(1.0, v) }
        case "--hud":
            cfg.hudMode = true
        case "--read-ax":
            cfg.readAxAfter = true
        case "--simulate-focus-loss-at":
            i += 1; if i < args.count, let v = Int(args[i]) { cfg.switchFocusAtIndex = v }
        case "--switch-bundle":
            i += 1; if i < args.count { cfg.switchBundle = args[i] }
        case "--ax-selected-text-probe":
            cfg.axSelectedTextProbe = true
        case "--require-title":
            i += 1
            if i < args.count {
                cfg.requireTitleSubstrings = args[i].split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty }
            }
        case "--forbid-title":
            i += 1
            if i < args.count {
                cfg.forbidTitleSubstrings = args[i].split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty }
            }
        default:
            break
        }
        i += 1
    }
    return cfg
}

final class FocusHudPanel: NSPanel {
    private let statusLabel = NSTextField(labelWithString: "")
    private let beginBtn = NSButton(title: "Begin CGEvent", target: nil, action: nil)
    private let cancelBtn = NSButton(title: "Cancel", target: nil, action: nil)
    var onBegin: () -> Void = {}
    var onCancel: () -> Void = {}

    init() {
        super.init(
            contentRect: NSRect(x: 0, y: 0, width: 520, height: 66),
            styleMask: [.nonactivatingPanel, .titled, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        isReleasedWhenClosed = false
        level = .floating
        hidesOnDeactivate = false
        titleVisibility = .hidden
        titlebarAppearsTransparent = true
        isMovableByWindowBackground = true
        appearance = NSAppearance(named: .darkAqua)
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]

        statusLabel.font = .monospacedSystemFont(ofSize: 12, weight: .medium)
        statusLabel.textColor = .systemCyan
        statusLabel.frame = NSRect(x: 16, y: 12, width: 280, height: 40)
        statusLabel.maximumNumberOfLines = 2
        contentView?.addSubview(statusLabel)

        beginBtn.target = self
        beginBtn.action = #selector(beginTapped)
        beginBtn.frame = NSRect(x: 306, y: 16, width: 118, height: 32)
        beginBtn.refusesFirstResponder = true
        contentView?.addSubview(beginBtn)

        cancelBtn.target = self
        cancelBtn.action = #selector(cancelTapped)
        cancelBtn.frame = NSRect(x: 432, y: 16, width: 74, height: 32)
        cancelBtn.bezelColor = .systemRed
        cancelBtn.refusesFirstResponder = true
        contentView?.addSubview(cancelBtn)
    }

    override var canBecomeKey: Bool { false }
    @objc private func beginTapped() { onBegin() }
    @objc private func cancelTapped() { onCancel() }

    func showMessage(_ text: String, enabled: Bool = true) {
        statusLabel.stringValue = text
        beginBtn.isEnabled = enabled
        if !isVisible, let frame = NSScreen.main?.visibleFrame {
            setFrameTopLeftPoint(NSPoint(x: frame.midX - 260, y: frame.maxY - 14))
            orderFrontRegardless()
        }
    }
}

func nowMs() -> Double {
    Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
}

func copyAXValue(_ element: AXUIElement, _ attr: String) -> CFTypeRef? {
    var out: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(element, attr as CFString, &out)
    return err == .success ? out : nil
}

func focusedAXSummary(for app: NSRunningApplication, wakeBrowser: Bool = false) -> (window: AXUIElement?, windowTitle: String?, element: AXUIElement?, role: String?, value: String?) {
    let root = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(root, 0.35)
    if wakeBrowser {
        _ = AXUIElementSetAttributeValue(root, "AXEnhancedUserInterface" as CFString, true as CFBoolean)
        _ = AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, true as CFBoolean)
        Thread.sleep(forTimeInterval: 0.15)
    }
    let win = copyAXValue(root, kAXFocusedWindowAttribute).map { $0 as! AXUIElement }
    let winTitle = win.flatMap { copyAXValue($0, kAXTitleAttribute) as? String }
    let elem = copyAXValue(root, kAXFocusedUIElementAttribute).map { $0 as! AXUIElement }
    let role = elem.flatMap { copyAXValue($0, kAXRoleAttribute) as? String }
    let val = elem.flatMap { copyAXValue($0, kAXValueAttribute) as? String }
    return (win, winTitle, elem, role, val)
}

func postKey(source: CGEventSource, stroke: KeyStroke, holdMs: Double) -> Bool {
    if stroke.shift {
        guard let shiftDown = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(kVK_Shift), keyDown: true) else {
            return false
        }
        shiftDown.flags = .maskShift
        shiftDown.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.002)
    }

    guard let down = CGEvent(keyboardEventSource: source, virtualKey: stroke.keyCode, keyDown: true),
          let up = CGEvent(keyboardEventSource: source, virtualKey: stroke.keyCode, keyDown: false) else {
        if stroke.shift, let shiftUp = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(kVK_Shift), keyDown: false) {
            shiftUp.post(tap: .cghidEventTap)
        }
        return false
    }

    down.flags = stroke.shift ? .maskShift : []
    up.flags = stroke.shift ? .maskShift : []

    down.post(tap: .cghidEventTap)
    Thread.sleep(forTimeInterval: holdMs / 1000.0)
    up.post(tap: .cghidEventTap)

    if stroke.shift {
        Thread.sleep(forTimeInterval: 0.002)
        if let shiftUp = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(kVK_Shift), keyDown: false) {
            shiftUp.flags = []
            shiftUp.post(tap: .cghidEventTap)
        }
    }
    return true
}

@main
struct CGEventExperiment {
    static func main() {
        _ = NSApplication.shared
        NSApp.setActivationPolicy(.accessory)
        let cfg = parseArgs()

        let postGranted = CGPreflightPostEventAccess()
        let axGranted = AXIsProcessTrusted()
        guard postGranted else {
            let err: [String: Any] = [
                "ok": false,
                "error": "post_event_permission_denied",
                "postEventGranted": postGranted,
                "axGranted": axGranted,
            ]
            let data = try! JSONSerialization.data(withJSONObject: err, options: [.sortedKeys])
            print(String(decoding: data, as: UTF8.self))
            exit(2)
        }

        guard let source = CGEventSource(stateID: .hidSystemState) else {
            print("{\"ok\":false,\"error\":\"cgevent_source_creation_failed\"}")
            exit(1)
        }

        var approved = false
        var cancelled = false
        let hud = cfg.hudMode ? FocusHudPanel() : nil

        if let hud {
            hud.onBegin = { approved = true }
            hud.onCancel = { cancelled = true }
            hud.showMessage("CGEvent Experiment · Focus target editor\nin \(cfg.targetBundle), then click Begin")
            while !approved && !cancelled {
                RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.05))
                if let front = NSWorkspace.shared.frontmostApplication {
                    let match = front.bundleIdentifier == cfg.targetBundle
                    hud.showMessage(
                        match
                            ? "Ready: \(front.localizedName ?? cfg.targetBundle) focused.\nFocus input box and click Begin."
                            : "Waiting for focus on \(cfg.targetBundle)\nCurrent: \(front.bundleIdentifier ?? "none")",
                        enabled: match
                    )
                }
            }
            hud.orderOut(nil)
            if cancelled {
                print("{\"ok\":false,\"error\":\"cancelled_by_user\"}")
                exit(0)
            }
        } else {
            // Passive wait until user focuses target bundle manually
            let deadline = Date(timeIntervalSinceNow: cfg.waitFocusSec)
            while Date() < deadline {
                RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.05))
                if NSWorkspace.shared.frontmostApplication?.bundleIdentifier == cfg.targetBundle {
                    break
                }
            }
        }

        guard let frontApp = NSWorkspace.shared.frontmostApplication,
              frontApp.bundleIdentifier == cfg.targetBundle else {
            let cur = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "none"
            print("{\"ok\":false,\"error\":\"target_not_focused\",\"frontmost\":\"\(cur)\"}")
            exit(1)
        }

        let pinnedPid = frontApp.processIdentifier
        let isBrowser = ["com.google.Chrome", "com.operasoftware.OperaGX", "com.apple.Safari"].contains(cfg.targetBundle)
        let initialAx = focusedAXSummary(for: frontApp, wakeBrowser: isBrowser && cfg.readAxAfter)

        let titleLower = (initialAx.windowTitle ?? "").lowercased()
        for forbidden in cfg.forbidTitleSubstrings where titleLower.contains(forbidden) {
            let err: [String: Any] = [
                "ok": false,
                "error": "forbidden_window_title",
                "matchedForbidden": forbidden,
                "windowTitle": initialAx.windowTitle ?? "",
            ]
            let data = try! JSONSerialization.data(withJSONObject: err, options: [.prettyPrinted, .sortedKeys])
            print(String(decoding: data, as: UTF8.self))
            exit(3)
        }
        if !cfg.requireTitleSubstrings.isEmpty {
            let matchedAll = cfg.requireTitleSubstrings.allSatisfy { titleLower.contains($0) }
            if !matchedAll {
                let err: [String: Any] = [
                    "ok": false,
                    "error": "target_window_not_positively_identified",
                    "required": cfg.requireTitleSubstrings,
                    "windowTitle": initialAx.windowTitle ?? "",
                ]
                let data = try! JSONSerialization.data(withJSONObject: err, options: [.prettyPrinted, .sortedKeys])
                print(String(decoding: data, as: UTF8.self))
                exit(3)
            }
        }

        if cfg.axSelectedTextProbe {
            guard let elem = initialAx.element else {
                print("{\"ok\":false,\"probe\":\"axSelectedText\",\"error\":\"no_focused_ax_element\"}")
                exit(1)
            }
            let beforeVal = initialAx.value ?? ""
            let status = AXUIElementSetAttributeValue(elem, kAXSelectedTextAttribute as CFString, cfg.text as CFString)
            RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.2))
            let afterVal = focusedAXSummary(for: frontApp, wakeBrowser: false).value ?? ""
            let out: [String: Any] = [
                "probe": "axSelectedText",
                "targetBundle": cfg.targetBundle,
                "initialAxRole": initialAx.role ?? NSNull(),
            "initialWindowTitle": initialAx.windowTitle ?? NSNull(),
                "axSetStatus": status.rawValue,
                "axSetSucceeded": status == .success,
                "acceptedByValueReadback": afterVal == beforeVal + cfg.text,
                "beforeLength": beforeVal.count,
                "afterLength": afterVal.count,
            ]
            let data = try! JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted, .sortedKeys])
            print(String(decoding: data, as: UTF8.self))
            exit(0)
        }

        let characters = Array(cfg.text)

        var dispatchedChars = 0
        var unmappedChars: [String] = []
        var interKeyIntervalsMs: [Double] = []
        var stopReason = "completed"
        var focusLostAtIndex: Int? = nil

        let runStartMs = nowMs()
        var prevKeyDownMs: Double? = nil

        for (index, ch) in characters.enumerated() {
            if let switchIdx = cfg.switchFocusAtIndex, index == switchIdx {
                if let other = NSRunningApplication.runningApplications(withBundleIdentifier: cfg.switchBundle).first {
                    other.activate()
                    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.35))
                }
            } else {
                RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.001))
            }

            // Strict focus guard before dispatching every event
            guard let curFront = NSWorkspace.shared.frontmostApplication,
                  curFront.processIdentifier == pinnedPid else {
                stopReason = "focus_loss"
                focusLostAtIndex = index
                break
            }
            if let pinnedWin = initialAx.window {
                let currentAx = focusedAXSummary(for: frontApp)
                if let curWin = currentAx.window, !CFEqual(pinnedWin, curWin) {
                    stopReason = "window_focus_loss"
                    focusLostAtIndex = index
                    break
                }
            }

            guard let stroke = ansiKeyMap[ch] else {
                unmappedChars.append(String(ch))
                continue
            }

            let dispatchNow = nowMs()
            if let prev = prevKeyDownMs {
                interKeyIntervalsMs.append(dispatchNow - prev)
            }
            prevKeyDownMs = dispatchNow

            guard postKey(source: source, stroke: stroke, holdMs: cfg.holdMs) else {
                stopReason = "event_post_failed"
                break
            }
            dispatchedChars += 1

            let remainingSleepMs = max(0.0, cfg.intervalMs - cfg.holdMs - (stroke.shift ? 4.0 : 0.0))
            if index + 1 < characters.count && remainingSleepMs > 0 {
                Thread.sleep(forTimeInterval: remainingSleepMs / 1000.0)
            }
        }

        let totalElapsedMs = nowMs() - runStartMs
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.25))

        var finalAxValue: String? = nil
        if cfg.readAxAfter, NSWorkspace.shared.frontmostApplication?.processIdentifier == pinnedPid {
            finalAxValue = focusedAXSummary(for: frontApp).value
        }

        let meanInterval = interKeyIntervalsMs.isEmpty
            ? nil
            : interKeyIntervalsMs.reduce(0, +) / Double(interKeyIntervalsMs.count)
        let minInterval = interKeyIntervalsMs.min()
        let maxInterval = interKeyIntervalsMs.max()
        let effectiveWpm = (dispatchedChars > 0 && totalElapsedMs > 0)
            ? (Double(dispatchedChars) / 5.0) / (totalElapsedMs / 60_000.0)
            : 0.0

        var report: [String: Any] = [
            "ok": stopReason == "completed" && unmappedChars.isEmpty,
            "targetBundle": cfg.targetBundle,
            "postEventGranted": postGranted,
            "axGranted": axGranted,
            "initialAxRole": initialAx.role ?? NSNull(),
            "initialWindowTitle": initialAx.windowTitle ?? NSNull(),
            "attemptedChars": characters.count,
            "dispatchedChars": dispatchedChars,
            "unmappedChars": unmappedChars,
            "stopReason": stopReason,
            "focusLostAtIndex": focusLostAtIndex ?? NSNull(),
            "configuredIntervalMs": cfg.intervalMs,
            "holdMs": cfg.holdMs,
            "measuredMeanIntervalMs": meanInterval ?? NSNull(),
            "measuredMinIntervalMs": minInterval ?? NSNull(),
            "measuredMaxIntervalMs": maxInterval ?? NSNull(),
            "interKeyIntervalsMs": interKeyIntervalsMs.map { Double((($0 * 100).rounded()) / 100) },
            "totalElapsedMs": Double(((totalElapsedMs * 100).rounded()) / 100),
            "dispatchWpm": Double(((effectiveWpm * 100).rounded()) / 100),
        ]
        if let beforeVal = initialAx.value, let afterVal = finalAxValue {
            let expectedFull = beforeVal + cfg.text
            let observedDelta = afterVal.hasPrefix(beforeVal) ? String(afterVal.dropFirst(beforeVal.count)) : afterVal
            let expArr = Array(cfg.text)
            let obsArr = Array(observedDelta)
            var mismatchIndices: [Int] = []
            for idx in 0..<min(expArr.count, obsArr.count) where expArr[idx] != obsArr[idx] {
                mismatchIndices.append(idx)
            }
            report["axValueDeltaMatchedExpected"] = (afterVal == expectedFull)
            report["axFinalLengthDelta"] = afterVal.count - beforeVal.count
            report["axObservedDelta"] = observedDelta
            report["axMissingChars"] = max(0, expArr.count - obsArr.count)
            report["axExtraChars"] = max(0, obsArr.count - expArr.count)
            report["axMismatchIndices"] = mismatchIndices
        }
        let jsonData = try! JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys])
        print(String(decoding: jsonData, as: UTF8.self))
    }
}
