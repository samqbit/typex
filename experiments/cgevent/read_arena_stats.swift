import AppKit
import ApplicationServices
import Foundation

guard let chrome = NSRunningApplication.runningApplications(withBundleIdentifier: "com.google.Chrome").first else { exit(1) }
let root = AXUIElementCreateApplication(chrome.processIdentifier)
AXUIElementSetMessagingTimeout(root, 0.5)

func read(_ el: AXUIElement, _ attr: String) -> AnyObject? {
    var v: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, attr as CFString, &v) == .success, let v else { return nil }
    return v
}

var texts: [String] = []
var taVal = ""
var taChars = -1
var taFocused = false
var visited = 0

func walk(_ n: AXUIElement, d: Int = 0) {
    if d > 32 || visited > 3500 { return }
    visited += 1
    let r = read(n, kAXRoleAttribute) as? String ?? ""
    if r == kAXTextAreaRole {
        taVal = (read(n, kAXValueAttribute) as? String) ?? ""
        taChars = (read(n, kAXNumberOfCharactersAttribute) as? Int) ?? -1
        taFocused = (read(n, kAXFocusedAttribute) as? Bool) ?? false
    } else if r == kAXStaticTextRole || r == kAXButtonRole {
        let t = ((read(n, kAXValueAttribute) as? String) ?? (read(n, kAXTitleAttribute) as? String) ?? "")
        if !t.isEmpty && !t.hasPrefix("Back") && !t.hasPrefix("Forward") {
            texts.append(r == kAXButtonRole ? "[BTN:\(t)]" : t)
        }
    }
    if let cs = read(n, kAXChildrenAttribute) as? [AXUIElement] {
        for c in cs.prefix(150) { walk(c, d: d + 1) }
    }
}

if let wins = read(root, kAXWindowsAttribute) as? [AXUIElement], let win = wins.first {
    walk(win)
}

var headMetrics: [String] = []
if let tIdx = texts.firstIndex(of: "TIME LEFT") {
    for j in tIdx..<min(texts.count, tIdx + 14) {
        headMetrics.append(texts[j])
    }
}
var footMetrics: [String] = []
if let rIdx = texts.lastIndex(where: { $0.trimmingCharacters(in: .whitespaces).hasPrefix("Raw") }) {
    for j in rIdx..<min(texts.count, rIdx + 14) {
        footMetrics.append(texts[j])
    }
}
var warnings: [String] = []
for t in texts {
    let l = t.lowercased()
    if l.contains("paste") || l.contains("blocked") || l.contains("reject") || l.contains("invalid") || l.contains("cheat") || l.contains("bot") || l.contains("warning") || l.contains("locked") {
        warnings.append(t)
    }
}

let out: [String: Any] = [
    "axFocused": taFocused,
    "axChars": taChars,
    "axValue": taVal,
    "headMetrics": headMetrics,
    "footMetrics": footMetrics,
    "warningsOrStatus": warnings,
]
let data = try! JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted, .sortedKeys])
print(String(decoding: data, as: UTF8.self))
