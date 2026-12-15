import AppKit

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let window = NSWindow(contentRect: NSRect(x: 130, y: 180, width: 630, height: 420),
                      styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
window.title = "TypeX Test Pad — temporary text only"
let scroll = NSTextView.scrollableTextView()
scroll.frame = window.contentView!.bounds
scroll.autoresizingMask = [.width, .height]
let editor = scroll.documentView as! NSTextView
editor.isRichText = false
editor.isAutomaticQuoteSubstitutionEnabled = false
editor.isAutomaticSpellingCorrectionEnabled = false
editor.font = .monospacedSystemFont(ofSize: 18, weight: .regular)
editor.textContainerInset = NSSize(width: 20, height: 20)
window.contentView = scroll
window.makeFirstResponder(editor)
NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: window, queue: .main) { _ in
    NSApp.terminate(nil)
}
window.makeKeyAndOrderFront(nil)
app.run()
