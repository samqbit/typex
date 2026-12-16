import AppKit

// Nonactivating NSPanel buttons leave the destination in the foreground.
final class RunPanel: NSPanel {
    private let label = NSTextField(labelWithString: "")
    private let toggle = NSButton(title: "Begin", target: nil, action: nil)
    var action: () -> Void = {}
    var stop: () -> Void = {}

    init() {
        super.init(contentRect: NSRect(x: 0,y: 0,width: 470,height: 60),
                   styleMask: [.nonactivatingPanel, .titled, .fullSizeContentView],
                   backing: .buffered, defer: false)
        isReleasedWhenClosed = false
        level = .floating
        hidesOnDeactivate = false
        titleVisibility = .hidden
        titlebarAppearsTransparent = true
        isMovableByWindowBackground = true
        appearance = NSAppearance(named: .darkAqua)
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        label.font = .monospacedSystemFont(ofSize: 12, weight: .medium)
        label.textColor = NSColor.systemMint
        label.frame = NSRect(x: 15,y: 10,width: 275,height: 37)
        label.maximumNumberOfLines = 2
        contentView?.addSubview(label)
        let halt = NSButton(title: "Stop", target: self, action: #selector(stopClick))
        halt.bezelColor = .systemRed
        toggle.target = self
        toggle.action = #selector(toggleClick)
        for (index, button) in [toggle,halt].enumerated() {
            button.frame = NSRect(x: 288 + index * 86, y: 13,width: 82,height: 32)
            button.refusesFirstResponder = true
            contentView?.addSubview(button)
        }
    }

    override var canBecomeKey: Bool { false }
    @objc private func toggleClick() { action() }
    @objc private func stopClick() { stop() }

    func display(_ name: String, _ state: String) {
        label.stringValue = "TypeX · " + name + "\n" + state
        toggle.title = state.hasPrefix("Active") ? "Pause" : state.hasPrefix("Paused") ? "Resume" : "Begin"
        if !isVisible, let frame = NSScreen.main?.visibleFrame {
            setFrameTopLeftPoint(NSPoint(x: frame.midX - 235,y: frame.maxY - 12))
            orderFrontRegardless()
        }
    }
}
