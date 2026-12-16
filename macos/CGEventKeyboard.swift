import AppKit
import ApplicationServices
import Carbon
import Carbon.HIToolbox
import CoreGraphics
import Foundation

enum CgSyncState: String {
    case synchronized = "SYNCHRONIZED"
    case verifying = "VERIFYING"
    case mismatchDetected = "MISMATCH_DETECTED"
    case recovering = "RECOVERING"
    case recoveryVerification = "RECOVERY_VERIFICATION"
    case aborted = "ABORTED"
}

enum CgMismatchKind: String {
    case none = "none"
    case missingCharacter = "missing_character"
    case staleReadback = "stale_readback"
    case substitution = "substitution"
    case extraCharacter = "extra_character"
    case prefixDivergence = "prefix_divergence"
    case outsidePrefixMutated = "outside_prefix_mutated"
    case readbackUnavailable = "readback_unavailable"
    case timeout = "timeout"
}

struct CgKeyStroke {
    let keyCode: CGKeyCode
    let shift: Bool
}

protocol CgKeymapProvider {
    var layoutId: String { get }
    var layoutName: String { get }
    var supportedLayouts: [String] { get }
    func stroke(for ch: Character) -> CgKeyStroke?
    func validateText(_ text: String) -> [String]
}

struct UsAnsiKeymap: CgKeymapProvider {
    let layoutId: String
    let layoutName: String
    let supportedLayouts: [String] = CgEventLayout.supportedInputSourceIds

    init(layoutId: String = "com.apple.keylayout.ABC", layoutName: String = "ABC") {
        self.layoutId = layoutId
        self.layoutName = layoutName
    }

    func stroke(for ch: Character) -> CgKeyStroke? {
        CgEventLayout.ansiMap[ch]
    }

    func validateText(_ text: String) -> [String] {
        CgEventLayout.validateText(text)
    }
}

enum CgEventLayout {
    static let supportedInputSourceIds = [
        "com.apple.keylayout.ABC",
        "com.apple.keylayout.US",
        "com.apple.keylayout.USExtended",
    ]

    static func currentInputSource() -> (id: String, name: String, supported: Bool) {
        guard let src = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue() else {
            return ("unknown", "Unknown", false)
        }
        let idPtr = TISGetInputSourceProperty(src, kTISPropertyInputSourceID)
        let namePtr = TISGetInputSourceProperty(src, kTISPropertyLocalizedName)
        let id = idPtr.map { Unmanaged<CFString>.fromOpaque($0).takeUnretainedValue() as String } ?? "unknown"
        let name = namePtr.map { Unmanaged<CFString>.fromOpaque($0).takeUnretainedValue() as String } ?? id
        return (id, name, Set(supportedInputSourceIds).contains(id))
    }

    static func currentKeymap() -> CgKeymapProvider {
        let info = currentInputSource()
        return UsAnsiKeymap(layoutId: info.id, layoutName: info.name)
    }

    static let backspaceKeyCode = CGKeyCode(kVK_Delete)

    static let ansiMap: [Character: CgKeyStroke] = [
        "a": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_A), shift: false),
        "b": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_B), shift: false),
        "c": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_C), shift: false),
        "d": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_D), shift: false),
        "e": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_E), shift: false),
        "f": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_F), shift: false),
        "g": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_G), shift: false),
        "h": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_H), shift: false),
        "i": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_I), shift: false),
        "j": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_J), shift: false),
        "k": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_K), shift: false),
        "l": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_L), shift: false),
        "m": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_M), shift: false),
        "n": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_N), shift: false),
        "o": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_O), shift: false),
        "p": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_P), shift: false),
        "q": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Q), shift: false),
        "r": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_R), shift: false),
        "s": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_S), shift: false),
        "t": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_T), shift: false),
        "u": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_U), shift: false),
        "v": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_V), shift: false),
        "w": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_W), shift: false),
        "x": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_X), shift: false),
        "y": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Y), shift: false),
        "z": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Z), shift: false),
        "A": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_A), shift: true),
        "B": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_B), shift: true),
        "C": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_C), shift: true),
        "D": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_D), shift: true),
        "E": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_E), shift: true),
        "F": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_F), shift: true),
        "G": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_G), shift: true),
        "H": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_H), shift: true),
        "I": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_I), shift: true),
        "J": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_J), shift: true),
        "K": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_K), shift: true),
        "L": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_L), shift: true),
        "M": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_M), shift: true),
        "N": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_N), shift: true),
        "O": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_O), shift: true),
        "P": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_P), shift: true),
        "Q": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Q), shift: true),
        "R": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_R), shift: true),
        "S": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_S), shift: true),
        "T": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_T), shift: true),
        "U": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_U), shift: true),
        "V": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_V), shift: true),
        "W": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_W), shift: true),
        "X": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_X), shift: true),
        "Y": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Y), shift: true),
        "Z": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Z), shift: true),
        "0": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_0), shift: false),
        "1": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_1), shift: false),
        "2": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_2), shift: false),
        "3": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_3), shift: false),
        "4": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_4), shift: false),
        "5": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_5), shift: false),
        "6": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_6), shift: false),
        "7": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_7), shift: false),
        "8": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_8), shift: false),
        "9": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_9), shift: false),
        "!": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_1), shift: true),
        "@": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_2), shift: true),
        "#": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_3), shift: true),
        "$": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_4), shift: true),
        "%": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_5), shift: true),
        "^": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_6), shift: true),
        "&": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_7), shift: true),
        "*": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_8), shift: true),
        "(": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_9), shift: true),
        ")": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_0), shift: true),
        " ": CgKeyStroke(keyCode: CGKeyCode(kVK_Space), shift: false),
        "\n": CgKeyStroke(keyCode: CGKeyCode(kVK_Return), shift: false),
        "\t": CgKeyStroke(keyCode: CGKeyCode(kVK_Tab), shift: false),
        "-": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Minus), shift: false),
        "_": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Minus), shift: true),
        "=": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Equal), shift: false),
        "+": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Equal), shift: true),
        "[": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_LeftBracket), shift: false),
        "{": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_LeftBracket), shift: true),
        "]": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_RightBracket), shift: false),
        "}": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_RightBracket), shift: true),
        "\\": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Backslash), shift: false),
        "|": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Backslash), shift: true),
        ";": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Semicolon), shift: false),
        ":": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Semicolon), shift: true),
        "'": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Quote), shift: false),
        "\"": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Quote), shift: true),
        ",": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Comma), shift: false),
        "<": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Comma), shift: true),
        ".": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Period), shift: false),
        ">": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Period), shift: true),
        "/": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Slash), shift: false),
        "?": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Slash), shift: true),
        "`": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Grave), shift: false),
        "~": CgKeyStroke(keyCode: CGKeyCode(kVK_ANSI_Grave), shift: true),
    ]

    static func validateText(_ text: String) -> [String] {
        var unsupported: [String] = []
        for ch in text where ansiMap[ch] == nil {
            unsupported.append(String(ch))
        }
        return unsupported
    }

    static func compatibilityMatrix() -> [Payload] {
        [
            [
                "id": "local.typex.testpad",
                "name": "TypeX Test Pad",
                "verification": "ax-readback",
                "editabilityCheck": "AXTextArea + AXValue settable",
                "notes": "Full per-key and final-document AX readback.",
            ],
            [
                "id": "com.apple.TextEdit",
                "name": "TextEdit",
                "verification": "ax-readback",
                "editabilityCheck": "AXTextArea + AXValue settable",
                "notes": "Disable smart quotes/dashes for exact punctuation parity.",
            ],
            [
                "id": "com.google.Chrome",
                "name": "Google Chrome",
                "verification": "ax-readback",
                "editabilityCheck": "AXTextArea/AXTextField + AXValue settable (address/search rejected)",
                "notes": "Supports standard editable textarea/input controls; canvas/custom editors may fall back to dispatch-only or fail editability.",
            ],
            [
                "id": "com.apple.Safari",
                "name": "Safari",
                "verification": "ax-readback",
                "editabilityCheck": "AXTextArea/AXTextField + AXValue settable (address/search rejected)",
                "notes": "Requires AXEditable text input focus.",
            ],
            [
                "id": "com.operasoftware.OperaGX",
                "name": "Opera GX",
                "verification": "ax-readback",
                "editabilityCheck": "AXTextArea/AXTextField + AXValue settable (address/search rejected)",
                "notes": "Chromium-based AX behavior.",
            ],
        ]
    }
}

protocol CgClockSource {
    func nowNs() -> UInt64
    func sleepMs(_ ms: Double)
}

struct MonotonicCgClock: CgClockSource {
    func nowNs() -> UInt64 {
        DispatchTime.now().uptimeNanoseconds
    }

    func sleepMs(_ ms: Double) {
        guard ms > 0 else { return }
        Thread.sleep(forTimeInterval: ms / 1000.0)
    }
}

struct CgFocusSnapshot {
    let frontmostPid: pid_t
    let frontmostBundleId: String?
    let appTerminated: Bool
    let axTrusted: Bool
    let postEventAccessGranted: Bool
    let windowElement: AnyObject?
    let windowTitle: String
    let focusedElement: AnyObject?
    let focusedRole: String?
    let focusedSubrole: String?
    let focusedRoleDescription: String?
    let focusedTitle: String?
    let focusedDescription: String?
    let focusedIdentifier: String?
    let valuePresent: Bool
    let valueSettable: Bool
    let valueString: String?
    let selectionLocation: Int?
    let selectionLength: Int?

    init(
        frontmostPid: pid_t,
        frontmostBundleId: String?,
        appTerminated: Bool,
        axTrusted: Bool,
        postEventAccessGranted: Bool,
        windowElement: AnyObject?,
        windowTitle: String,
        focusedElement: AnyObject?,
        focusedRole: String?,
        focusedSubrole: String?,
        focusedRoleDescription: String?,
        focusedTitle: String?,
        focusedDescription: String?,
        focusedIdentifier: String?,
        valuePresent: Bool,
        valueSettable: Bool,
        valueString: String?,
        selectionLocation: Int? = nil,
        selectionLength: Int? = nil
    ) {
        self.frontmostPid = frontmostPid
        self.frontmostBundleId = frontmostBundleId
        self.appTerminated = appTerminated
        self.axTrusted = axTrusted
        self.postEventAccessGranted = postEventAccessGranted
        self.windowElement = windowElement
        self.windowTitle = windowTitle
        self.focusedElement = focusedElement
        self.focusedRole = focusedRole
        self.focusedSubrole = focusedSubrole
        self.focusedRoleDescription = focusedRoleDescription
        self.focusedTitle = focusedTitle
        self.focusedDescription = focusedDescription
        self.focusedIdentifier = focusedIdentifier
        self.valuePresent = valuePresent
        self.valueSettable = valueSettable
        self.valueString = valueString
        self.selectionLocation = selectionLocation
        self.selectionLength = selectionLength
    }
}

struct CgPinnedFocusTarget {
    let appPid: pid_t
    let bundleId: String
    let windowElement: AnyObject
    let windowTitle: String
    let focusedElement: AnyObject
    let focusedRole: String
    let valueSettable: Bool
}

protocol CgFocusInspector {
    func wakeBrowserAccessibility(appPid: pid_t)
    func snapshot(expectedPid: pid_t, isBrowser: Bool) -> CgFocusSnapshot
    func pinnedFastSnapshot(
        expectedPid: pid_t,
        isBrowser: Bool,
        pinnedWindow: AnyObject,
        pinnedElement: AnyObject,
        includeSelection: Bool
    ) -> CgFocusSnapshot
    func sameElement(_ a: AnyObject, _ b: AnyObject) -> Bool
}

extension CgFocusInspector {
    func pinnedFastSnapshot(
        expectedPid: pid_t,
        isBrowser: Bool,
        pinnedWindow: AnyObject,
        pinnedElement: AnyObject,
        includeSelection: Bool
    ) -> CgFocusSnapshot {
        snapshot(expectedPid: expectedPid, isBrowser: isBrowser)
    }
}

final class LiveAXCgFocusInspector: CgFocusInspector {
    private func readAttr(_ element: AXUIElement, _ attr: String) -> CFTypeRef? {
        var val: CFTypeRef?
        let err = AXUIElementCopyAttributeValue(element, attr as CFString, &val)
        return err == .success ? val : nil
    }

    private func isSettable(_ element: AXUIElement, _ attr: String) -> Bool {
        var writable = DarwinBoolean(false)
        return AXUIElementIsAttributeSettable(element, attr as CFString, &writable) == .success && writable.boolValue
    }

    private func resolveFocusedBrowserControl(from webArea: AXUIElement, expectedPid: pid_t) -> AXUIElement? {
        if let active = readAttr(webArea, "AXActiveElement"), CFGetTypeID(active) == AXUIElementGetTypeID() {
            let elem = active as! AXUIElement
            var pid: pid_t = 0
            if AXUIElementGetPid(elem, &pid) == .success, pid == expectedPid {
                let role = readAttr(elem, kAXRoleAttribute) as? String
                if (role == kAXTextAreaRole || role == kAXTextFieldRole),
                   (readAttr(elem, kAXFocusedAttribute) as? Bool) != false {
                    return elem
                }
            }
        }
        var visited = 0
        func findFocused(_ node: AXUIElement, depth: Int) -> AXUIElement? {
            if depth >= 16 || visited >= 450 { return nil }
            visited += 1
            let role = readAttr(node, kAXRoleAttribute) as? String
            if (role == kAXTextAreaRole || role == kAXTextFieldRole),
               (readAttr(node, kAXFocusedAttribute) as? Bool) == true {
                var pid: pid_t = 0
                if AXUIElementGetPid(node, &pid) == .success, pid == expectedPid {
                    return node
                }
            }
            if let children = readAttr(node, kAXChildrenAttribute) as? [AXUIElement] {
                for child in children.prefix(80) {
                    if visited >= 450 { break }
                    if let found = findFocused(child, depth: depth + 1) { return found }
                }
            }
            return nil
        }
        return findFocused(webArea, depth: 0)
    }

    func wakeBrowserAccessibility(appPid: pid_t) {
        guard AXIsProcessTrusted() else { return }
        let root = AXUIElementCreateApplication(appPid)
        _ = AXUIElementSetAttributeValue(root, "AXEnhancedUserInterface" as CFString, true as CFBoolean)
        _ = AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, true as CFBoolean)
        Thread.sleep(forTimeInterval: 0.1)
    }

    func snapshot(expectedPid: pid_t, isBrowser: Bool) -> CgFocusSnapshot {
        let axTrusted = AXIsProcessTrusted()
        let postGranted = CGPreflightPostEventAccess()
        let front = NSWorkspace.shared.frontmostApplication
        let frontPid = front?.processIdentifier ?? -1
        let targetApp = NSRunningApplication(processIdentifier: expectedPid)
        let terminated = targetApp?.isTerminated ?? true

        guard axTrusted, !terminated, frontPid == expectedPid else {
            return CgFocusSnapshot(
                frontmostPid: frontPid,
                frontmostBundleId: front?.bundleIdentifier,
                appTerminated: terminated,
                axTrusted: axTrusted,
                postEventAccessGranted: postGranted,
                windowElement: nil,
                windowTitle: "",
                focusedElement: nil,
                focusedRole: nil,
                focusedSubrole: nil,
                focusedRoleDescription: nil,
                focusedTitle: nil,
                focusedDescription: nil,
                focusedIdentifier: nil,
                valuePresent: false,
                valueSettable: false,
                valueString: nil
            )
        }

        let root = AXUIElementCreateApplication(expectedPid)
        AXUIElementSetMessagingTimeout(root, isBrowser ? 0.35 : 0.15)

        var windowElement: AnyObject?
        var windowTitle = ""
        if let winObj = readAttr(root, kAXFocusedWindowAttribute), CFGetTypeID(winObj) == AXUIElementGetTypeID() {
            windowElement = winObj
            let win = winObj as! AXUIElement
            windowTitle = (readAttr(win, kAXTitleAttribute) as? String) ?? ""
        }

        var focusedElement: AnyObject?
        var focusedRole: String?
        var focusedSubrole: String?
        var focusedRoleDescription: String?
        var focusedTitle: String?
        var focusedDescription: String?
        var focusedIdentifier: String?
        var valuePresent = false
        var valueSettable = false
        var valueString: String?
        var selectionLocation: Int?
        var selectionLength: Int?

        if let focusedObj = readAttr(root, kAXFocusedUIElementAttribute), CFGetTypeID(focusedObj) == AXUIElementGetTypeID() {
            var elem = focusedObj as! AXUIElement
            if isBrowser, (readAttr(elem, kAXRoleAttribute) as? String) == "AXWebArea",
               let resolved = resolveFocusedBrowserControl(from: elem, expectedPid: expectedPid) {
                elem = resolved
            }
            focusedElement = elem
            focusedRole = readAttr(elem, kAXRoleAttribute) as? String
            focusedSubrole = readAttr(elem, kAXSubroleAttribute) as? String
            focusedRoleDescription = readAttr(elem, kAXRoleDescriptionAttribute) as? String
            focusedTitle = readAttr(elem, kAXTitleAttribute) as? String
            focusedDescription = readAttr(elem, kAXDescriptionAttribute) as? String
            focusedIdentifier = (readAttr(elem, "AXDOMIdentifier") as? String)
                ?? (readAttr(elem, kAXIdentifierAttribute) as? String)

            var rawVal: CFTypeRef?
            if AXUIElementCopyAttributeValue(elem, kAXValueAttribute as CFString, &rawVal) == .success {
                valuePresent = true
                valueString = rawVal as? String
            }
            valueSettable = isSettable(elem, kAXValueAttribute)

            if let rangeObj = readAttr(elem, kAXSelectedTextRangeAttribute), CFGetTypeID(rangeObj) == AXValueGetTypeID() {
                var cfRange = CFRange()
                if AXValueGetValue(rangeObj as! AXValue, .cfRange, &cfRange) {
                    selectionLocation = cfRange.location
                    selectionLength = cfRange.length
                }
            }
        }

        return CgFocusSnapshot(
            frontmostPid: frontPid,
            frontmostBundleId: front?.bundleIdentifier,
            appTerminated: terminated,
            axTrusted: axTrusted,
            postEventAccessGranted: postGranted,
            windowElement: windowElement,
            windowTitle: windowTitle,
            focusedElement: focusedElement,
            focusedRole: focusedRole,
            focusedSubrole: focusedSubrole,
            focusedRoleDescription: focusedRoleDescription,
            focusedTitle: focusedTitle,
            focusedDescription: focusedDescription,
            focusedIdentifier: focusedIdentifier,
            valuePresent: valuePresent,
            valueSettable: valueSettable,
            valueString: valueString,
            selectionLocation: selectionLocation,
            selectionLength: selectionLength
        )
    }

    func sameElement(_ a: AnyObject, _ b: AnyObject) -> Bool {
        CFEqual(a, b)
    }

    /// Lightweight verification & hold snapshot: avoids reading role/subrole/title/identifier/settable
    /// metadata (saving ~10 cross-process AX IPC round-trips per character poll).
    func pinnedFastSnapshot(
        expectedPid: pid_t,
        isBrowser: Bool,
        pinnedWindow: AnyObject,
        pinnedElement: AnyObject,
        includeSelection: Bool
    ) -> CgFocusSnapshot {
        let axTrusted = AXIsProcessTrusted()
        let postGranted = CGPreflightPostEventAccess()
        let front = NSWorkspace.shared.frontmostApplication
        let frontPid = front?.processIdentifier ?? -1
        let targetApp = NSRunningApplication(processIdentifier: expectedPid)
        let terminated = targetApp?.isTerminated ?? true

        guard axTrusted, !terminated, frontPid == expectedPid else {
            return CgFocusSnapshot(
                frontmostPid: frontPid,
                frontmostBundleId: front?.bundleIdentifier,
                appTerminated: terminated,
                axTrusted: axTrusted,
                postEventAccessGranted: postGranted,
                windowElement: nil,
                windowTitle: "",
                focusedElement: nil,
                focusedRole: nil,
                focusedSubrole: nil,
                focusedRoleDescription: nil,
                focusedTitle: nil,
                focusedDescription: nil,
                focusedIdentifier: nil,
                valuePresent: false,
                valueSettable: false,
                valueString: nil
            )
        }

        let root = AXUIElementCreateApplication(expectedPid)
        AXUIElementSetMessagingTimeout(root, isBrowser ? 0.25 : 0.10)

        let windowElement = readAttr(root, kAXFocusedWindowAttribute)
        guard let windowElement, CFGetTypeID(windowElement) == AXUIElementGetTypeID(), sameElement(pinnedWindow, windowElement) else {
            return CgFocusSnapshot(
                frontmostPid: frontPid,
                frontmostBundleId: front?.bundleIdentifier,
                appTerminated: terminated,
                axTrusted: axTrusted,
                postEventAccessGranted: postGranted,
                windowElement: windowElement,
                windowTitle: "",
                focusedElement: nil,
                focusedRole: nil,
                focusedSubrole: nil,
                focusedRoleDescription: nil,
                focusedTitle: nil,
                focusedDescription: nil,
                focusedIdentifier: nil,
                valuePresent: false,
                valueSettable: false,
                valueString: nil
            )
        }

        var focusedElement: AnyObject?
        if let focusedObj = readAttr(root, kAXFocusedUIElementAttribute), CFGetTypeID(focusedObj) == AXUIElementGetTypeID() {
            var elem = focusedObj as! AXUIElement
            if !sameElement(pinnedElement, elem) && isBrowser,
               (readAttr(elem, kAXRoleAttribute) as? String) == "AXWebArea",
               let resolved = resolveFocusedBrowserControl(from: elem, expectedPid: expectedPid) {
                elem = resolved
            }
            focusedElement = elem
        }

        guard let focusedElement, sameElement(pinnedElement, focusedElement) else {
            return CgFocusSnapshot(
                frontmostPid: frontPid,
                frontmostBundleId: front?.bundleIdentifier,
                appTerminated: terminated,
                axTrusted: axTrusted,
                postEventAccessGranted: postGranted,
                windowElement: windowElement,
                windowTitle: "",
                focusedElement: focusedElement,
                focusedRole: focusedElement.flatMap { readAttr($0 as! AXUIElement, kAXRoleAttribute) as? String },
                focusedSubrole: nil,
                focusedRoleDescription: nil,
                focusedTitle: nil,
                focusedDescription: nil,
                focusedIdentifier: nil,
                valuePresent: false,
                valueSettable: false,
                valueString: nil
            )
        }

        let pinnedAx = pinnedElement as! AXUIElement
        var rawVal: CFTypeRef?
        let valSuccess = AXUIElementCopyAttributeValue(pinnedAx, kAXValueAttribute as CFString, &rawVal) == .success
        let valueString = valSuccess ? (rawVal as? String) : nil

        var selectionLocation: Int?
        var selectionLength: Int?
        if includeSelection,
           let rangeObj = readAttr(pinnedAx, kAXSelectedTextRangeAttribute),
           CFGetTypeID(rangeObj) == AXValueGetTypeID() {
            var cfRange = CFRange()
            if AXValueGetValue(rangeObj as! AXValue, .cfRange, &cfRange) {
                selectionLocation = cfRange.location
                selectionLength = cfRange.length
            }
        }

        return CgFocusSnapshot(
            frontmostPid: frontPid,
            frontmostBundleId: front?.bundleIdentifier,
            appTerminated: terminated,
            axTrusted: axTrusted,
            postEventAccessGranted: postGranted,
            windowElement: windowElement,
            windowTitle: "",
            focusedElement: focusedElement,
            focusedRole: kAXTextAreaRole as String,
            focusedSubrole: nil,
            focusedRoleDescription: nil,
            focusedTitle: nil,
            focusedDescription: nil,
            focusedIdentifier: nil,
            valuePresent: valSuccess,
            valueSettable: true,
            valueString: valueString,
            selectionLocation: selectionLocation,
            selectionLength: selectionLength
        )
    }
}

struct CgPreparedKeyEvent {
    let keyCode: CGKeyCode
    let keyDown: Bool
    let flags: CGEventFlags
    let nativeEvent: CGEvent?
}

protocol CgKeyboardEventSink {
    func buildEvent(keyCode: CGKeyCode, keyDown: Bool, flags: CGEventFlags) -> CgPreparedKeyEvent?
    func postEvent(_ event: CgPreparedKeyEvent)
}

final class LiveCgKeyboardEventSink: CgKeyboardEventSink {
    private let source: CGEventSource

    init() throws {
        guard let src = CGEventSource(stateID: .hidSystemState) else {
            throw Failure.transport
        }
        self.source = src
    }

    func buildEvent(keyCode: CGKeyCode, keyDown: Bool, flags: CGEventFlags) -> CgPreparedKeyEvent? {
        guard let ev = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: keyDown) else {
            return nil
        }
        ev.flags = flags
        return CgPreparedKeyEvent(keyCode: keyCode, keyDown: keyDown, flags: flags, nativeEvent: ev)
    }

    func postEvent(_ event: CgPreparedKeyEvent) {
        event.nativeEvent?.post(tap: .cghidEventTap)
    }
}

enum CgPostedEventKind: String {
    case charDown
    case charUp
    case modifierDown
    case modifierUp
}

struct CgDispatchAccounting {
    var sessionId = ""
    var charEventObjectsCreated = 0
    var charEventConstructionFailures = 0
    var charDownPostInvoked = 0
    var charUpPostInvoked = 0
    var modifierDownObjectsCreated = 0
    var modifierDownPostInvoked = 0
    var modifierUpObjectsCreated = 0
    var modifierUpPostInvoked = 0
    var modifierCleanupAttempted = 0
    var modifierCleanupObjectsCreated = 0
    var modifierCleanupConstructionFailures = 0
    var modifierCleanupPostInvoked = 0
    var modifierPossiblyHeldAfterExit = false
    var postAbortCharKeyDownAttempts = 0
    var postAbortCharUpCleanupAttempts = 0
    var postAbortModifierCleanupAttempts = 0
    var characterDispatchTimestampsMs: [Double] = []
    var modifierDispatchTimestampsMs: [Double] = []
    var abortReason: String?
    var syncState = CgSyncState.synchronized.rawValue
    var verifiedPrefixLen = 0
    var accidentalMismatches = 0
    var staleReadbackDetections = 0
    var readbackTimeouts = 0
    var correctionsAttempted = 0
    var correctionsVerified = 0
    var correctionsFailed = 0
    var recoveryCharsVerified = 0
    var backspacePostInvoked = 0
    var recoveryCharDownPostInvoked = 0
    var recoveryCharUpPostInvoked = 0
    var totalRecoveryDurationMs = 0.0
    var lastMismatchKind = CgMismatchKind.none.rawValue
    var lastMismatchPosition: Int?
    var verificationLatenciesMs: [Double] = []
    var charTraces: [Payload] = []
    var recommendedMaxWpm: Double?
    var saturated = false
    let postAcknowledgedByTarget = false
    let modifierReleaseAcknowledged = false

    private static func quantile(_ sorted: [Double], _ q: Double) -> Double? {
        guard !sorted.isEmpty else { return nil }
        if sorted.count == 1 { return sorted[0] }
        let idx = max(0, min(sorted.count - 1, Int((Double(sorted.count - 1) * q).rounded())))
        return sorted[idx]
    }

    func payload(shiftHeld: Bool) -> Payload {
        let sortedLatencies = verificationLatenciesMs.sorted()
        let meanLatency = sortedLatencies.isEmpty
            ? nil
            : sortedLatencies.reduce(0, +) / Double(sortedLatencies.count)
        let p50 = Self.quantile(sortedLatencies, 0.50)
        let p95 = Self.quantile(sortedLatencies, 0.95)
        let p99 = Self.quantile(sortedLatencies, 0.99)
        var out: Payload = [
            "sessionId": sessionId,
            "charEventObjectsCreated": charEventObjectsCreated,
            "charEventConstructionFailures": charEventConstructionFailures,
            "charDownPostInvoked": charDownPostInvoked,
            "charUpPostInvoked": charUpPostInvoked,
            "modifierDownObjectsCreated": modifierDownObjectsCreated,
            "modifierDownPostInvoked": modifierDownPostInvoked,
            "modifierUpObjectsCreated": modifierUpObjectsCreated,
            "modifierUpPostInvoked": modifierUpPostInvoked,
            "modifierCleanupAttempted": modifierCleanupAttempted,
            "modifierCleanupObjectsCreated": modifierCleanupObjectsCreated,
            "modifierCleanupConstructionFailures": modifierCleanupConstructionFailures,
            "modifierCleanupPostInvoked": modifierCleanupPostInvoked,
            "modifierPossiblyHeldAfterExit": modifierPossiblyHeldAfterExit || shiftHeld,
            "postAbortCharKeyDownAttempts": postAbortCharKeyDownAttempts,
            "postAbortCharUpCleanupAttempts": postAbortCharUpCleanupAttempts,
            "postAbortModifierCleanupAttempts": postAbortModifierCleanupAttempts,
            "postAcknowledgedByTarget": postAcknowledgedByTarget,
            "modifierReleaseAcknowledged": modifierReleaseAcknowledged,
            "syncState": syncState,
            "verifiedPrefixLen": verifiedPrefixLen,
            "accidentalMismatches": accidentalMismatches,
            "staleReadbackDetections": staleReadbackDetections,
            "readbackTimeouts": readbackTimeouts,
            "correctionsAttempted": correctionsAttempted,
            "correctionsVerified": correctionsVerified,
            "correctionsFailed": correctionsFailed,
            "recoveryCharsVerified": recoveryCharsVerified,
            "backspacePostInvoked": backspacePostInvoked,
            "recoveryCharDownPostInvoked": recoveryCharDownPostInvoked,
            "recoveryCharUpPostInvoked": recoveryCharUpPostInvoked,
            "totalRecoveryDurationMs": totalRecoveryDurationMs,
            "saturated": saturated,
            "lastMismatchKind": lastMismatchKind,
            "charTraces": Array(charTraces.suffix(400)),
        ]
        if let meanLatency { out["meanVerifyLatencyMs"] = meanLatency }
        if let p50 { out["verifyLatencyP50Ms"] = p50 }
        if let p95 { out["verifyLatencyP95Ms"] = p95 }
        if let p99 { out["verifyLatencyP99Ms"] = p99 }
        if let recommendedMaxWpm { out["recommendedMaxWpm"] = recommendedMaxWpm }
        if let lastMismatchPosition {
            out["lastMismatchPosition"] = lastMismatchPosition
        }
        if let abortReason {
            out["abortReason"] = abortReason
        }
        return out
    }
}

/// Hardened CGEvent hardware-keycode driver.
/// Never injects text via Accessibility or clipboard; uses Accessibility strictly read-only for
/// editable control verification, focus identity pinning, and optional document readback.
final class CGEventKeyboardDriver {
    private static let forbiddenControlHints = ["address", "location", "omnibox", "search", "find", "url"]
    private static let approvedTextRoles: Set<String> = [kAXTextAreaRole as String, kAXTextFieldRole as String]

    static let maxRecoveryAttemptsTotal = 12
    static let maxRecoveryAttemptsPerPosition = 2
    static let maxDivergentTailToErase = 4

    let appPid: pid_t
    let bundleId: String
    private let isBrowser: Bool
    private let minIntervalMs: Double
    private let keymap: CgKeymapProvider
    private let clock: CgClockSource
    private let focusInspector: CgFocusInspector
    private let eventSink: CgKeyboardEventSink

    private var pinnedTarget: CgPinnedFocusTarget?
    private var lastKeyDownNs: UInt64 = 0
    private var sessionId = UUID().uuidString
    private var sessionOriginNs: UInt64 = 0
    private var nextSeq = 0
    private var previousDispatchStartNs: UInt64 = 0
    private var inOperation = false
    private var shiftHeld = false
    private var aborted = false
    private var axReadbackSupported = false
    private var axInitialPrefix = ""
    private var axExpectedValue = ""
    private var managedExpectedPrefix = ""
    private(set) var syncState: CgSyncState = .synchronized
    private var lastMismatchKind: CgMismatchKind = .none
    private var lastMismatchPosition: Int?
    private var recoveryAttemptsTotal = 0
    private var recoveryAttemptsByPosition: [Int: Int] = [:]
    private var accounting = CgDispatchAccounting()

    var telemetry: CgDispatchAccounting { accounting }
    var isAborted: Bool { aborted }
    var isShiftHeld: Bool { shiftHeld }

    convenience init(target: Target, minIntervalMs: Double) throws {
        guard CGPreflightPostEventAccess() else { throw Failure.permission }
        guard AXIsProcessTrusted() else { throw Failure.permission }
        guard let process = target.application else { throw Failure.unavailable }
        let layout = CgEventLayout.currentInputSource()
        guard layout.supported else { throw Failure.unsupported }
        let keymap = UsAnsiKeymap(layoutId: layout.id, layoutName: layout.name)
        let sink = try LiveCgKeyboardEventSink()
        try self.init(
            appPid: process.processIdentifier,
            bundleId: target.id,
            isBrowser: target.isBrowser,
            minIntervalMs: minIntervalMs,
            keymap: keymap,
            clock: MonotonicCgClock(),
            focusInspector: LiveAXCgFocusInspector(),
            eventSink: sink
        )
    }

    init(
        appPid: pid_t,
        bundleId: String,
        isBrowser: Bool,
        minIntervalMs: Double,
        keymap: CgKeymapProvider,
        clock: CgClockSource,
        focusInspector: CgFocusInspector,
        eventSink: CgKeyboardEventSink
    ) throws {
        guard minIntervalMs > 0 else { throw Failure.unauthorized }
        self.appPid = appPid
        self.bundleId = bundleId
        self.isBrowser = isBrowser
        self.minIntervalMs = minIntervalMs
        self.keymap = keymap
        self.clock = clock
        self.focusInspector = focusInspector
        self.eventSink = eventSink
    }

    static func validateEditableControl(_ snap: CgFocusSnapshot, expectedPid: pid_t) -> (ok: Bool, failure: Failure, reason: String) {
        guard snap.postEventAccessGranted else {
            return (false, .permission, "post_event_permission_denied")
        }
        guard snap.axTrusted else {
            return (false, .permission, "accessibility_permission_denied")
        }
        guard !snap.appTerminated else {
            return (false, .unavailable, "target_process_terminated")
        }
        guard snap.frontmostPid == expectedPid else {
            return (false, .focus, "frontmost_application_mismatch")
        }
        guard snap.windowElement != nil else {
            return (false, .focus, "focused_window_unavailable")
        }
        guard snap.focusedElement != nil else {
            return (false, .unsupported, "focused_element_unavailable")
        }
        guard let role = snap.focusedRole, approvedTextRoles.contains(role) else {
            return (false, .unsupported, "unapproved_control_role:\(snap.focusedRole ?? "unknown")")
        }
        if snap.focusedSubrole == "AXSearchField" {
            return (false, .unsupported, "rejected_search_field_subrole")
        }
        let metadataFields = [
            snap.focusedSubrole,
            snap.focusedRoleDescription,
            snap.focusedTitle,
            snap.focusedDescription,
            snap.focusedIdentifier,
        ].compactMap { $0?.lowercased() }
        for text in metadataFields {
            if let hint = forbiddenControlHints.first(where: { text.contains($0) }) {
                return (false, .unsupported, "rejected_forbidden_control:\(hint)")
            }
        }
        guard snap.valuePresent, snap.valueSettable else {
            return (false, .unsupported, "ax_value_not_present_or_not_settable")
        }
        return (true, .focus, "ok")
    }

    private func recordAbort(_ reason: String) {
        if !aborted {
            aborted = true
            syncState = .aborted
            accounting.syncState = CgSyncState.aborted.rawValue
            accounting.abortReason = reason
        }
    }

    private func invokePost(_ event: CgPreparedKeyEvent, kind: CgPostedEventKind, asAbortCleanup: Bool) {
        if kind == .charDown && aborted {
            accounting.postAbortCharKeyDownAttempts += 1
            return
        }
        if asAbortCleanup || aborted {
            switch kind {
            case .charUp:
                accounting.postAbortCharUpCleanupAttempts += 1
            case .modifierUp:
                accounting.postAbortModifierCleanupAttempts += 1
            case .charDown, .modifierDown:
                return
            }
        }

        let tsMs = Double(clock.nowNs()) / 1_000_000.0
        eventSink.postEvent(event)

        switch kind {
        case .charDown:
            accounting.charDownPostInvoked += 1
            accounting.characterDispatchTimestampsMs.append(tsMs)
        case .charUp:
            accounting.charUpPostInvoked += 1
        case .modifierDown:
            accounting.modifierDownPostInvoked += 1
            accounting.modifierDispatchTimestampsMs.append(tsMs)
        case .modifierUp:
            accounting.modifierUpPostInvoked += 1
            accounting.modifierDispatchTimestampsMs.append(tsMs)
        }
    }

    @discardableResult
    private func cleanupShiftIfHeld(asAbortCleanup: Bool) -> Bool {
        guard shiftHeld else { return true }
        accounting.modifierCleanupAttempted += 1
        guard let shiftUp = eventSink.buildEvent(keyCode: CGKeyCode(kVK_Shift), keyDown: false, flags: []) else {
            accounting.modifierCleanupConstructionFailures += 1
            accounting.modifierPossiblyHeldAfterExit = true
            return false
        }
        accounting.modifierCleanupObjectsCreated += 1
        invokePost(shiftUp, kind: .modifierUp, asAbortCleanup: asAbortCleanup)
        accounting.modifierCleanupPostInvoked += 1
        shiftHeld = false
        accounting.modifierPossiblyHeldAfterExit = false
        return true
    }

    func pinTarget() throws {
        if isBrowser {
            focusInspector.wakeBrowserAccessibility(appPid: appPid)
        }
        let snap = focusInspector.snapshot(expectedPid: appPid, isBrowser: isBrowser)
        let validation = Self.validateEditableControl(snap, expectedPid: appPid)
        guard validation.ok, let win = snap.windowElement, let elem = snap.focusedElement, let role = snap.focusedRole else {
            recordAbort(validation.reason)
            throw validation.failure
        }
        aborted = false
        accounting = CgDispatchAccounting()
        sessionId = UUID().uuidString
        sessionOriginNs = clock.nowNs()
        nextSeq = 0
        previousDispatchStartNs = 0
        inOperation = false
        accounting.sessionId = sessionId
        syncState = .synchronized
        lastMismatchKind = .none
        lastMismatchPosition = nil
        recoveryAttemptsTotal = 0
        recoveryAttemptsByPosition = [:]
        managedExpectedPrefix = ""
        pinnedTarget = CgPinnedFocusTarget(
            appPid: appPid,
            bundleId: bundleId,
            windowElement: win,
            windowTitle: snap.windowTitle,
            focusedElement: elem,
            focusedRole: role,
            valueSettable: snap.valueSettable
        )
        if let val = snap.valueString {
            axReadbackSupported = true
            axInitialPrefix = val
            axExpectedValue = val
        } else {
            axReadbackSupported = false
            axInitialPrefix = ""
            axExpectedValue = ""
        }
        lastKeyDownNs = 0
    }

    @discardableResult
    private func inspectPinnedAndCheckFocus(includeSelection: Bool = false) throws -> CgFocusSnapshot {
        guard let pinned = pinnedTarget else {
            recordAbort("target_not_pinned")
            throw Failure.focus
        }
        let snap = focusInspector.pinnedFastSnapshot(
            expectedPid: appPid,
            isBrowser: isBrowser,
            pinnedWindow: pinned.windowElement,
            pinnedElement: pinned.focusedElement,
            includeSelection: includeSelection
        )
        guard snap.postEventAccessGranted, snap.axTrusted else {
            recordAbort("permission_revoked")
            throw Failure.permission
        }
        guard !snap.appTerminated else {
            recordAbort("target_process_terminated")
            throw Failure.unavailable
        }
        guard snap.frontmostPid == appPid else {
            recordAbort("frontmost_application_changed")
            throw Failure.focus
        }
        guard let curWin = snap.windowElement, focusInspector.sameElement(pinned.windowElement, curWin) else {
            recordAbort("window_identity_changed")
            throw Failure.focus
        }
        guard let curElem = snap.focusedElement, focusInspector.sameElement(pinned.focusedElement, curElem) else {
            recordAbort("focused_control_changed")
            throw Failure.focus
        }
        let validation = Self.validateEditableControl(snap, expectedPid: appPid)
        guard validation.ok else {
            recordAbort("pinned_control_invalid:\(validation.reason)")
            throw Failure.focus
        }
        return snap
    }

    func checkFocus() throws {
        _ = try inspectPinnedAndCheckFocus(includeSelection: false)
    }

    @discardableResult
    func releaseModifiers(asAbortCleanup: Bool = true) -> Payload {
        _ = cleanupShiftIfHeld(asAbortCleanup: asAbortCleanup)
        return telemetryPayload()
    }

    func markAborted(_ reason: String) {
        recordAbort(reason)
        _ = cleanupShiftIfHeld(asAbortCleanup: true)
    }

    func telemetryPayload() -> Payload {
        accounting.payload(shiftHeld: shiftHeld)
    }

    func releaseSession() {
        _ = cleanupShiftIfHeld(asAbortCleanup: true)
        pinnedTarget = nil
        lastKeyDownNs = 0
        axReadbackSupported = false
        axInitialPrefix = ""
        axExpectedValue = ""
        managedExpectedPrefix = ""
    }

    private func setSyncState(_ next: CgSyncState) {
        syncState = next
        accounting.syncState = next.rawValue
    }

    private func readCurrentPinnedSnapshot(includeSelection: Bool = false) -> CgFocusSnapshot? {
        guard let pinned = pinnedTarget else { return nil }
        let snap = focusInspector.pinnedFastSnapshot(
            expectedPid: appPid,
            isBrowser: isBrowser,
            pinnedWindow: pinned.windowElement,
            pinnedElement: pinned.focusedElement,
            includeSelection: includeSelection
        )
        guard snap.frontmostPid == appPid,
              let elem = snap.focusedElement,
              focusInspector.sameElement(pinned.focusedElement, elem)
        else { return nil }
        return snap
    }

    private func monotonicRelMs(_ nowNs: UInt64? = nil) -> Double {
        let t = nowNs ?? clock.nowNs()
        guard t >= sessionOriginNs else { return 0 }
        return Double(t - sessionOriginNs) / 1_000_000.0
    }

    private func recordVerifyLatency(_ ms: Double) {
        accounting.verificationLatenciesMs.append(ms)
        if accounting.verificationLatenciesMs.count > 2000 {
            accounting.verificationLatenciesMs.removeFirst(accounting.verificationLatenciesMs.count - 2000)
        }
        let sorted = accounting.verificationLatenciesMs.sorted()
        let p95Idx = max(0, min(sorted.count - 1, Int((Double(sorted.count - 1) * 0.95).rounded())))
        let p95 = sorted[p95Idx]
        let safeInterval = max(minIntervalMs, p95 * 1.15)
        accounting.recommendedMaxWpm = safeInterval > 0 ? min(150.0, 12_000.0 / safeInterval) : nil
        accounting.saturated = p95 > minIntervalMs * 1.05
    }

    func recommendedCooldownMs() -> Double {
        guard !accounting.verificationLatenciesMs.isEmpty else { return minIntervalMs }
        let tail = Array(accounting.verificationLatenciesMs.suffix(20)).sorted()
        let p95 = tail[max(0, min(tail.count - 1, Int((Double(tail.count - 1) * 0.95).rounded())))]
        return max(minIntervalMs, p95 > minIntervalMs ? p95 * 0.35 : minIntervalMs)
    }

    private func appendCharTrace(
        seq: Int,
        intendedChar: String,
        dispatchStartMs: Double,
        dispatchEndMs: Double,
        dispatchResult: String,
        axReadbackTimestampMs: Double?,
        axValueObserved: String?,
        managedPrefixAfter: String,
        verificationLatencyMs: Double,
        verificationResult: String,
        governorIntervalMs: Double,
        mismatchKind: CgMismatchKind
    ) {
        var entry: Payload = [
            "sessionId": sessionId,
            "seq": seq,
            "intendedChar": intendedChar,
            "dispatchStartMs": dispatchStartMs,
            "dispatchEndMs": dispatchEndMs,
            "dispatchResult": dispatchResult,
            "managedPrefixAfter": managedPrefixAfter,
            "verificationLatencyMs": verificationLatencyMs,
            "verificationResult": verificationResult,
            "syncState": syncState.rawValue,
            "queueDepth": 1,
            "governorIntervalMs": governorIntervalMs,
            "mismatchKind": mismatchKind.rawValue,
        ]
        if let axReadbackTimestampMs { entry["axReadbackTimestampMs"] = axReadbackTimestampMs }
        if let axValueObserved { entry["axValueObserved"] = axValueObserved }
        accounting.charTraces.append(entry)
        if accounting.charTraces.count > 1000 {
            accounting.charTraces.removeFirst(accounting.charTraces.count - 1000)
        }
    }

    private func readCurrentAxValue() -> String? {
        readCurrentPinnedSnapshot()?.valueString
    }

    private func commonScalarPrefixLength(_ a: String, _ b: String) -> Int {
        let s1 = Array(a.unicodeScalars)
        let s2 = Array(b.unicodeScalars)
        let n = min(s1.count, s2.count)
        var i = 0
        while i < n && s1[i] == s2[i] { i += 1 }
        return i
    }

    private func waitRemainingIntervalIfNeeded() {
        guard lastKeyDownNs != 0 else { return }
        let nowNs = clock.nowNs()
        let elapsedMs = Double(nowNs - lastKeyDownNs) / 1_000_000.0
        if elapsedMs < minIntervalMs {
            clock.sleepMs((minIntervalMs - elapsedMs) + 1.0)
        }
    }

    private func postSingleKey(
        keyCode: CGKeyCode,
        shift: Bool,
        holdMs: Double,
        isRecoveryChar: Bool,
        isBackspace: Bool
    ) throws -> Double {
        let t0Ns = clock.nowNs()
        var charKeyHeld = false
        var keyUpPrepared: CgPreparedKeyEvent?

        defer {
            if charKeyHeld {
                if let up = keyUpPrepared ?? eventSink.buildEvent(keyCode: keyCode, keyDown: false, flags: shift ? .maskShift : []) {
                    invokePost(up, kind: .charUp, asAbortCleanup: true)
                }
                charKeyHeld = false
            }
            if shiftHeld {
                _ = cleanupShiftIfHeld(asAbortCleanup: true)
            }
        }

        if shift {
            guard let shiftDown = eventSink.buildEvent(keyCode: CGKeyCode(kVK_Shift), keyDown: true, flags: .maskShift) else {
                recordAbort("shift_down_construction_failed")
                throw Failure.transport
            }
            accounting.modifierDownObjectsCreated += 1
            invokePost(shiftDown, kind: .modifierDown, asAbortCleanup: false)
            shiftHeld = true
            clock.sleepMs(2.0)
            try checkFocus()
        }

        guard let down = eventSink.buildEvent(keyCode: keyCode, keyDown: true, flags: shift ? .maskShift : []),
              let up = eventSink.buildEvent(keyCode: keyCode, keyDown: false, flags: shift ? .maskShift : [])
        else {
            accounting.charEventConstructionFailures += 1
            recordAbort("char_event_construction_failed")
            throw Failure.transport
        }
        accounting.charEventObjectsCreated += 2
        keyUpPrepared = up

        let dispatchBoundaryNs = clock.nowNs()
        if lastKeyDownNs != 0 {
            let elapsedMs = Double(dispatchBoundaryNs - lastKeyDownNs) / 1_000_000.0
            if elapsedMs + 0.5 < minIntervalMs {
                recordAbort("overspeed_interval_violation")
                throw Failure.unauthorized
            }
        }
        guard !aborted else {
            throw Failure.cancelled
        }

        lastKeyDownNs = dispatchBoundaryNs
        invokePost(down, kind: .charDown, asAbortCleanup: false)
        charKeyHeld = true
        if isBackspace {
            accounting.backspacePostInvoked += 1
        } else if isRecoveryChar {
            accounting.recoveryCharDownPostInvoked += 1
        }

        let clampedHoldMs = max(5.0, min(60.0, holdMs))
        let holdDeadlineNs = dispatchBoundaryNs + UInt64(clampedHoldMs * 1_000_000.0)
        while clock.nowNs() < holdDeadlineNs {
            let remainingMs = Double(holdDeadlineNs - clock.nowNs()) / 1_000_000.0
            clock.sleepMs(min(4.0, max(0.5, remainingMs)))
            try checkFocus()
        }

        invokePost(up, kind: .charUp, asAbortCleanup: false)
        charKeyHeld = false
        if isRecoveryChar && !isBackspace {
            accounting.recoveryCharUpPostInvoked += 1
        }

        if shift {
            clock.sleepMs(2.0)
            guard let shiftUp = eventSink.buildEvent(keyCode: CGKeyCode(kVK_Shift), keyDown: false, flags: []) else {
                recordAbort("normal_shift_up_construction_failed")
                throw Failure.transport
            }
            accounting.modifierUpObjectsCreated += 1
            invokePost(shiftUp, kind: .modifierUp, asAbortCleanup: false)
            shiftHeld = false
        }

        try checkFocus()
        return Double(clock.nowNs() - t0Ns) / 1_000_000.0
    }

    private func classifyMismatch(expectedManaged: String, observedManaged: String) -> (kind: CgMismatchKind, position: Int) {
        let lcp = commonScalarPrefixLength(expectedManaged, observedManaged)
        let expCount = expectedManaged.unicodeScalars.count
        let obsCount = observedManaged.unicodeScalars.count
        if lcp == expCount && obsCount > expCount {
            return (.extraCharacter, lcp)
        }
        if lcp == obsCount && obsCount < expCount {
            return (.missingCharacter, lcp)
        }
        if obsCount == expCount && lcp == expCount - 1 {
            return (.substitution, lcp)
        }
        return (.prefixDivergence, lcp)
    }

    private func recordMismatch(kind: CgMismatchKind, position: Int) {
        setSyncState(.mismatchDetected)
        lastMismatchKind = kind
        lastMismatchPosition = position
        accounting.accidentalMismatches += 1
        accounting.lastMismatchKind = kind.rawValue
        accounting.lastMismatchPosition = position
    }

    func dispatchChar(_ charString: String, holdMs: Double = 14.0) throws -> (
        dispatched: Bool,
        verification: String,
        confirmedText: String?,
        latencyMs: Double,
        syncState: String,
        expectedPrefix: String,
        observedText: String?,
        mismatchKind: String?,
        mismatchPosition: Int?
    ) {
        guard !aborted, syncState != .aborted else {
            throw Failure.cancelled
        }
        // Strict sequential invariant: never allow concurrent dispatch or forward dispatch while unsynced.
        guard syncState == .synchronized, !inOperation else {
            throw Failure.unauthorized
        }
        inOperation = true
        defer { inOperation = false }

        let chars = Array(charString)
        guard chars.count == 1, let ch = chars.first, let stroke = keymap.stroke(for: ch) else {
            recordAbort("unsupported_character")
            throw Failure.unsupported
        }

        let preSnap = try inspectPinnedAndCheckFocus(includeSelection: false)
        let beforeFull = axReadbackSupported ? preSnap.valueString : nil
        if axReadbackSupported {
            guard let before = beforeFull else {
                lastMismatchKind = .readbackUnavailable
                accounting.lastMismatchKind = CgMismatchKind.readbackUnavailable.rawValue
                accounting.readbackTimeouts += 1
                recordAbort("readback_unavailable_before_dispatch")
                throw Failure.unconfirmed
            }
            guard before.hasPrefix(axInitialPrefix) else {
                lastMismatchKind = .outsidePrefixMutated
                accounting.lastMismatchKind = CgMismatchKind.outsidePrefixMutated.rawValue
                recordAbort("outside_managed_prefix_mutated")
                throw Failure.unconfirmed
            }
            let obsManagedBefore = String(before.dropFirst(axInitialPrefix.count))
            if obsManagedBefore != managedExpectedPrefix {
                let info = classifyMismatch(expectedManaged: managedExpectedPrefix, observedManaged: obsManagedBefore)
                recordMismatch(kind: info.kind, position: info.position)
                nextSeq += 1
                let nowRel = monotonicRelMs()
                appendCharTrace(
                    seq: nextSeq,
                    intendedChar: charString,
                    dispatchStartMs: nowRel,
                    dispatchEndMs: nowRel,
                    dispatchResult: "rejected",
                    axReadbackTimestampMs: nowRel,
                    axValueObserved: obsManagedBefore,
                    managedPrefixAfter: managedExpectedPrefix,
                    verificationLatencyMs: 0,
                    verificationResult: "mismatch",
                    governorIntervalMs: 0,
                    mismatchKind: info.kind
                )
                return (
                    false,
                    "ax-readback",
                    nil,
                    0,
                    syncState.rawValue,
                    managedExpectedPrefix,
                    obsManagedBefore,
                    info.kind.rawValue,
                    info.position
                )
            }
        }

        nextSeq += 1
        let seq = nextSeq
        let startNs = clock.nowNs()
        let dispatchStartMs = monotonicRelMs(startNs)
        let governorIntervalMs = previousDispatchStartNs == 0
            ? 0
            : Double(startNs - previousDispatchStartNs) / 1_000_000.0
        previousDispatchStartNs = startNs

        let latencyMs = try postSingleKey(
            keyCode: stroke.keyCode,
            shift: stroke.shift,
            holdMs: holdMs,
            isRecoveryChar: false,
            isBackspace: false
        )
        let dispatchEndNs = clock.nowNs()
        let dispatchEndMs = monotonicRelMs(dispatchEndNs)

        guard axReadbackSupported else {
            appendCharTrace(
                seq: seq,
                intendedChar: charString,
                dispatchStartMs: dispatchStartMs,
                dispatchEndMs: dispatchEndMs,
                dispatchResult: "posted",
                axReadbackTimestampMs: nil,
                axValueObserved: nil,
                managedPrefixAfter: managedExpectedPrefix,
                verificationLatencyMs: 0,
                verificationResult: "dispatch_only",
                governorIntervalMs: governorIntervalMs,
                mismatchKind: .none
            )
            return (true, "dispatch-only", nil, latencyMs, syncState.rawValue, managedExpectedPrefix, nil, nil, nil)
        }

        setSyncState(.verifying)
        let targetManaged = managedExpectedPrefix + charString
        let targetFull = axInitialPrefix + targetManaged
        let initialPollMs = isBrowser ? 110.0 : 35.0
        let staleGraceMs = isBrowser ? 140.0 : 45.0
        let pollStartNs = clock.nowNs()
        let initialDeadlineNs = pollStartNs + UInt64(initialPollMs * 1_000_000.0)
        var latestFull: String? = beforeFull
        var sawNilAfterPost = false
        var pollStep = 0

        func confirmMatch(_ matchedFull: String, wasDelayed: Bool) -> (
            dispatched: Bool, verification: String, confirmedText: String?, latencyMs: Double,
            syncState: String, expectedPrefix: String, observedText: String?, mismatchKind: String?, mismatchPosition: Int?
        ) {
            let readbackNs = clock.nowNs()
            let verifyMs = Double(readbackNs - pollStartNs) / 1_000_000.0
            let totalLatencyMs = Double(readbackNs - startNs) / 1_000_000.0
            if wasDelayed {
                accounting.staleReadbackDetections += 1
            }
            recordVerifyLatency(totalLatencyMs)
            axExpectedValue = matchedFull
            managedExpectedPrefix = targetManaged
            accounting.verifiedPrefixLen = targetManaged.unicodeScalars.count
            setSyncState(.synchronized)
            appendCharTrace(
                seq: seq,
                intendedChar: charString,
                dispatchStartMs: dispatchStartMs,
                dispatchEndMs: dispatchEndMs,
                dispatchResult: "posted",
                axReadbackTimestampMs: monotonicRelMs(readbackNs),
                axValueObserved: targetManaged,
                managedPrefixAfter: managedExpectedPrefix,
                verificationLatencyMs: verifyMs,
                verificationResult: "confirmed",
                governorIntervalMs: governorIntervalMs,
                mismatchKind: .none
            )
            return (
                true,
                "ax-readback",
                charString,
                latencyMs,
                syncState.rawValue,
                managedExpectedPrefix,
                targetManaged,
                nil,
                nil
            )
        }

        while clock.nowNs() < initialDeadlineNs {
            if let current = readCurrentAxValue() {
                latestFull = current
                guard current.hasPrefix(axInitialPrefix) else {
                    lastMismatchKind = .outsidePrefixMutated
                    accounting.lastMismatchKind = CgMismatchKind.outsidePrefixMutated.rawValue
                    recordAbort("outside_managed_prefix_mutated")
                    throw Failure.unconfirmed
                }
                if current == targetFull {
                    return confirmMatch(current, wasDelayed: false)
                }
                let obsManaged = String(current.dropFirst(axInitialPrefix.count))
                if obsManaged != managedExpectedPrefix && !targetManaged.hasPrefix(obsManaged) {
                    // Wait one short settle slice for multi-scalar DOM/input commits before classifying.
                    clock.sleepMs(isBrowser ? 14.0 : 6.0)
                    if let settled = readCurrentAxValue() {
                        latestFull = settled
                        if settled == targetFull {
                            return confirmMatch(settled, wasDelayed: false)
                        }
                    }
                    break
                }
            } else {
                sawNilAfterPost = true
            }
            pollStep += 1
            clock.sleepMs(pollStep < 8 ? 1.5 : (pollStep < 18 ? 3.0 : 5.0))
        }

        // If AX readback simply still reflects the untouched pre-keystroke prefix (stale/delayed commit)
        // with ZERO wrong characters detected, extend a quiet readback grace window without firing
        // another keystroke so late browser commits never trigger duplicate characters!
        if let currentBeforeGrace = latestFull,
           currentBeforeGrace.hasPrefix(axInitialPrefix),
           String(currentBeforeGrace.dropFirst(axInitialPrefix.count)) == managedExpectedPrefix {
            let graceDeadlineNs = clock.nowNs() + UInt64(staleGraceMs * 1_000_000.0)
            while clock.nowNs() < graceDeadlineNs {
                clock.sleepMs(5.0)
                if let current = readCurrentAxValue() {
                    latestFull = current
                    guard current.hasPrefix(axInitialPrefix) else {
                        lastMismatchKind = .outsidePrefixMutated
                        accounting.lastMismatchKind = CgMismatchKind.outsidePrefixMutated.rawValue
                        recordAbort("outside_managed_prefix_mutated")
                        throw Failure.unconfirmed
                    }
                    if current == targetFull {
                        return confirmMatch(current, wasDelayed: true)
                    }
                    let obsManaged = String(current.dropFirst(axInitialPrefix.count))
                    if obsManaged != managedExpectedPrefix {
                        break
                    }
                }
            }
        }

        let endNs = clock.nowNs()
        let verifyMs = Double(endNs - pollStartNs) / 1_000_000.0
        recordVerifyLatency(Double(endNs - startNs) / 1_000_000.0)

        guard let finalCurrent = latestFull else {
            accounting.readbackTimeouts += 1
            recordMismatch(kind: .timeout, position: managedExpectedPrefix.unicodeScalars.count)
            appendCharTrace(
                seq: seq,
                intendedChar: charString,
                dispatchStartMs: dispatchStartMs,
                dispatchEndMs: dispatchEndMs,
                dispatchResult: "posted",
                axReadbackTimestampMs: monotonicRelMs(endNs),
                axValueObserved: nil,
                managedPrefixAfter: managedExpectedPrefix,
                verificationLatencyMs: verifyMs,
                verificationResult: "timeout",
                governorIntervalMs: governorIntervalMs,
                mismatchKind: .timeout
            )
            return (
                true,
                "ax-readback",
                nil,
                latencyMs,
                syncState.rawValue,
                targetManaged,
                nil,
                CgMismatchKind.timeout.rawValue,
                managedExpectedPrefix.unicodeScalars.count
            )
        }

        guard finalCurrent.hasPrefix(axInitialPrefix) else {
            lastMismatchKind = .outsidePrefixMutated
            accounting.lastMismatchKind = CgMismatchKind.outsidePrefixMutated.rawValue
            recordAbort("outside_managed_prefix_mutated")
            throw Failure.unconfirmed
        }
        let obsManaged = String(finalCurrent.dropFirst(axInitialPrefix.count))
        if finalCurrent == targetFull {
            return confirmMatch(finalCurrent, wasDelayed: true)
        }

        if sawNilAfterPost && obsManaged == managedExpectedPrefix {
            accounting.readbackTimeouts += 1
        }
        let info = classifyMismatch(expectedManaged: targetManaged, observedManaged: obsManaged)
        recordMismatch(kind: info.kind, position: info.position)
        appendCharTrace(
            seq: seq,
            intendedChar: charString,
            dispatchStartMs: dispatchStartMs,
            dispatchEndMs: dispatchEndMs,
            dispatchResult: "posted",
            axReadbackTimestampMs: monotonicRelMs(endNs),
            axValueObserved: obsManaged,
            managedPrefixAfter: managedExpectedPrefix,
            verificationLatencyMs: verifyMs,
            verificationResult: "mismatch",
            governorIntervalMs: governorIntervalMs,
            mismatchKind: info.kind
        )
        let observedSlice = obsManaged.hasPrefix(managedExpectedPrefix)
            ? String(obsManaged.dropFirst(managedExpectedPrefix.count))
            : obsManaged
        return (
            true,
            "ax-readback",
            observedSlice.isEmpty ? nil : observedSlice,
            latencyMs,
            syncState.rawValue,
            targetManaged,
            obsManaged,
            info.kind.rawValue,
            info.position
        )
    }

    func recoverToExpected(_ targetManaged: String, holdMs: Double = 14.0) throws -> (
        recovered: Bool,
        syncState: String,
        correctionsAttempted: Int,
        correctionsVerified: Int,
        observedText: String?,
        recoveryDurationMs: Double,
        abortReason: String?
    ) {
        guard !aborted, syncState != .aborted else {
            throw Failure.cancelled
        }
        guard !inOperation else {
            throw Failure.unauthorized
        }
        guard axReadbackSupported else {
            recordAbort("recovery_requires_ax_readback")
            return (false, syncState.rawValue, accounting.correctionsAttempted, accounting.correctionsVerified, nil, 0, accounting.abortReason)
        }

        inOperation = true
        defer { inOperation = false }

        let recoveryStartNs = clock.nowNs()
        let recoveryStartMs = monotonicRelMs(recoveryStartNs)
        defer {
            let recoveryEndNs = clock.nowNs()
            let recoveryEndMs = monotonicRelMs(recoveryEndNs)
            accounting.totalRecoveryDurationMs += Double(recoveryEndNs - recoveryStartNs) / 1_000_000.0
            if !accounting.charTraces.isEmpty {
                let lastIdx = accounting.charTraces.count - 1
                accounting.charTraces[lastIdx]["recoveryStartMs"] = recoveryStartMs
                accounting.charTraces[lastIdx]["recoveryEndMs"] = recoveryEndMs
                accounting.charTraces[lastIdx]["syncState"] = syncState.rawValue
                accounting.charTraces[lastIdx]["managedPrefixAfter"] = managedExpectedPrefix
                if syncState == .synchronized {
                    accounting.charTraces[lastIdx]["verificationResult"] = "recovered"
                }
            }
        }

        setSyncState(.recovering)
        let targetFull = axInitialPrefix + targetManaged

        while true {
            try checkFocus()
            guard let snap = readCurrentPinnedSnapshot(includeSelection: true), snap.valuePresent, let currentFull = snap.valueString else {
                accounting.readbackTimeouts += 1
                accounting.correctionsFailed += 1
                lastMismatchKind = .readbackUnavailable
                accounting.lastMismatchKind = CgMismatchKind.readbackUnavailable.rawValue
                recordAbort("recovery_readback_unavailable")
                return (
                    false,
                    syncState.rawValue,
                    accounting.correctionsAttempted,
                    accounting.correctionsVerified,
                    nil,
                    Double(clock.nowNs() - recoveryStartNs) / 1_000_000.0,
                    accounting.abortReason
                )
            }

            guard currentFull.hasPrefix(axInitialPrefix) else {
                accounting.correctionsFailed += 1
                lastMismatchKind = .outsidePrefixMutated
                accounting.lastMismatchKind = CgMismatchKind.outsidePrefixMutated.rawValue
                recordAbort("outside_managed_prefix_mutated")
                return (
                    false,
                    syncState.rawValue,
                    accounting.correctionsAttempted,
                    accounting.correctionsVerified,
                    nil,
                    Double(clock.nowNs() - recoveryStartNs) / 1_000_000.0,
                    accounting.abortReason
                )
            }

            let obsManaged = String(currentFull.dropFirst(axInitialPrefix.count))
            if currentFull == targetFull {
                axExpectedValue = currentFull
                managedExpectedPrefix = targetManaged
                accounting.verifiedPrefixLen = targetManaged.unicodeScalars.count
                if lastMismatchKind != .none {
                    accounting.correctionsVerified += 1
                }
                setSyncState(.synchronized)
                return (
                    true,
                    syncState.rawValue,
                    accounting.correctionsAttempted,
                    accounting.correctionsVerified,
                    obsManaged,
                    Double(clock.nowNs() - recoveryStartNs) / 1_000_000.0,
                    nil
                )
            }

            let lcpLen = commonScalarPrefixLength(obsManaged, targetManaged)
            let wrongTailLen = obsManaged.unicodeScalars.count - lcpLen
            guard wrongTailLen <= Self.maxDivergentTailToErase else {
                accounting.correctionsFailed += 1
                recordAbort("divergence_exceeds_safe_recovery_limit")
                return (
                    false,
                    syncState.rawValue,
                    accounting.correctionsAttempted,
                    accounting.correctionsVerified,
                    obsManaged,
                    Double(clock.nowNs() - recoveryStartNs) / 1_000_000.0,
                    accounting.abortReason
                )
            }
            guard recoveryAttemptsTotal < Self.maxRecoveryAttemptsTotal else {
                accounting.correctionsFailed += 1
                recordAbort("max_recovery_attempts_exceeded")
                return (
                    false,
                    syncState.rawValue,
                    accounting.correctionsAttempted,
                    accounting.correctionsVerified,
                    obsManaged,
                    Double(clock.nowNs() - recoveryStartNs) / 1_000_000.0,
                    accounting.abortReason
                )
            }

            let attemptsHere = (recoveryAttemptsByPosition[lcpLen] ?? 0) + 1
            if attemptsHere > Self.maxRecoveryAttemptsPerPosition {
                accounting.correctionsFailed += 1
                if wrongTailLen == 0 && obsManaged == managedExpectedPrefix {
                    accounting.staleReadbackDetections += 1
                    lastMismatchKind = .staleReadback
                    accounting.lastMismatchKind = CgMismatchKind.staleReadback.rawValue
                    recordAbort("stale_readback_unresponsive")
                } else {
                    recordAbort("recovery_verification_failed_at_\(lcpLen)")
                }
                return (
                    false,
                    syncState.rawValue,
                    accounting.correctionsAttempted,
                    accounting.correctionsVerified,
                    obsManaged,
                    Double(clock.nowNs() - recoveryStartNs) / 1_000_000.0,
                    accounting.abortReason
                )
            }

            recoveryAttemptsTotal += 1
            recoveryAttemptsByPosition[lcpLen] = attemptsHere
            accounting.correctionsAttempted += 1

            // Never send Backspace if caret moved away from end or selection is non-empty.
            if wrongTailLen > 0 {
                if let selLoc = snap.selectionLocation, let selLen = snap.selectionLength {
                    guard selLen == 0, selLoc == currentFull.utf16.count else {
                        accounting.correctionsFailed += 1
                        recordAbort("recovery_caret_not_at_end")
                        return (
                            false,
                            syncState.rawValue,
                            accounting.correctionsAttempted,
                            accounting.correctionsVerified,
                            obsManaged,
                            Double(clock.nowNs() - recoveryStartNs) / 1_000_000.0,
                            accounting.abortReason
                        )
                    }
                }

                var curLen = obsManaged.unicodeScalars.count
                for _ in 0..<wrongTailLen {
                    guard curLen > lcpLen else { break }
                    waitRemainingIntervalIfNeeded()
                    _ = try postSingleKey(
                        keyCode: CgEventLayout.backspaceKeyCode,
                        shift: false,
                        holdMs: holdMs,
                        isRecoveryChar: true,
                        isBackspace: true
                    )
                    setSyncState(.recoveryVerification)
                    let pollMs = isBrowser ? 110.0 : 35.0
                    let bsDeadlineNs = clock.nowNs() + UInt64(pollMs * 1_000_000.0)
                    var bsVerified = false
                    var latestObs = obsManaged
                    var bsPoll = 0
                    while clock.nowNs() < bsDeadlineNs {
                        if let afterFull = readCurrentAxValue() {
                            guard afterFull.hasPrefix(axInitialPrefix) else {
                                accounting.correctionsFailed += 1
                                recordAbort("outside_managed_prefix_mutated")
                                return (
                                    false,
                                    syncState.rawValue,
                                    accounting.correctionsAttempted,
                                    accounting.correctionsVerified,
                                    nil,
                                    Double(clock.nowNs() - recoveryStartNs) / 1_000_000.0,
                                    accounting.abortReason
                                )
                            }
                            latestObs = String(afterFull.dropFirst(axInitialPrefix.count))
                            if latestObs.unicodeScalars.count == curLen - 1 {
                                bsVerified = true
                                curLen -= 1
                                break
                            }
                        }
                        bsPoll += 1
                        clock.sleepMs(bsPoll < 8 ? 1.5 : 4.0)
                    }
                    guard bsVerified else {
                        accounting.correctionsFailed += 1
                        recordAbort("recovery_backspace_unverified")
                        return (
                            false,
                            syncState.rawValue,
                            accounting.correctionsAttempted,
                            accounting.correctionsVerified,
                            latestObs,
                            Double(clock.nowNs() - recoveryStartNs) / 1_000_000.0,
                            accounting.abortReason
                        )
                    }
                }
            }

            // Re-inspect current managed text before re-typing missing suffix.
            guard let refreshedFull = readCurrentAxValue(), refreshedFull.hasPrefix(axInitialPrefix) else {
                accounting.correctionsFailed += 1
                recordAbort("recovery_readback_unavailable")
                return (
                    false,
                    syncState.rawValue,
                    accounting.correctionsAttempted,
                    accounting.correctionsVerified,
                    nil,
                    Double(clock.nowNs() - recoveryStartNs) / 1_000_000.0,
                    accounting.abortReason
                )
            }
            let refreshedManaged = String(refreshedFull.dropFirst(axInitialPrefix.count))
            let newLcp = commonScalarPrefixLength(refreshedManaged, targetManaged)
            let suffixScalars = Array(targetManaged.unicodeScalars.dropFirst(newLcp))

            if !suffixScalars.isEmpty && refreshedManaged.unicodeScalars.count == newLcp {
                var builtPrefix = refreshedManaged
                for scalar in suffixScalars {
                    let ch = Character(scalar)
                    guard let stroke = keymap.stroke(for: ch) else {
                        accounting.correctionsFailed += 1
                        recordAbort("unsupported_recovery_character")
                        throw Failure.unsupported
                    }
                    waitRemainingIntervalIfNeeded()
                    _ = try postSingleKey(
                        keyCode: stroke.keyCode,
                        shift: stroke.shift,
                        holdMs: holdMs,
                        isRecoveryChar: true,
                        isBackspace: false
                    )
                    builtPrefix.append(ch)
                    setSyncState(.recoveryVerification)
                    let pollMs = isBrowser ? 110.0 : 35.0
                    let keyDeadlineNs = clock.nowNs() + UInt64(pollMs * 1_000_000.0)
                    var keyVerified = false
                    var recPoll = 0
                    while clock.nowNs() < keyDeadlineNs {
                        if let cur = readCurrentAxValue(), cur == axInitialPrefix + builtPrefix {
                            keyVerified = true
                            accounting.recoveryCharsVerified += 1
                            break
                        }
                        recPoll += 1
                        clock.sleepMs(recPoll < 8 ? 1.5 : 4.0)
                    }
                    if !keyVerified, readCurrentAxValue() == axInitialPrefix + builtPrefix {
                        accounting.recoveryCharsVerified += 1
                    }
                }
            }
            setSyncState(.recovering)
        }
    }

    func verifyFinalDocument(_ expectedPayload: String) throws -> (
        matched: Bool,
        verification: String,
        observedTail: String?
    ) {
        try checkFocus()
        guard axReadbackSupported else {
            return (true, "dispatch-only", nil)
        }
        let expectedFull = axInitialPrefix + expectedPayload
        let settleLimitMs = isBrowser ? 100.0 : 25.0
        let deadlineNs = clock.nowNs() + UInt64(settleLimitMs * 1_000_000.0)
        var latest = readCurrentAxValue()
        while clock.nowNs() < deadlineNs {
            if latest == expectedFull {
                axExpectedValue = expectedFull
                managedExpectedPrefix = expectedPayload
                accounting.verifiedPrefixLen = expectedPayload.unicodeScalars.count
                setSyncState(.synchronized)
                return (true, "ax-readback", expectedPayload)
            }
            clock.sleepMs(4.0)
            latest = readCurrentAxValue()
        }
        guard let current = latest else {
            return (true, "dispatch-only", nil)
        }
        if current == expectedFull {
            axExpectedValue = current
            managedExpectedPrefix = expectedPayload
            accounting.verifiedPrefixLen = expectedPayload.unicodeScalars.count
            setSyncState(.synchronized)
            return (true, "ax-readback", expectedPayload)
        }
        let observedTail = current.hasPrefix(axInitialPrefix)
            ? String(current.dropFirst(axInitialPrefix.count))
            : current
        setSyncState(.mismatchDetected)
        return (false, "ax-readback", observedTail)
    }

    /// Deliberate CGEvent Backspace deletion (e.g., Human Mode correction of an intentional typo).
    /// Verifies pinned control, caret-at-end, exact managed suffix, and AX deletion confirmation per key.
    func deleteBack(countScalars: Int, expectedSuffix: String, holdMs: Double = 14.0) throws -> Int {
        guard !aborted, syncState == .synchronized, !inOperation else { throw Failure.cancelled }
        guard countScalars > 0, !expectedSuffix.isEmpty,
              expectedSuffix.unicodeScalars.count == countScalars else { throw Failure.unauthorized }
        guard axReadbackSupported else { throw Failure.unsupported }

        inOperation = true
        defer { inOperation = false }

        let snap = try inspectPinnedAndCheckFocus(includeSelection: true)
        guard snap.valuePresent, let currentFull = snap.valueString else {
            throw Failure.unconfirmed
        }
        guard currentFull.hasPrefix(axInitialPrefix) else {
            recordAbort("outside_managed_prefix_mutated")
            throw Failure.unconfirmed
        }
        let obsManaged = String(currentFull.dropFirst(axInitialPrefix.count))
        guard obsManaged == managedExpectedPrefix,
              obsManaged.unicodeScalars.count >= countScalars,
              obsManaged.hasSuffix(expectedSuffix) else {
            throw Failure.unconfirmed
        }
        if let selLoc = snap.selectionLocation, let selLen = snap.selectionLength {
            guard selLen == 0, selLoc == currentFull.utf16.count else {
                throw Failure.focus
            }
        }

        var working = obsManaged
        for _ in 0..<countScalars {
            waitRemainingIntervalIfNeeded()
            _ = try postSingleKey(
                keyCode: CgEventLayout.backspaceKeyCode,
                shift: false,
                holdMs: holdMs,
                isRecoveryChar: false,
                isBackspace: true
            )
            let expectedNext = String(working.unicodeScalars.dropLast(1))
            let expectedNextFull = axInitialPrefix + expectedNext
            let pollMs = isBrowser ? 65.0 : 25.0
            let deadlineNs = clock.nowNs() + UInt64(pollMs * 1_000_000.0)
            var matched = false
            while clock.nowNs() < deadlineNs {
                if let cur = readCurrentAxValue(), cur == expectedNextFull {
                    matched = true
                    break
                }
                clock.sleepMs(2.0)
            }
            guard matched || readCurrentAxValue() == expectedNextFull else {
                throw Failure.unconfirmed
            }
            working = expectedNext
            managedExpectedPrefix = working
            axExpectedValue = expectedNextFull
            accounting.verifiedPrefixLen = working.unicodeScalars.count
        }
        return countScalars
    }

    func commitLiveSegmentBaseline() {
        axInitialPrefix = axExpectedValue
        managedExpectedPrefix = ""
        accounting.verifiedPrefixLen = 0
        setSyncState(.synchronized)
    }
}
