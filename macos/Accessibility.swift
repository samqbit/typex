import AppKit
import ApplicationServices

typealias Payload = [String: Any]
enum Failure: String, Error {
    case permission, unavailable, focus, unsupported, unconfirmed, cancelled, unauthorized, transport
}

struct Target {
    let name: String
    let id: String
    let isBrowser: Bool
    init(name: String, id: String, isBrowser: Bool = false) {
        self.name = name
        self.id = id
        self.isBrowser = isBrowser
    }
    var supportsCorrection: Bool { !isBrowser }
    static let supported = [
        Target(name: "TypeX Test Pad", id: "local.typex.testpad"),
        Target(name: "TextEdit", id: "com.apple.TextEdit"),
        Target(name: "Google Chrome", id: "com.google.Chrome", isBrowser: true),
        Target(name: "Opera GX", id: "com.operasoftware.OperaGX", isBrowser: true),
        Target(name: "Safari", id: "com.apple.Safari", isBrowser: true),
    ]
    var application: NSRunningApplication? {
        NSRunningApplication.runningApplications(withBundleIdentifier: id)
          .first { !$0.isTerminated && $0.isFinishedLaunching }
    }
    var info: Payload {
        ["id": id, "name": name, "available": application != nil, "supportsCorrection": supportsCorrection]
    }
}

// The baseline document stays in the native process. It never crosses into JS.
final class Destination {
    let app: NSRunningApplication
    let target: Target
    private let root: AXUIElement
    private var field: AXUIElement?
    private var expected = ""
    private var bulkInitialPrefix = ""
    private var bulkExpectedUtf16Len = 0
    private var bulkInsertedScalars = 0

    init(target: Target) throws {
        guard AXIsProcessTrusted() else { throw Failure.permission }
        guard let process = target.application else { throw Failure.unavailable }
        self.target = target
        app = process
        root = AXUIElementCreateApplication(process.processIdentifier)
        AXUIElementSetMessagingTimeout(root, target.isBrowser ? 0.5 : 0.15)
        if target.isBrowser {
            _ = AXUIElementSetAttributeValue(root, "AXEnhancedUserInterface" as CFString, true as CFBoolean)
            _ = AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, true as CFBoolean)
        }
    }

    private func nowMs() -> Double {
        Double(DispatchTime.now().uptimeNanoseconds) / 1_000_000.0
    }

    private func read(_ element: AXUIElement, _ key: String) throws -> CFTypeRef {
        var value: CFTypeRef?
        let error = AXUIElementCopyAttributeValue(element, key as CFString, &value)
        guard error == .success, let value else {
            if error == .apiDisabled { throw Failure.permission }
            if error == .attributeUnsupported || error == .notImplemented { throw Failure.unsupported }
            throw Failure.unconfirmed
        }
        return value
    }

    private func focused() throws -> AXUIElement {
        guard AXIsProcessTrusted() else { throw Failure.permission }
        guard !app.isTerminated else { throw Failure.unavailable }
        guard NSWorkspace.shared.frontmostApplication == app else { throw Failure.focus }
        let object = try read(root, kAXFocusedUIElementAttribute)
        guard CFGetTypeID(object) == AXUIElementGetTypeID() else { throw Failure.focus }
        let element = object as! AXUIElement
        var pid: pid_t = 0
        guard AXUIElementGetPid(element, &pid) == .success, pid == app.processIdentifier,
              field.map({ CFEqual($0, element) }) ?? true else { throw Failure.focus }
        return element
    }

    private func atEnd(_ element: AXUIElement, expectedUtf16Len: Int) throws {
        let range = try read(element, kAXSelectedTextRangeAttribute)
        var selection = CFRange()
        guard CFGetTypeID(range) == AXValueGetTypeID(),
              AXValueGetValue(range as! AXValue, .cfRange, &selection),
              selection.length == 0, selection.location == expectedUtf16Len else { throw Failure.focus }
    }

    private func atEnd(_ element: AXUIElement, of text: String) throws {
        try atEnd(element, expectedUtf16Len: text.utf16.count)
    }

    private func wakeBrowserAccessibilityTreeIfNeeded() {
        guard target.isBrowser else { return }
        // Chromium and Safari materialize renderer AX trees lazily. Enable AX flags
        // and perform a bounded, strictly read-only walk from `root` without altering focus.
        _ = AXUIElementSetAttributeValue(root, "AXEnhancedUserInterface" as CFString, true as CFBoolean)
        _ = AXUIElementSetAttributeValue(root, "AXManualAccessibility" as CFString, true as CFBoolean)
        Thread.sleep(forTimeInterval: 0.25)
        var visited = 0
        func walk(_ element: AXUIElement, depth: Int) {
            if depth >= 24 || visited >= 1200 { return }
            visited += 1
            if let children = try? read(element, kAXChildrenAttribute) as? [AXUIElement] {
                for child in children.prefix(100) {
                    if visited >= 1200 { break }
                    walk(child, depth: depth + 1)
                }
            }
        }
        walk(root, depth: 0)
    }

    private func isAttributeSettable(_ element: AXUIElement, _ key: String) -> Bool {
        var writable = DarwinBoolean(false)
        return AXUIElementIsAttributeSettable(element, key as CFString, &writable) == .success && writable.boolValue
    }

    private func focusedBrowserTextArea(from webArea: AXUIElement) -> AXUIElement? {
        guard target.isBrowser else { return nil }
        // WebKit exposes AXActiveElement on AXWebArea
        if let active = try? read(webArea, "AXActiveElement"), CFGetTypeID(active) == AXUIElementGetTypeID() {
            let ax = active as! AXUIElement
            var pid: pid_t = 0
            if AXUIElementGetPid(ax, &pid) == .success, pid == app.processIdentifier,
               (try? read(ax, kAXRoleAttribute) as? String) == kAXTextAreaRole,
               (try? read(ax, kAXFocusedAttribute) as? Bool) == true {
                return ax
            }
        }
        // Chromium may briefly report AXWebArea while a genuinely focused AXTextArea descendant exists
        var visited = 0
        func findFocused(_ node: AXUIElement, depth: Int) -> AXUIElement? {
            if depth >= 16 || visited >= 450 { return nil }
            visited += 1
            if (try? read(node, kAXRoleAttribute) as? String) == kAXTextAreaRole,
               (try? read(node, kAXFocusedAttribute) as? Bool) == true {
                var pid: pid_t = 0
                if AXUIElementGetPid(node, &pid) == .success, pid == app.processIdentifier {
                    return node
                }
            }
            if let children = try? read(node, kAXChildrenAttribute) as? [AXUIElement] {
                for child in children.prefix(80) {
                    if visited >= 450 { break }
                    if let found = findFocused(child, depth: depth + 1) { return found }
                }
            }
            return nil
        }
        return findFocused(webArea, depth: 0)
    }

    func pin(timeout: Float = 0.15, requireRangeEdit: Bool = false) throws {
        let effectiveTimeout = target.isBrowser ? max(timeout, 0.5) : timeout
        AXUIElementSetMessagingTimeout(root, effectiveTimeout)
        if target.isBrowser {
            guard NSWorkspace.shared.frontmostApplication == app else { throw Failure.focus }
            let pre = try? focused()
            let preRole = pre.flatMap { try? read($0, kAXRoleAttribute) as? String }
            if pre == nil || preRole != kAXTextAreaRole {
                wakeBrowserAccessibilityTreeIfNeeded()
                for _ in 0..<25 {
                    if let cur = try? focused() {
                        let r = try? read(cur, kAXRoleAttribute) as? String
                        if r == kAXTextAreaRole { break }
                        if r == "AXWebArea", focusedBrowserTextArea(from: cur) != nil { break }
                    }
                    Thread.sleep(forTimeInterval: 0.015)
                }
            }
        }
        var element = try focused()
        AXUIElementSetMessagingTimeout(element, effectiveTimeout)
        var role = try read(element, kAXRoleAttribute) as? String
        if target.isBrowser, role == "AXWebArea", let resolved = focusedBrowserTextArea(from: element) {
            element = resolved
            AXUIElementSetMessagingTimeout(element, effectiveTimeout)
            role = try read(element, kAXRoleAttribute) as? String
        }
        let selWritable = isAttributeSettable(element, kAXSelectedTextAttribute)
        let valWritable = isAttributeSettable(element, kAXValueAttribute)
        guard role == kAXTextAreaRole,
              selWritable || (target.isBrowser && valWritable),
              let text = try read(element, kAXValueAttribute) as? String
        else { throw Failure.unsupported }
        if requireRangeEdit {
            guard target.supportsCorrection,
                  isAttributeSettable(element, kAXSelectedTextRangeAttribute)
            else { throw Failure.unsupported }
        }
        try atEnd(element, of: text)
        field = element
        expected = text
        bulkInitialPrefix = text
        bulkExpectedUtf16Len = text.utf16.count
        bulkInsertedScalars = 0
    }

    func releaseField() {
        AXUIElementSetMessagingTimeout(root, target.isBrowser ? 0.5 : 0.15)
        field = nil
        expected = ""
        bulkInitialPrefix = ""
        bulkExpectedUtf16Len = 0
        bulkInsertedScalars = 0
    }

    func checkFocus() throws {
        guard field != nil else { throw Failure.unauthorized }
        _ = try focused()
    }

    private func waitBrowserValueCommit(field: AXUIElement, before: String, targetValue: String, timeoutMs: Double = 180.0) throws -> String {
        let deadlineNs = DispatchTime.now().uptimeNanoseconds + UInt64(timeoutMs * 1_000_000.0)
        var lastAfter = before
        while true {
            try checkFocus()
            if let current = try read(field, kAXValueAttribute) as? String {
                lastAfter = current
                if current.utf8.elementsEqual(targetValue.utf8) {
                    if (try? atEnd(field, of: current)) != nil {
                        return current
                    }
                } else if !current.utf8.elementsEqual(before.utf8) {
                    // Target modified or truncated text to a non-matching value; stop waiting immediately.
                    throw Failure.unconfirmed
                }
            }
            if DispatchTime.now().uptimeNanoseconds >= deadlineNs { break }
            Thread.sleep(forTimeInterval: 0.002)
        }
        try checkFocus()
        guard lastAfter.utf8.elementsEqual(targetValue.utf8) else { throw Failure.unconfirmed }
        try atEnd(field, of: lastAfter)
        return lastAfter
    }

    func append(_ chunk: String) throws -> String {
        guard let field else { throw Failure.unauthorized }
        guard let before = try read(field, kAXValueAttribute) as? String,
              before.utf8.elementsEqual(expected.utf8) else { throw Failure.unconfirmed }
        try atEnd(field, of: before)
        try checkFocus()
        if target.isBrowser, isAttributeSettable(field, kAXValueAttribute) {
            let targetValue = before + chunk
            let status = AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, targetValue as CFString)
            guard status == .success else {
                if status == .attributeUnsupported || status == .notImplemented { throw Failure.unsupported }
                if status == .apiDisabled { throw Failure.permission }
                throw Failure.unconfirmed
            }
            let after = try waitBrowserValueCommit(field: field, before: before, targetValue: targetValue)
            expected = after
            return (after as NSString).substring(from: before.utf16.count)
        }
        let status = AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute as CFString, chunk as CFString)
        guard status == .success else {
            if status == .attributeUnsupported || status == .notImplemented { throw Failure.unsupported }
            if status == .apiDisabled { throw Failure.permission }
            throw Failure.unconfirmed
        }
        try checkFocus()
        let expectedCount = before.utf8.count
        let chunkCount = chunk.utf8.count
        guard let after = try read(field, kAXValueAttribute) as? String,
              after.utf8.count == expectedCount + chunkCount,
              after.utf8.starts(with: before.utf8),
              after.utf8.dropFirst(expectedCount).elementsEqual(chunk.utf8)
        else { throw Failure.unconfirmed }
        expected = after
        // Return the appended substring only. Swift grapheme boundaries can span writes.
        return (after as NSString).substring(from: before.utf16.count)
    }

    private func verifyExactDocument(after: String, prefix: String, payload: String) -> Bool {
        let prefixBytes = prefix.utf8.count
        let payloadBytes = payload.utf8.count
        return after.utf8.count == prefixBytes + payloadBytes
            && after.utf8.starts(with: prefix.utf8)
            && after.utf8.dropFirst(prefixBytes).elementsEqual(payload.utf8)
    }

    func bulkInsertSingle(_ payload: String) throws -> (confirmedChars: Int, insertionMs: Double, verificationMs: Double) {
        guard let field, !payload.isEmpty else { throw Failure.unauthorized }
        guard let before = try read(field, kAXValueAttribute) as? String,
              before.utf8.elementsEqual(expected.utf8) else { throw Failure.unconfirmed }
        try atEnd(field, of: before)
        try checkFocus()

        let tInsert0 = nowMs()
        if target.isBrowser, isAttributeSettable(field, kAXValueAttribute) {
            let targetValue = before + payload
            let status = AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, targetValue as CFString)
            let insertionMs = nowMs() - tInsert0
            guard status == .success else {
                if status == .attributeUnsupported || status == .notImplemented { throw Failure.unsupported }
                if status == .apiDisabled { throw Failure.permission }
                throw Failure.unconfirmed
            }
            let tVerify0 = nowMs()
            let after = try waitBrowserValueCommit(field: field, before: before, targetValue: targetValue, timeoutMs: 2000.0)
            let verificationMs = nowMs() - tVerify0
            expected = after
            return (payload.unicodeScalars.count, insertionMs, verificationMs)
        }
        let status = AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute as CFString, payload as CFString)
        let insertionMs = nowMs() - tInsert0
        guard status == .success else {
            if status == .attributeUnsupported || status == .notImplemented { throw Failure.unsupported }
            if status == .apiDisabled { throw Failure.permission }
            throw Failure.unconfirmed
        }

        try checkFocus()
        let tVerify0 = nowMs()
        guard let after = try read(field, kAXValueAttribute) as? String,
              verifyExactDocument(after: after, prefix: before, payload: payload)
        else { throw Failure.unconfirmed }
        let verificationMs = nowMs() - tVerify0
        expected = after
        return (payload.unicodeScalars.count, insertionMs, verificationMs)
    }

    func bulkInsertChunk(_ chunk: String) throws -> (confirmedChars: Int, insertionMs: Double) {
        guard let field, !chunk.isEmpty else { throw Failure.unauthorized }
        if bulkInsertedScalars == 0 {
            guard let before = try read(field, kAXValueAttribute) as? String,
                  before.utf8.elementsEqual(bulkInitialPrefix.utf8) else { throw Failure.unconfirmed }
        }
        try atEnd(field, expectedUtf16Len: bulkExpectedUtf16Len)
        try checkFocus()

        let tInsert0 = nowMs()
        let status = AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute as CFString, chunk as CFString)
        let insertionMs = nowMs() - tInsert0
        guard status == .success else {
            if status == .attributeUnsupported || status == .notImplemented { throw Failure.unsupported }
            if status == .apiDisabled { throw Failure.permission }
            throw Failure.unconfirmed
        }

        try checkFocus()
        let chunkUtf16 = chunk.utf16.count
        if let charCount = try? read(field, kAXNumberOfCharactersAttribute) as? Int,
           charCount < bulkExpectedUtf16Len + chunkUtf16 {
            throw Failure.unconfirmed
        }
        bulkExpectedUtf16Len += chunkUtf16
        bulkInsertedScalars += chunk.unicodeScalars.count
        return (chunk.unicodeScalars.count, insertionMs)
    }

    func bulkVerifyDocument(_ authorizedPayload: String) throws -> (verifiedChars: Int, verificationMs: Double) {
        guard let field else { throw Failure.unauthorized }
        try checkFocus()
        let tVerify0 = nowMs()
        guard let after = try read(field, kAXValueAttribute) as? String,
              verifyExactDocument(after: after, prefix: bulkInitialPrefix, payload: authorizedPayload)
        else { throw Failure.unconfirmed }
        let verificationMs = nowMs() - tVerify0
        expected = after
        return (authorizedPayload.unicodeScalars.count, verificationMs)
    }

    func humanInsert(_ text: String) throws -> String {
        try append(text)
    }

    func humanDeleteBack(countScalars: Int, expectedSuffix: String) throws -> Int {
        guard target.supportsCorrection else { throw Failure.unsupported }
        guard let field, countScalars > 0, !expectedSuffix.isEmpty,
              expectedSuffix.unicodeScalars.count == countScalars else { throw Failure.unauthorized }
        try checkFocus()
        guard let before = try read(field, kAXValueAttribute) as? String,
              before.utf8.elementsEqual(expected.utf8) else { throw Failure.unconfirmed }
        try atEnd(field, of: before)

        let suffixUtf8 = expectedSuffix.utf8.count
        let suffixUtf16 = expectedSuffix.utf16.count
        let prefixUtf16 = bulkInitialPrefix.utf16.count
        guard before.utf16.count - suffixUtf16 >= prefixUtf16,
              before.utf8.count >= suffixUtf8,
              before.utf8.dropFirst(before.utf8.count - suffixUtf8).elementsEqual(expectedSuffix.utf8)
        else { throw Failure.unconfirmed }

        let targetLoc = before.utf16.count - suffixUtf16
        var targetRange = CFRange(location: targetLoc, length: suffixUtf16)
        guard let rangeValue = AXValueCreate(.cfRange, &targetRange) else { throw Failure.unsupported }
        let selStatus = AXUIElementSetAttributeValue(field, kAXSelectedTextRangeAttribute as CFString, rangeValue)
        guard selStatus == .success else {
            if selStatus == .attributeUnsupported || selStatus == .notImplemented { throw Failure.unsupported }
            if selStatus == .apiDisabled { throw Failure.permission }
            throw Failure.focus
        }

        // Verify exact intended range & selected text before modifying
        let readRangeObj = try read(field, kAXSelectedTextRangeAttribute)
        var readRange = CFRange()
        guard CFGetTypeID(readRangeObj) == AXValueGetTypeID(),
              AXValueGetValue(readRangeObj as! AXValue, .cfRange, &readRange),
              readRange.location == targetLoc, readRange.length == suffixUtf16,
              let readSelText = try read(field, kAXSelectedTextAttribute) as? String,
              readSelText.utf8.elementsEqual(expectedSuffix.utf8)
        else { throw Failure.unconfirmed }

        try checkFocus()
        let repStatus = AXUIElementSetAttributeValue(field, kAXSelectedTextAttribute as CFString, "" as CFString)
        guard repStatus == .success else {
            if repStatus == .attributeUnsupported || repStatus == .notImplemented { throw Failure.unsupported }
            if repStatus == .apiDisabled { throw Failure.permission }
            throw Failure.unconfirmed
        }

        try checkFocus()
        let expectedAfterBytes = before.utf8.count - suffixUtf8
        guard let after = try read(field, kAXValueAttribute) as? String,
              after.utf8.count == expectedAfterBytes,
              before.utf8.starts(with: after.utf8)
        else { throw Failure.unconfirmed }
        try atEnd(field, of: after)
        expected = after
        return countScalars
    }

    func humanVerifyFinal(_ expectedTail: String) throws -> String {
        guard let field else { throw Failure.unauthorized }
        try checkFocus()
        guard let after = try read(field, kAXValueAttribute) as? String,
              verifyExactDocument(after: after, prefix: bulkInitialPrefix, payload: expectedTail)
        else { throw Failure.unconfirmed }
        expected = after
        return expectedTail
    }

    func commitLiveSegmentBaseline() {
        bulkInitialPrefix = expected
    }
}
