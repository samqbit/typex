import AppKit
import ApplicationServices
import Carbon.HIToolbox
import CoreGraphics
import Foundation

// MARK: - Clock & Timing Abstraction

protocol ClockSource {
    func nowMs() -> Double
    func sleepMs(_ ms: Double)
}

final class MonotonicClock: ClockSource {
    func nowMs() -> Double {
        Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
    }

    func sleepMs(_ ms: Double) {
        if ms > 0 {
            Thread.sleep(forTimeInterval: ms / 1000.0)
        }
    }
}

// MARK: - Mandatory Arena Speed Governor (Independent of TypeX UI)

enum GovernorError: Error, CustomStringConvertible, Equatable {
    case exceedsCeiling(Double)
    case unauthorizedHigherSpeed(Double)
    case belowMinimum(Double)
    case overspeedViolation(detail: String)

    var description: String {
        switch self {
        case .exceedsCeiling(let wpm):
            return "Governor blocked \(wpm) WPM: exceeds hard Arena ceiling of \(ArenaSpeedGovernor.hardMaxWpm) WPM."
        case .unauthorizedHigherSpeed(let wpm):
            return "Governor blocked \(wpm) WPM: speeds above default \(ArenaSpeedGovernor.defaultWpm) WPM require explicit --authorize-speed authorization."
        case .belowMinimum(let wpm):
            return "Requested speed \(wpm) WPM is below minimum valid governor speed (\(ArenaSpeedGovernor.minValidWpm) WPM)."
        case .overspeedViolation(let detail):
            return "Governor aborted delivery to prevent overspeed: \(detail)"
        }
    }
}

final class ArenaSpeedGovernor {
    static let defaultWpm: Double = 30.0
    static let hardMaxWpm: Double = 40.0
    static let minValidWpm: Double = 10.0
    static let charsPerWord: Double = 5.0
    static let hardMinIntervalMs: Double = 60_000.0 / (hardMaxWpm * charsPerWord) // 300.0 ms
    static let timingSafetyMarginMs: Double = 4.0
    static let defaultRollingWindowMs: Double = 5_000.0

    let requestedWpm: Double
    let scheduledWpm: Double
    let scheduledIntervalMs: Double
    let rollingWindowMs: Double

    private var activeElapsedOffsetMs: Double = 0.0
    private var activeSegmentStartMs: Double?
    private var lastDispatchActiveMs: Double?
    private var dispatchedCount: Int = 0
    private(set) var activeDispatchTimestampsMs: [Double] = []
    private(set) var peakCumulativeDispatchRateWpm: Double = 0.0
    private(set) var peakRollingWindowWpm: Double = 0.0
    private(set) var intervalsMs: [Double] = []

    init(
        requestedWpm: Double,
        authorizedSpeedWpm: Double?,
        rollingWindowMs: Double = ArenaSpeedGovernor.defaultRollingWindowMs
    ) throws {
        guard requestedWpm.isFinite, requestedWpm >= Self.minValidWpm else {
            throw GovernorError.belowMinimum(requestedWpm)
        }
        guard requestedWpm <= Self.hardMaxWpm else {
            throw GovernorError.exceedsCeiling(requestedWpm)
        }
        if requestedWpm > Self.defaultWpm && authorizedSpeedWpm != requestedWpm {
            throw GovernorError.unauthorizedHigherSpeed(requestedWpm)
        }
        self.requestedWpm = requestedWpm
        self.rollingWindowMs = max(1_000.0, rollingWindowMs)
        // Always include safety margin so scheduler jitter cannot dip below 300.0 ms or exceed 40 WPM.
        let nominalInterval = 12_000.0 / requestedWpm
        self.scheduledIntervalMs = max(Self.hardMinIntervalMs, nominalInterval) + Self.timingSafetyMarginMs
        self.scheduledWpm = 12_000.0 / self.scheduledIntervalMs
    }

    func startClock(nowMs: Double) {
        if activeSegmentStartMs == nil {
            activeSegmentStartMs = nowMs
        }
    }

    func pauseClock(nowMs: Double) {
        if let start = activeSegmentStartMs {
            activeElapsedOffsetMs += max(0.0, nowMs - start)
            activeSegmentStartMs = nil
        }
    }

    func resumeClock(nowMs: Double) {
        if activeSegmentStartMs == nil {
            activeSegmentStartMs = nowMs
        }
    }

    func activeElapsedMs(nowMs: Double) -> Double {
        if let start = activeSegmentStartMs {
            return activeElapsedOffsetMs + max(0.0, nowMs - start)
        }
        return activeElapsedOffsetMs
    }

    /// Computes delay before the next character key-down dispatch boundary.
    /// Never generates catch-up bursts: shifts forward from lastDispatchActiveMs when behind baseline.
    func nextDelayMs(nowMs: Double) -> Double {
        let active = activeElapsedMs(nowMs: nowMs)
        let baselineTarget = Double(dispatchedCount + 1) * scheduledIntervalMs
        let spacingTarget = (lastDispatchActiveMs ?? 0.0) + scheduledIntervalMs
        let targetActiveMs = max(baselineTarget, spacingTarget)
        return max(0.0, targetActiveMs - active)
    }

    /// Genuine sliding-window WPM computed strictly from character key-down dispatch intervals
    /// inside [active - rollingWindowMs, active]. Returns 0.0 when fewer than 2 samples fall in window.
    func rollingWindowWpm(atActiveMs active: Double, candidateTimestamp: Double? = nil) -> Double {
        let samples = candidateTimestamp.map { activeDispatchTimestampsMs + [$0] } ?? activeDispatchTimestampsMs
        let cutoff = active - rollingWindowMs
        let inWindow = samples.filter { $0 >= cutoff }
        guard inWindow.count >= 2,
              let first = inWindow.first,
              let last = inWindow.last else {
            return 0.0
        }
        let spanMs = last - first
        guard spanMs > 0 else {
            return Double.infinity
        }
        let completedIntervals = Double(inWindow.count - 1)
        return (completedIntervals / Self.charsPerWord) / (spanMs / 60_000.0)
    }

    func rollingWindowWpm(nowMs: Double) -> Double {
        rollingWindowWpm(atActiveMs: activeElapsedMs(nowMs: nowMs))
    }

    /// Cumulative dispatch-rate estimate over total active elapsed time since clock start.
    func cumulativeDispatchRateWpm(nowMs: Double) -> Double {
        let active = activeElapsedMs(nowMs: nowMs)
        guard dispatchedCount > 0, active > 0 else { return 0.0 }
        return (Double(dispatchedCount) / Self.charsPerWord) / (active / 60_000.0)
    }

    /// Hard pre-dispatch gate enforced immediately before every character keyDown post call.
    /// Enforces >= 300.0 ms floor, <= 40.0 WPM rolling-window cadence, and <= 40.0 WPM cumulative rate.
    func authorizeAndRecordDispatch(nowMs: Double, forcedTestIntervalMs: Double? = nil) throws {
        let active = activeElapsedMs(nowMs: nowMs)
        let candidateActiveMs: Double
        if let prev = lastDispatchActiveMs {
            let gap = forcedTestIntervalMs ?? (active - prev)
            if gap < Self.hardMinIntervalMs {
                throw GovernorError.overspeedViolation(
                    detail: String(format: "Inter-character keyDown interval %.2f ms below hard %.2f ms floor.", gap, Self.hardMinIntervalMs)
                )
            }
            candidateActiveMs = prev + gap
            intervalsMs.append(gap)
        } else {
            let firstCharMs = forcedTestIntervalMs ?? active
            if firstCharMs < Self.hardMinIntervalMs {
                throw GovernorError.overspeedViolation(
                    detail: String(format: "Initial char dispatched at %.2f ms (< %.2f ms ceiling).", firstCharMs, Self.hardMinIntervalMs)
                )
            }
            candidateActiveMs = firstCharMs
        }

        let rollingWpm = rollingWindowWpm(atActiveMs: candidateActiveMs, candidateTimestamp: candidateActiveMs)
        if !rollingWpm.isFinite || rollingWpm > Self.hardMaxWpm + 0.001 {
            throw GovernorError.overspeedViolation(
                detail: String(format: "Rolling-window cadence %.2f WPM exceeds %.2f WPM ceiling.", rollingWpm, Self.hardMaxWpm)
            )
        }

        let projectedCount = dispatchedCount + 1
        let projectedCumulativeWpm = (Double(projectedCount) / Self.charsPerWord) / (max(1.0, candidateActiveMs) / 60_000.0)
        if projectedCumulativeWpm > Self.hardMaxWpm + 0.001 {
            throw GovernorError.overspeedViolation(
                detail: String(format: "Cumulative dispatch rate %.2f WPM exceeds %.2f WPM ceiling.", projectedCumulativeWpm, Self.hardMaxWpm)
            )
        }

        peakRollingWindowWpm = max(peakRollingWindowWpm, rollingWpm)
        peakCumulativeDispatchRateWpm = max(peakCumulativeDispatchRateWpm, projectedCumulativeWpm)
        lastDispatchActiveMs = candidateActiveMs
        activeDispatchTimestampsMs.append(candidateActiveMs)
        dispatchedCount = projectedCount
    }
}

// MARK: - Keymap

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

// MARK: - Focus Verification Abstraction

enum FocusVerificationError: Equatable {
    case ok
    case appFocusLoss(frontmostBundle: String)
    case appTerminated
    case windowFocusLoss
    case controlFocusLoss
    case focusedControlUnavailable
    case unapprovedControlRole(role: String)
    case disallowedSearchOrAddressControl(detail: String)
    case nonEditableControl
}

struct FocusSnapshot {
    let bundleId: String?
    let pid: pid_t
    let isTerminated: Bool
    let windowTitle: String?
    let elementRole: String?
    let elementSubrole: String?
    let elementTitle: String?
    let elementDescription: String?
    let axValue: String?
    let isValueSettable: Bool
    let axWindow: AXUIElement?
    let axElement: AXUIElement?
    let windowToken: String?
    let elementToken: String?
}

struct PinnedFocusTarget {
    let bundleId: String
    let pid: pid_t
    let windowTitle: String?
    let elementRole: String?
    let initialAxValue: String?
    let axWindow: AXUIElement?
    let axElement: AXUIElement?
    let windowToken: String?
    let elementToken: String?

    private static let disallowedControlHints = [
        "address", "omnibox", "search", "find in page", "url", "location bar"
    ]

    static func validateEditableTarget(_ snap: FocusSnapshot) -> FocusVerificationError {
        if snap.isTerminated {
            return .appTerminated
        }
        guard snap.axElement != nil || snap.elementToken != nil else {
            return .focusedControlUnavailable
        }
        let role = snap.elementRole ?? ""
        guard role == kAXTextAreaRole as String || role == kAXTextFieldRole as String else {
            return .unapprovedControlRole(role: role.isEmpty ? "unknown" : role)
        }
        if let sub = snap.elementSubrole, sub == "AXSearchField" {
            return .disallowedSearchOrAddressControl(detail: "subrole=AXSearchField")
        }
        let combinedMeta = "\(snap.elementTitle ?? "") \(snap.elementDescription ?? "")".lowercased()
        for hint in disallowedControlHints where combinedMeta.contains(hint) {
            return .disallowedSearchOrAddressControl(detail: "matched=\(hint)")
        }
        guard snap.axValue != nil && snap.isValueSettable else {
            return .nonEditableControl
        }
        return .ok
    }

    func verify(against current: FocusSnapshot) -> FocusVerificationError {
        if current.isTerminated {
            return .appTerminated
        }
        guard current.pid == pid && current.bundleId == bundleId else {
            return .appFocusLoss(frontmostBundle: current.bundleId ?? "none")
        }
        if let pinnedWin = axWindow {
            guard let curWin = current.axWindow, CFEqual(pinnedWin, curWin) else {
                return .windowFocusLoss
            }
        } else if let pinnedWinTok = windowToken {
            guard current.windowToken == pinnedWinTok else {
                return .windowFocusLoss
            }
        }

        if let pinnedElem = axElement {
            guard let curElem = current.axElement else {
                return .focusedControlUnavailable
            }
            guard CFEqual(pinnedElem, curElem) else {
                return .controlFocusLoss
            }
        } else if let pinnedElemTok = elementToken {
            guard let curElemTok = current.elementToken else {
                return .focusedControlUnavailable
            }
            guard curElemTok == pinnedElemTok else {
                return .controlFocusLoss
            }
        } else {
            return .focusedControlUnavailable
        }

        let editabilityCheck = Self.validateEditableTarget(current)
        if editabilityCheck != .ok {
            return editabilityCheck
        }

        return .ok
    }
}

protocol FocusInspector {
    func currentFocus() -> FocusSnapshot
    func activateBundle(_ bundleId: String)
}

func copyAXValue(_ element: AXUIElement, _ attr: String) -> CFTypeRef? {
    var out: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(element, attr as CFString, &out)
    return err == .success ? out : nil
}

func isAXAttributeSettable(_ element: AXUIElement, _ attr: String) -> Bool {
    var settable: DarwinBoolean = false
    let err = AXUIElementIsAttributeSettable(element, attr as CFString, &settable)
    return err == .success && settable.boolValue
}

final class LiveAXFocusInspector: FocusInspector {
    func currentFocus() -> FocusSnapshot {
        guard let frontApp = NSWorkspace.shared.frontmostApplication else {
            return FocusSnapshot(
                bundleId: nil, pid: -1, isTerminated: true, windowTitle: nil,
                elementRole: nil, elementSubrole: nil, elementTitle: nil, elementDescription: nil,
                axValue: nil, isValueSettable: false, axWindow: nil, axElement: nil,
                windowToken: nil, elementToken: nil
            )
        }
        let root = AXUIElementCreateApplication(frontApp.processIdentifier)
        AXUIElementSetMessagingTimeout(root, 0.35)
        let win = copyAXValue(root, kAXFocusedWindowAttribute).map { $0 as! AXUIElement }
        let title = win.flatMap { copyAXValue($0, kAXTitleAttribute) as? String }
        let elem = copyAXValue(root, kAXFocusedUIElementAttribute).map { $0 as! AXUIElement }
        let role = elem.flatMap { copyAXValue($0, kAXRoleAttribute) as? String }
        let subrole = elem.flatMap { copyAXValue($0, kAXSubroleAttribute) as? String }
        let elemTitle = elem.flatMap { copyAXValue($0, kAXTitleAttribute) as? String }
        let elemDesc = elem.flatMap { copyAXValue($0, kAXDescriptionAttribute) as? String }
        let val = elem.flatMap { copyAXValue($0, kAXValueAttribute) as? String }
        let settable = elem.map { isAXAttributeSettable($0, kAXValueAttribute) } ?? false
        return FocusSnapshot(
            bundleId: frontApp.bundleIdentifier,
            pid: frontApp.processIdentifier,
            isTerminated: frontApp.isTerminated,
            windowTitle: title,
            elementRole: role,
            elementSubrole: subrole,
            elementTitle: elemTitle,
            elementDescription: elemDesc,
            axValue: val,
            isValueSettable: settable,
            axWindow: win,
            axElement: elem,
            windowToken: nil,
            elementToken: nil
        )
    }

    func activateBundle(_ bundleId: String) {
        if let other = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).first {
            other.activate()
            RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.35))
        }
    }
}

// MARK: - Keyboard Event Sink & Dispatch Accounting

enum KeyboardEventKind: String {
    case shiftDown
    case keyDown
    case keyUp
    case shiftUp
}

protocol KeyboardEventSink {
    func createEvent(kind: KeyboardEventKind, keyCode: CGKeyCode, shiftMask: Bool) -> AnyObject?
    func postEvent(_ event: AnyObject, kind: KeyboardEventKind, keyCode: CGKeyCode)
}

final class LiveCGEventSink: KeyboardEventSink {
    private let source: CGEventSource

    init(source: CGEventSource) {
        self.source = source
    }

    func createEvent(kind: KeyboardEventKind, keyCode: CGKeyCode, shiftMask: Bool) -> AnyObject? {
        let isDown = (kind == .shiftDown || kind == .keyDown)
        let vk = (kind == .shiftDown || kind == .shiftUp) ? CGKeyCode(kVK_Shift) : keyCode
        guard let ev = CGEvent(keyboardEventSource: source, virtualKey: vk, keyDown: isDown) else {
            return nil
        }
        switch kind {
        case .shiftDown:
            ev.flags = .maskShift
        case .shiftUp:
            ev.flags = []
        case .keyDown, .keyUp:
            ev.flags = shiftMask ? .maskShift : []
        }
        return ev
    }

    func postEvent(_ event: AnyObject, kind: KeyboardEventKind, keyCode: CGKeyCode) {
        (event as! CGEvent).post(tap: .cghidEventTap)
    }
}

struct DispatchAccounting {
    var charEventObjectsCreated = 0
    var charEventObjectsFailed = 0
    var charDownPostInvoked = 0
    var charUpPostInvoked = 0
    var completedCharacters = 0

    var modifierEventObjectsCreated = 0
    var modifierNormalConstructionFailures = 0
    var modifierDownPostInvoked = 0
    var modifierUpPostInvoked = 0

    var modifierCleanupAttempted = 0
    var modifierCleanupObjectsCreated = 0
    var modifierCleanupConstructionFailures = 0
    var modifierCleanupPostInvoked = 0
    var modifierCleanupErrors: [String] = []
    var modifierPossiblyHeldAfterExit = false

    var postAbortCharKeyDownAttempts = 0
    var postAbortCharUpCleanupAttempts = 0
    var postAbortModifierDownAttempts = 0
    var postAbortModifierCleanupAttempts = 0
    var postAbortEventSequence: [[String: Any]] = []

    var characterDispatchTimestampsMs: [Double] = []
    var modifierDispatchTimestampsMs: [Double] = []
}

// MARK: - Runner Engine

struct ArenaRunOptions {
    var targetBundle = "com.google.Chrome"
    var text = "read today summer"
    var wpm: Double = ArenaSpeedGovernor.defaultWpm
    var authorizeSpeedWpm: Double? = nil
    var arenaAuthorized = false
    var holdMs: Double = 16.0
    var hudMode = false
    var readAxAfter = false
    var requireTitleSubstrings: [String] = []
    var forbidTitleSubstrings: [String] = ["arena", "contest", "leaderboard"]
    var simulatePauseAt: Int? = nil
    var simulatePauseMs: Double = 500.0
    var simulateStopAt: Int? = nil
    var simulateFocusLossAt: Int? = nil
    var switchBundle = "com.apple.finder"
    var simulateOverspeedAt: Int? = nil
}

struct ArenaRunOutcome {
    let ok: Bool
    let stopReason: String
    let exitCode: Int32
    let payload: [String: Any]
}

final class ArenaRunner {
    private let cfg: ArenaRunOptions
    private let governor: ArenaSpeedGovernor
    private let clock: ClockSource
    private let focusInspector: FocusInspector
    private let eventSink: KeyboardEventSink

    init(
        cfg: ArenaRunOptions,
        governor: ArenaSpeedGovernor,
        clock: ClockSource,
        focusInspector: FocusInspector,
        eventSink: KeyboardEventSink
    ) {
        self.cfg = cfg
        self.governor = governor
        self.clock = clock
        self.focusInspector = focusInspector
        self.eventSink = eventSink
    }

    static func stopReason(for focusError: FocusVerificationError) -> String {
        switch focusError {
        case .ok: return "ok"
        case .appFocusLoss: return "focus_loss"
        case .appTerminated: return "target_terminated"
        case .windowFocusLoss: return "window_focus_loss"
        case .controlFocusLoss: return "control_focus_loss"
        case .focusedControlUnavailable: return "focused_control_unavailable"
        case .unapprovedControlRole: return "unapproved_focused_control"
        case .disallowedSearchOrAddressControl: return "disallowed_browser_control"
        case .nonEditableControl: return "non_editable_focused_control"
        }
    }

    func execute(
        hud: ArenaHudPanel? = nil,
        shouldStop: () -> Bool = { false },
        pumpPhase: (_ pauseRequested: inout Bool, _ resumeRequested: inout Bool, _ paused: inout Bool) -> Void = { _, _, _ in }
    ) -> ArenaRunOutcome {
        let characters = Array(cfg.text)

        let initialFocus = focusInspector.currentFocus()
        guard !initialFocus.isTerminated, initialFocus.bundleId == cfg.targetBundle else {
            hud?.orderOut(nil)
            return ArenaRunOutcome(
                ok: false,
                stopReason: "target_not_focused",
                exitCode: 1,
                payload: [
                    "ok": false,
                    "error": "target_not_focused",
                    "frontmost": initialFocus.bundleId ?? "none",
                ]
            )
        }

        let titleLower = (initialFocus.windowTitle ?? "").lowercased()
        for f in cfg.forbidTitleSubstrings where titleLower.contains(f) {
            hud?.orderOut(nil)
            return ArenaRunOutcome(
                ok: false,
                stopReason: "forbidden_window_title",
                exitCode: 3,
                payload: [
                    "ok": false,
                    "error": "forbidden_window_title",
                    "matched": f,
                    "windowTitle": initialFocus.windowTitle ?? "",
                ]
            )
        }
        if !cfg.requireTitleSubstrings.isEmpty && !cfg.requireTitleSubstrings.allSatisfy({ titleLower.contains($0) }) {
            hud?.orderOut(nil)
            return ArenaRunOutcome(
                ok: false,
                stopReason: "target_window_not_positively_identified",
                exitCode: 3,
                payload: [
                    "ok": false,
                    "error": "target_window_not_positively_identified",
                    "windowTitle": initialFocus.windowTitle ?? "",
                ]
            )
        }

        let pinnedTarget = PinnedFocusTarget(
            bundleId: cfg.targetBundle,
            pid: initialFocus.pid,
            windowTitle: initialFocus.windowTitle,
            elementRole: initialFocus.elementRole,
            initialAxValue: initialFocus.axValue,
            axWindow: initialFocus.axWindow,
            axElement: initialFocus.axElement,
            windowToken: initialFocus.windowToken,
            elementToken: initialFocus.elementToken
        )

        let pinCheck = pinnedTarget.verify(against: initialFocus)
        if pinCheck != .ok {
            let reason = Self.stopReason(for: pinCheck)
            hud?.orderOut(nil)
            return ArenaRunOutcome(
                ok: false,
                stopReason: reason,
                exitCode: 1,
                payload: [
                    "ok": false,
                    "error": reason,
                    "windowTitle": initialFocus.windowTitle ?? "",
                ]
            )
        }

        var accounting = DispatchAccounting()
        var stopReason = "completed"
        var abortTriggered = false
        var focusLostAtIndex: Int? = nil
        var focusLostDuringHoldAtIndex: Int? = nil
        var pauseEvents = 0
        var pauseLatencyMs: Double? = nil
        var resumeLatencyMs: Double? = nil
        var paused = false
        var pauseReq = false
        var resumeReq = false

        func markAbort(_ reason: String) {
            if !abortTriggered {
                abortTriggered = true
                stopReason = reason
            }
        }

        func invokePost(_ event: AnyObject, kind: KeyboardEventKind, keyCode: CGKeyCode, isCleanup: Bool) {
            let ts = clock.nowMs()
            if abortTriggered {
                switch kind {
                case .keyDown:
                    accounting.postAbortCharKeyDownAttempts += 1
                case .keyUp:
                    accounting.postAbortCharUpCleanupAttempts += 1
                case .shiftDown:
                    accounting.postAbortModifierDownAttempts += 1
                case .shiftUp:
                    accounting.postAbortModifierCleanupAttempts += 1
                }
                accounting.postAbortEventSequence.append([
                    "kind": kind.rawValue,
                    "keyCode": Int(keyCode),
                    "timestampMs": Double((ts * 100).rounded() / 100),
                    "classification": isCleanup ? "cleanup" : "unexpected_new_input",
                ])
            }
            eventSink.postEvent(event, kind: kind, keyCode: keyCode)
        }

        governor.startClock(nowMs: clock.nowMs())

        for (index, ch) in characters.enumerated() {
            if abortTriggered { break }
            if cfg.simulateStopAt == index || shouldStop() {
                markAbort("stopped")
                break
            }

            if cfg.simulateFocusLossAt == index {
                focusInspector.activateBundle(cfg.switchBundle)
            }

            if cfg.simulatePauseAt == index {
                let pReq = clock.nowMs()
                governor.pauseClock(nowMs: pReq)
                pauseLatencyMs = clock.nowMs() - pReq
                pauseEvents += 1
                clock.sleepMs(cfg.simulatePauseMs)
                let rReq = clock.nowMs()
                governor.resumeClock(nowMs: rReq)
                resumeLatencyMs = clock.nowMs() - rReq
            }

            // Pace wait using active governor cadence
            while true {
                pumpPhase(&pauseReq, &resumeReq, &paused)
                if shouldStop() { markAbort("stopped"); break }
                if pauseReq {
                    let pReq = clock.nowMs()
                    governor.pauseClock(nowMs: pReq)
                    pauseLatencyMs = clock.nowMs() - pReq
                    pauseEvents += 1
                    pauseReq = false
                    paused = true
                    hud?.update("Arena Governor · Paused", buttonTitle: "Resume")
                }
                while paused && !shouldStop() {
                    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.03))
                    pumpPhase(&pauseReq, &resumeReq, &paused)
                }
                if shouldStop() { markAbort("stopped"); break }
                if resumeReq {
                    let rReq = clock.nowMs()
                    governor.resumeClock(nowMs: rReq)
                    resumeLatencyMs = clock.nowMs() - rReq
                    resumeReq = false
                    paused = false
                    hud?.update("Arena Governor (\(Int(cfg.wpm)) WPM) · Active", buttonTitle: "Pause")
                }

                let waitFocusCheck = pinnedTarget.verify(against: focusInspector.currentFocus())
                if waitFocusCheck != .ok {
                    markAbort(Self.stopReason(for: waitFocusCheck))
                    focusLostAtIndex = index
                    break
                }

                let waitMs = governor.nextDelayMs(nowMs: clock.nowMs())
                if waitMs <= 0.5 { break }
                let step = min(waitMs, 25.0)
                if hud != nil {
                    RunLoop.main.run(until: Date(timeIntervalSinceNow: step / 1000.0))
                } else {
                    clock.sleepMs(step)
                }
            }
            if abortTriggered { break }

            // Final focus verification before constructing/posting any event for this character
            let preCharFocus = pinnedTarget.verify(against: focusInspector.currentFocus())
            if preCharFocus != .ok {
                markAbort(Self.stopReason(for: preCharFocus))
                focusLostAtIndex = index
                break
            }

            guard let stroke = ansiKeyMap[ch] else {
                markAbort("unsupported_character")
                break
            }

            // Structured per-character dispatch with guaranteed Shift cleanup via defer.
            // shiftHeld stays true unless shiftUp creation + post invocation actually runs.
            var shiftHeld = false
            defer {
                if shiftHeld {
                    accounting.modifierCleanupAttempted += 1
                    if let shiftUpEv = eventSink.createEvent(kind: .shiftUp, keyCode: CGKeyCode(kVK_Shift), shiftMask: false) {
                        accounting.modifierCleanupObjectsCreated += 1
                        accounting.modifierDispatchTimestampsMs.append(clock.nowMs())
                        invokePost(shiftUpEv, kind: .shiftUp, keyCode: CGKeyCode(kVK_Shift), isCleanup: true)
                        accounting.modifierCleanupPostInvoked += 1
                        shiftHeld = false
                    } else {
                        accounting.modifierCleanupConstructionFailures += 1
                        accounting.modifierCleanupErrors.append(
                            "Structured cleanup failed to construct shiftUp CGEvent at index \(index)."
                        )
                    }
                }
                if shiftHeld {
                    accounting.modifierPossiblyHeldAfterExit = true
                }
            }

            if stroke.shift {
                guard let shiftDownEv = eventSink.createEvent(kind: .shiftDown, keyCode: CGKeyCode(kVK_Shift), shiftMask: true) else {
                    accounting.modifierNormalConstructionFailures += 1
                    markAbort("event_construction_failed")
                    break
                }
                accounting.modifierEventObjectsCreated += 1
                accounting.modifierDispatchTimestampsMs.append(clock.nowMs())
                accounting.modifierDownPostInvoked += 1
                invokePost(shiftDownEv, kind: .shiftDown, keyCode: CGKeyCode(kVK_Shift), isCleanup: false)
                shiftHeld = true
                clock.sleepMs(2.0)

                if shouldStop() {
                    markAbort("stopped")
                    break
                }
                let postShiftFocus = pinnedTarget.verify(against: focusInspector.currentFocus())
                if postShiftFocus != .ok {
                    markAbort(Self.stopReason(for: postShiftFocus))
                    focusLostAtIndex = index
                    break
                }
            }

            guard let downEv = eventSink.createEvent(kind: .keyDown, keyCode: stroke.keyCode, shiftMask: stroke.shift) else {
                accounting.charEventObjectsFailed += 1
                markAbort("event_construction_failed")
                break
            }
            accounting.charEventObjectsCreated += 1

            guard let upEv = eventSink.createEvent(kind: .keyUp, keyCode: stroke.keyCode, shiftMask: stroke.shift) else {
                accounting.charEventObjectsFailed += 1
                markAbort("event_construction_failed")
                break
            }
            accounting.charEventObjectsCreated += 1

            // Pre-keyDown governor check right at the keyDown dispatch call boundary
            let forcedInterval: Double? = (cfg.simulateOverspeedAt == index) ? 120.0 : nil
            let keyDownBoundaryNow = clock.nowMs()
            do {
                try governor.authorizeAndRecordDispatch(nowMs: keyDownBoundaryNow, forcedTestIntervalMs: forcedInterval)
            } catch {
                markAbort("governor_overspeed_abort")
                break
            }

            // Invariant: never initiate a character keyDown after abort
            if abortTriggered { break }

            // Unavoidable microsecond WindowServer race exists between final focus check and post().
            accounting.characterDispatchTimestampsMs.append(keyDownBoundaryNow)
            accounting.charDownPostInvoked += 1
            invokePost(downEv, kind: .keyDown, keyCode: stroke.keyCode, isCleanup: false)

            // Hold key cleanly and emit keyUp on exit (including mid-hold cancel or focus loss)
            var keyUpPosted = false
            defer {
                if !keyUpPosted {
                    accounting.charUpPostInvoked += 1
                    invokePost(upEv, kind: .keyUp, keyCode: stroke.keyCode, isCleanup: true)
                    keyUpPosted = true
                }
            }

            let holdStart = clock.nowMs()
            while clock.nowMs() - holdStart < cfg.holdMs {
                if shouldStop() {
                    markAbort("stopped")
                    break
                }
                let holdFocus = pinnedTarget.verify(against: focusInspector.currentFocus())
                if holdFocus != .ok {
                    markAbort(Self.stopReason(for: holdFocus))
                    focusLostAtIndex = index
                    focusLostDuringHoldAtIndex = index
                    break
                }
                let remaining = cfg.holdMs - (clock.nowMs() - holdStart)
                if remaining > 0 {
                    clock.sleepMs(min(4.0, remaining))
                }
            }

            accounting.charUpPostInvoked += 1
            invokePost(upEv, kind: .keyUp, keyCode: stroke.keyCode, isCleanup: abortTriggered)
            keyUpPosted = true
            accounting.completedCharacters += 1

            if stroke.shift {
                clock.sleepMs(2.0)
                if !abortTriggered {
                    if let shiftUpEv = eventSink.createEvent(kind: .shiftUp, keyCode: CGKeyCode(kVK_Shift), shiftMask: false) {
                        accounting.modifierEventObjectsCreated += 1
                        accounting.modifierDispatchTimestampsMs.append(clock.nowMs())
                        accounting.modifierUpPostInvoked += 1
                        invokePost(shiftUpEv, kind: .shiftUp, keyCode: CGKeyCode(kVK_Shift), isCleanup: false)
                        shiftHeld = false
                    } else {
                        accounting.modifierNormalConstructionFailures += 1
                        accounting.modifierCleanupErrors.append(
                            "Normal-path failed to construct shiftUp CGEvent after keyUp at index \(index); invoking structured cleanup."
                        )
                        markAbort("modifier_cleanup_failed")
                        // Deliberately keep shiftHeld = true so outer defer attempts structured cleanup!
                    }
                }
            }

            if abortTriggered {
                break
            }
            hud?.update("Arena Governor · \(accounting.completedCharacters)/\(characters.count)", buttonTitle: "Pause")
        }

        hud?.orderOut(nil)
        let finalNow = clock.nowMs()
        let activeMs = governor.activeElapsedMs(nowMs: finalNow)
        let cumulativeWpm = governor.cumulativeDispatchRateWpm(nowMs: finalNow)
        let currentRollingWpm = governor.rollingWindowWpm(nowMs: finalNow)
        clock.sleepMs(200.0)

        var axReadbackSupported = false
        var axMatchedExpected: Bool? = nil
        var axObservedDelta: String? = nil
        var axObservedCharCount: Int? = nil
        if cfg.readAxAfter {
            let finalFocus = focusInspector.currentFocus()
            if finalFocus.pid == pinnedTarget.pid && !finalFocus.isTerminated,
               let beforeVal = pinnedTarget.initialAxValue,
               let afterVal = finalFocus.axValue {
                axReadbackSupported = true
                let expectedDelivered = String(characters.prefix(accounting.completedCharacters))
                let delta = afterVal.hasPrefix(beforeVal) ? String(afterVal.dropFirst(beforeVal.count)) : afterVal
                axObservedDelta = delta
                axObservedCharCount = delta.count
                axMatchedExpected = (delta == expectedDelivered)
            }
        }

        let isCleanSuccess = stopReason == "completed"
            && !abortTriggered
            && cumulativeWpm <= ArenaSpeedGovernor.hardMaxWpm
            && governor.peakRollingWindowWpm <= ArenaSpeedGovernor.hardMaxWpm
            && accounting.modifierNormalConstructionFailures == 0
            && accounting.modifierCleanupConstructionFailures == 0
            && !accounting.modifierPossiblyHeldAfterExit
            && accounting.postAbortCharKeyDownAttempts == 0
            && (!cfg.readAxAfter || axMatchedExpected == true)

        var out: [String: Any] = [
            "ok": isCleanSuccess,
            "stopReason": stopReason,
            "requestedWpm": governor.requestedWpm,
            "scheduledWpm": Double((governor.scheduledWpm * 100).rounded() / 100),
            "cumulativeDispatchRateWpm": Double((cumulativeWpm * 100).rounded() / 100),
            "peakCumulativeDispatchRateWpm": Double((governor.peakCumulativeDispatchRateWpm * 100).rounded() / 100),
            "rollingWindowWpm": Double((currentRollingWpm * 100).rounded() / 100),
            "peakRollingWindowWpm": Double((governor.peakRollingWindowWpm * 100).rounded() / 100),
            "rollingWindowMs": governor.rollingWindowMs,
            "rollingWindowDefinition": "trailing_5000ms_active_char_keydown_cadence",
            "hardCeilingWpm": ArenaSpeedGovernor.hardMaxWpm,
            "scheduledIntervalMs": Double((governor.scheduledIntervalMs * 100).rounded() / 100),
            "minMeasuredIntervalMs": governor.intervalsMs.min().map { Double(($0 * 100).rounded() / 100) } ?? NSNull(),
            "meanMeasuredIntervalMs": governor.intervalsMs.isEmpty ? NSNull() : Double(((governor.intervalsMs.reduce(0, +) / Double(governor.intervalsMs.count)) * 100).rounded() / 100),
            "maxMeasuredIntervalMs": governor.intervalsMs.max().map { Double(($0 * 100).rounded() / 100) } ?? NSNull(),
            "characterIntervalsMs": governor.intervalsMs.map { Double(($0 * 100).rounded() / 100) },
            "characterDispatchTimestampsMs": accounting.characterDispatchTimestampsMs.map { Double(($0 * 100).rounded() / 100) },
            "modifierDispatchTimestampsMs": accounting.modifierDispatchTimestampsMs.map { Double(($0 * 100).rounded() / 100) },
            "timingSource": "monotonic_dispatch_call_boundary_not_physical_keyboard",
            "deliverySemantics": "unacknowledged_cgevent_post",
            "postAcknowledgedByTarget": false,
            "attemptedChars": characters.count,
            "completedCharacters": accounting.completedCharacters,
            "charEventObjectsCreated": accounting.charEventObjectsCreated,
            "charEventObjectsFailed": accounting.charEventObjectsFailed,
            "charDownPostInvoked": accounting.charDownPostInvoked,
            "charUpPostInvoked": accounting.charUpPostInvoked,
            "modifierEventObjectsCreated": accounting.modifierEventObjectsCreated,
            "modifierNormalConstructionFailures": accounting.modifierNormalConstructionFailures,
            "modifierDownPostInvoked": accounting.modifierDownPostInvoked,
            "modifierUpPostInvoked": accounting.modifierUpPostInvoked,
            "modifierCleanupAttempted": accounting.modifierCleanupAttempted,
            "modifierCleanupObjectsCreated": accounting.modifierCleanupObjectsCreated,
            "modifierCleanupConstructionFailures": accounting.modifierCleanupConstructionFailures,
            "modifierCleanupPostInvoked": accounting.modifierCleanupPostInvoked,
            "modifierCleanupErrors": accounting.modifierCleanupErrors,
            "modifierPossiblyHeldAfterExit": accounting.modifierPossiblyHeldAfterExit,
            "modifierReleaseAcknowledged": false,
            "modifierReleaseNote": "OS-level modifier release cannot be acknowledged through CGEvent.post().",
            "postAbortCharKeyDownAttempts": accounting.postAbortCharKeyDownAttempts,
            "postAbortCharUpCleanupAttempts": accounting.postAbortCharUpCleanupAttempts,
            "postAbortModifierDownAttempts": accounting.postAbortModifierDownAttempts,
            "postAbortModifierCleanupAttempts": accounting.postAbortModifierCleanupAttempts,
            "postAbortEventSequence": accounting.postAbortEventSequence,
            "focusLostAtIndex": focusLostAtIndex ?? NSNull(),
            "focusLostDuringHoldAtIndex": focusLostDuringHoldAtIndex ?? NSNull(),
            "focusRaceNote": "Unavoidable microsecond WindowServer race exists between final AX focus verification and CGEvent.post().",
            "activeElapsedMs": Double((activeMs * 100).rounded() / 100),
            "pauseEvents": pauseEvents,
            "pauseLatencyMs": pauseLatencyMs ?? NSNull(),
            "resumeLatencyMs": resumeLatencyMs ?? NSNull(),
            "axReadbackSupported": axReadbackSupported,
        ]
        if let axMatchedExpected { out["axDeltaMatchedDispatched"] = axMatchedExpected }
        if let axObservedDelta { out["axObservedDelta"] = axObservedDelta }
        if let axObservedCharCount { out["axObservedCharCount"] = axObservedCharCount }

        let code: Int32 = (stopReason == "governor_overspeed_abort") ? 5 : 0
        return ArenaRunOutcome(ok: isCleanSuccess, stopReason: stopReason, exitCode: code, payload: out)
    }
}

// MARK: - HUD Panel & CLI Parse

func parseArgs() -> ArenaRunOptions {
    var cfg = ArenaRunOptions()
    let args = CommandLine.arguments
    var i = 1
    while i < args.count {
        switch args[i] {
        case "--target-bundle":
            i += 1; if i < args.count { cfg.targetBundle = args[i] }
        case "--text":
            i += 1; if i < args.count { cfg.text = args[i] }
        case "--wpm":
            i += 1; if i < args.count, let v = Double(args[i]) { cfg.wpm = v }
        case "--authorize-speed":
            i += 1; if i < args.count, let v = Double(args[i]) { cfg.authorizeSpeedWpm = v }
        case "--arena-authorized":
            cfg.arenaAuthorized = true
        case "--hold-ms":
            i += 1; if i < args.count, let v = Double(args[i]) { cfg.holdMs = max(5.0, min(80.0, v)) }
        case "--hud":
            cfg.hudMode = true
        case "--read-ax":
            cfg.readAxAfter = true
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
        case "--simulate-pause-at":
            i += 1; if i < args.count, let v = Int(args[i]) { cfg.simulatePauseAt = v }
        case "--pause-ms":
            i += 1; if i < args.count, let v = Double(args[i]) { cfg.simulatePauseMs = max(50.0, v) }
        case "--simulate-stop-at":
            i += 1; if i < args.count, let v = Int(args[i]) { cfg.simulateStopAt = v }
        case "--simulate-focus-loss-at":
            i += 1; if i < args.count, let v = Int(args[i]) { cfg.simulateFocusLossAt = v }
        case "--simulate-overspeed-at":
            i += 1; if i < args.count, let v = Int(args[i]) { cfg.simulateOverspeedAt = v }
        default:
            break
        }
        i += 1
    }
    return cfg
}

final class ArenaHudPanel: NSPanel {
    private let statusLabel = NSTextField(labelWithString: "")
    private let actionBtn = NSButton(title: "Begin", target: nil, action: nil)
    private let stopBtn = NSButton(title: "Stop", target: nil, action: nil)
    var onAction: () -> Void = {}
    var onStop: () -> Void = {}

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
        statusLabel.textColor = .systemMint
        statusLabel.frame = NSRect(x: 16, y: 12, width: 300, height: 40)
        statusLabel.maximumNumberOfLines = 2
        contentView?.addSubview(statusLabel)

        actionBtn.target = self
        actionBtn.action = #selector(actionTapped)
        actionBtn.frame = NSRect(x: 326, y: 16, width: 92, height: 32)
        actionBtn.refusesFirstResponder = true
        contentView?.addSubview(actionBtn)

        stopBtn.target = self
        stopBtn.action = #selector(stopTapped)
        stopBtn.frame = NSRect(x: 426, y: 16, width: 78, height: 32)
        stopBtn.bezelColor = .systemRed
        stopBtn.refusesFirstResponder = true
        contentView?.addSubview(stopBtn)
    }

    override var canBecomeKey: Bool { false }
    @objc private func actionTapped() { onAction() }
    @objc private func stopTapped() { onStop() }

    func update(_ status: String, buttonTitle: String, enabled: Bool = true) {
        statusLabel.stringValue = status
        actionBtn.title = buttonTitle
        actionBtn.isEnabled = enabled
        if !isVisible, let frame = NSScreen.main?.visibleFrame {
            setFrameTopLeftPoint(NSPoint(x: frame.midX - 260, y: frame.maxY - 14))
            orderFrontRegardless()
        }
    }
}

func printJson(_ dict: [String: Any]) {
    let data = try! JSONSerialization.data(withJSONObject: dict, options: [.prettyPrinted, .sortedKeys])
    print(String(decoding: data, as: UTF8.self))
}

#if !TESTING
@main
struct ArenaExperimentMain {
    static func main() {
        _ = NSApplication.shared
        NSApp.setActivationPolicy(.accessory)
        let cfg = parseArgs()

        let governor: ArenaSpeedGovernor
        do {
            governor = try ArenaSpeedGovernor(
                requestedWpm: cfg.wpm,
                authorizedSpeedWpm: cfg.authorizeSpeedWpm
            )
        } catch {
            printJson(["ok": false, "error": "governor_rejected", "detail": "\(error)"])
            exit(4)
        }

        let characters = Array(cfg.text)
        let unmapped = characters.filter { ansiKeyMap[$0] == nil }.map { String($0) }
        guard !characters.isEmpty, unmapped.isEmpty else {
            printJson(["ok": false, "error": "unsupported_characters", "unmapped": unmapped])
            exit(4)
        }

        if !cfg.arenaAuthorized && cfg.targetBundle == "com.google.Chrome" {
            printJson([
                "ok": false,
                "error": "arena_authorization_required",
                "detail": "Refusing to interact with Arena without explicit --arena-authorized confirmation.",
            ])
            exit(3)
        }

        guard CGPreflightPostEventAccess() else {
            printJson(["ok": false, "error": "post_event_permission_denied"])
            exit(2)
        }
        guard let source = CGEventSource(stateID: .hidSystemState) else {
            printJson(["ok": false, "error": "cgevent_source_failed"])
            exit(1)
        }

        var hudPhase = cfg.hudMode ? "waiting_begin" : "running"
        var stopRequested = false
        let hud = cfg.hudMode ? ArenaHudPanel() : nil

        if let hud {
            hud.onAction = {
                if hudPhase == "waiting_begin" { hudPhase = "running" }
                else if hudPhase == "running" { hudPhase = "pause_requested" }
                else if hudPhase == "paused" { hudPhase = "resume_requested" }
            }
            hud.onStop = { stopRequested = true }
            hud.update("Arena Governor (\(Int(cfg.wpm)) WPM max 40)\nFocus input, click Begin", buttonTitle: "Begin")
            while hudPhase == "waiting_begin" && !stopRequested {
                RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.04))
            }
            if stopRequested {
                hud.orderOut(nil)
                printJson(["ok": false, "stopReason": "cancelled_before_begin"])
                exit(0)
            }
        }

        let runner = ArenaRunner(
            cfg: cfg,
            governor: governor,
            clock: MonotonicClock(),
            focusInspector: LiveAXFocusInspector(),
            eventSink: LiveCGEventSink(source: source)
        )
        let outcome = runner.execute(
            hud: hud,
            shouldStop: { stopRequested },
            pumpPhase: { pauseReq, resumeReq, _ in
                if hudPhase == "pause_requested" { pauseReq = true; hudPhase = "paused" }
                if hudPhase == "resume_requested" { resumeReq = true; hudPhase = "running" }
            }
        )
        printJson(outcome.payload)
        if outcome.exitCode != 0 {
            exit(outcome.exitCode)
        }
    }
}
#endif
