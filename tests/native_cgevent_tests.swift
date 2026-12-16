import AppKit
import Carbon
import Carbon.HIToolbox
import Foundation

final class DummyAXToken: NSObject {
    let label: String
    init(_ label: String) { self.label = label }
}

final class FakeClock: CgClockSource {
    var timeNs: UInt64 = 1_000_000_000
    var onSleep: ((Double) -> Void)?

    func nowNs() -> UInt64 { timeNs }

    func sleepMs(_ ms: Double) {
        if ms > 0 {
            timeNs += UInt64(ms * 1_000_000.0)
        }
        onSleep?(ms)
    }

    func advanceMs(_ ms: Double) {
        if ms > 0 {
            timeNs += UInt64(ms * 1_000_000.0)
        }
    }
}

final class FakeFocusInspector: CgFocusInspector {
    var snap: CgFocusSnapshot
    var wakeCalls = 0
    var readTextBuffer = ""
    var simulateAppDropOnNextSnapshot = false

    init(
        pid: pid_t = 4242,
        win: AnyObject = DummyAXToken("win1"),
        elem: AnyObject = DummyAXToken("editor1"),
        role: String? = "AXTextArea",
        subrole: String? = nil,
        roleDescription: String? = nil,
        title: String? = nil,
        description: String? = nil,
        identifier: String? = "test-editor",
        valuePresent: Bool = true,
        valueSettable: Bool = true,
        postEventAccessGranted: Bool = true,
        axTrusted: Bool = true
    ) {
        self.snap = CgFocusSnapshot(
            frontmostPid: pid,
            frontmostBundleId: "local.typex.testpad",
            appTerminated: false,
            axTrusted: axTrusted,
            postEventAccessGranted: postEventAccessGranted,
            windowElement: win,
            windowTitle: "TypeX Test Pad",
            focusedElement: elem,
            focusedRole: role,
            focusedSubrole: subrole,
            focusedRoleDescription: roleDescription,
            focusedTitle: title,
            focusedDescription: description,
            focusedIdentifier: identifier,
            valuePresent: valuePresent,
            valueSettable: valueSettable,
            valueString: ""
        )
    }

    func wakeBrowserAccessibility(appPid: pid_t) {
        wakeCalls += 1
    }

    func snapshot(expectedPid: pid_t, isBrowser: Bool) -> CgFocusSnapshot {
        if simulateAppDropOnNextSnapshot {
            snap = CgFocusSnapshot(
                frontmostPid: 9999,
                frontmostBundleId: "com.apple.Finder",
                appTerminated: snap.appTerminated,
                axTrusted: snap.axTrusted,
                postEventAccessGranted: snap.postEventAccessGranted,
                windowElement: snap.windowElement,
                windowTitle: snap.windowTitle,
                focusedElement: snap.focusedElement,
                focusedRole: snap.focusedRole,
                focusedSubrole: snap.focusedSubrole,
                focusedRoleDescription: snap.focusedRoleDescription,
                focusedTitle: snap.focusedTitle,
                focusedDescription: snap.focusedDescription,
                focusedIdentifier: snap.focusedIdentifier,
                valuePresent: snap.valuePresent,
                valueSettable: snap.valueSettable,
                valueString: readTextBuffer,
                selectionLocation: snap.selectionLocation,
                selectionLength: snap.selectionLength
            )
        }
        return CgFocusSnapshot(
            frontmostPid: snap.frontmostPid,
            frontmostBundleId: snap.frontmostBundleId,
            appTerminated: snap.appTerminated,
            axTrusted: snap.axTrusted,
            postEventAccessGranted: snap.postEventAccessGranted,
            windowElement: snap.windowElement,
            windowTitle: snap.windowTitle,
            focusedElement: snap.focusedElement,
            focusedRole: snap.focusedRole,
            focusedSubrole: snap.focusedSubrole,
            focusedRoleDescription: snap.focusedRoleDescription,
            focusedTitle: snap.focusedTitle,
            focusedDescription: snap.focusedDescription,
            focusedIdentifier: snap.focusedIdentifier,
            valuePresent: snap.valuePresent,
            valueSettable: snap.valueSettable,
            valueString: snap.valuePresent ? readTextBuffer : nil,
            selectionLocation: snap.selectionLocation,
            selectionLength: snap.selectionLength
        )
    }

    func sameElement(_ a: AnyObject, _ b: AnyObject) -> Bool {
        a === b
    }
}

struct RecordedSinkEvent {
    let keyCode: CGKeyCode
    let keyDown: Bool
    let flags: CGEventFlags
}

final class FakeEventSink: CgKeyboardEventSink {
    var posted: [RecordedSinkEvent] = []
    var failShiftUpCount = 0
    var failCharBuild = false
    var onPost: ((RecordedSinkEvent) -> Void)?

    func buildEvent(keyCode: CGKeyCode, keyDown: Bool, flags: CGEventFlags) -> CgPreparedKeyEvent? {
        if keyCode == CGKeyCode(kVK_Shift) && !keyDown && failShiftUpCount > 0 {
            failShiftUpCount -= 1
            return nil
        }
        if keyCode != CGKeyCode(kVK_Shift) && failCharBuild {
            return nil
        }
        return CgPreparedKeyEvent(keyCode: keyCode, keyDown: keyDown, flags: flags, nativeEvent: nil)
    }

    func postEvent(_ event: CgPreparedKeyEvent) {
        let rec = RecordedSinkEvent(keyCode: event.keyCode, keyDown: event.keyDown, flags: event.flags)
        posted.append(rec)
        onPost?(rec)
    }
}

func require(_ condition: @autoclosure () -> Bool, _ message: String) {
    if !condition() {
        fputs("FAIL: \(message)\n", stderr)
        exit(1)
    }
}

func runTests() throws {
    var passed = 0

    // 1. Keymap & compatibility matrix
    do {
        let km = UsAnsiKeymap()
        require(km.stroke(for: "A")?.shift == true, "Uppercase A requires Shift")
        require(km.stroke(for: "a")?.shift == false, "Lowercase a must not set Shift")
        require(km.validateText("Abc! 12\n\t").isEmpty, "US ANSI ASCII passes")
        require(km.validateText("naïve €") == ["ï", "€"], "Unsupported Unicode detected")
        require(!CgEventLayout.compatibilityMatrix().isEmpty, "Compatibility matrix non-empty")
        passed += 1
    }

    // 2. Editable-control validation matrix
    do {
        let ok = FakeFocusInspector(role: "AXTextArea", valuePresent: true, valueSettable: true)
        require(CGEventKeyboardDriver.validateEditableControl(ok.snapshot(expectedPid: 4242, isBrowser: false), expectedPid: 4242).ok, "AXTextArea valid")

        let btn = FakeFocusInspector(role: "AXButton", valuePresent: false, valueSettable: false)
        let rBtn = CGEventKeyboardDriver.validateEditableControl(btn.snapshot(expectedPid: 4242, isBrowser: false), expectedPid: 4242)
        require(!rBtn.ok && rBtn.failure == .unsupported, "AXButton must be rejected as unsupported")

        let search = FakeFocusInspector(role: "AXTextField", subrole: "AXSearchField")
        let rSearch = CGEventKeyboardDriver.validateEditableControl(search.snapshot(expectedPid: 4242, isBrowser: false), expectedPid: 4242)
        require(!rSearch.ok && rSearch.failure == .unsupported, "AXSearchField must be rejected")

        let omnibox = FakeFocusInspector(role: "AXTextField", description: "Address and search bar", identifier: "omnibox")
        let rOmni = CGEventKeyboardDriver.validateEditableControl(omnibox.snapshot(expectedPid: 4242, isBrowser: true), expectedPid: 4242)
        require(!rOmni.ok && rOmni.failure == .unsupported, "Address bar must be rejected")

        let readonly = FakeFocusInspector(role: "AXTextArea", valuePresent: true, valueSettable: false)
        let rReadonly = CGEventKeyboardDriver.validateEditableControl(readonly.snapshot(expectedPid: 4242, isBrowser: false), expectedPid: 4242)
        require(!rReadonly.ok && rReadonly.failure == .unsupported, "Non-settable AXValue must be rejected")

        let denied = FakeFocusInspector(postEventAccessGranted: false)
        let rDenied = CGEventKeyboardDriver.validateEditableControl(denied.snapshot(expectedPid: 4242, isBrowser: false), expectedPid: 4242)
        require(!rDenied.ok && rDenied.failure == .permission, "Denied PostEvent must throw .permission")
        passed += 1
    }

    // 3. Normal-path Shift-up construction failure triggers structured defer retry
    do {
        let clock = FakeClock()
        let focus = FakeFocusInspector()
        let sink = FakeEventSink()
        sink.failShiftUpCount = 1 // Fail normal-path Shift-up once; defer retry succeeds
        let driver = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "local.typex.testpad", isBrowser: false,
            minIntervalMs: 300, keymap: UsAnsiKeymap(), clock: clock, focusInspector: focus, eventSink: sink
        )
        try driver.pinTarget()
        var threwTransport = false
        do {
            _ = try driver.dispatchChar("A")
        } catch Failure.transport {
            threwTransport = true
        }
        require(threwTransport, "Failed normal Shift-up construction must abort with .transport")
        require(!driver.isShiftHeld, "defer retry must release shiftHeld when retry build succeeds")
        require(driver.telemetry.modifierCleanupAttempted == 1, "Exact 1 cleanup attempt expected")
        require(driver.telemetry.modifierCleanupPostInvoked == 1, "Exact 1 cleanup post invoked")
        require(!driver.telemetry.modifierPossiblyHeldAfterExit, "Shift released cleanly by retry")
        require(driver.telemetry.postAbortModifierCleanupAttempts == 1, "Cleanup counted accurately after abort")
        passed += 1
    }

    // 4. Repeated Shift-up construction failure keeps shiftHeld = true and flags possible held state
    do {
        let clock = FakeClock()
        let focus = FakeFocusInspector()
        let sink = FakeEventSink()
        sink.failShiftUpCount = 99
        let driver = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "local.typex.testpad", isBrowser: false,
            minIntervalMs: 300, keymap: UsAnsiKeymap(), clock: clock, focusInspector: focus, eventSink: sink
        )
        try driver.pinTarget()
        do { _ = try driver.dispatchChar("A") } catch {}
        require(driver.isShiftHeld, "shiftHeld MUST remain true when Shift-up creation fails repeatedly")
        require(driver.telemetry.modifierCleanupConstructionFailures == 1, "Cleanup construction failure counted")
        require(driver.telemetry.modifierCleanupPostInvoked == 0, "Zero cleanup post invoked on build failure")
        require(driver.telemetry.modifierPossiblyHeldAfterExit, "Telemetry must report modifierPossiblyHeldAfterExit = true")
        passed += 1
    }

    // 5. Hold-interval focus loss releases both char key-up and Shift-up cleanup and blocks later keyDown
    do {
        let clock = FakeClock()
        let focus = FakeFocusInspector()
        let sink = FakeEventSink()
        let driver = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "local.typex.testpad", isBrowser: false,
            minIntervalMs: 300, keymap: UsAnsiKeymap(), clock: clock, focusInspector: focus, eventSink: sink
        )
        try driver.pinTarget()

        // Switch focused element mid-hold (after char down, before char up)
        var sleepCountDuringHold = 0
        clock.onSleep = { ms in
            if ms > 2.5 {
                sleepCountDuringHold += 1
                if sleepCountDuringHold == 2 {
                    focus.snap = CgFocusSnapshot(
                        frontmostPid: 4242,
                        frontmostBundleId: "local.typex.testpad",
                        appTerminated: false,
                        axTrusted: true,
                        postEventAccessGranted: true,
                        windowElement: focus.snap.windowElement,
                        windowTitle: "TypeX Test Pad",
                        focusedElement: DummyAXToken("other-control"),
                        focusedRole: "AXButton",
                        focusedSubrole: nil,
                        focusedRoleDescription: nil,
                        focusedTitle: "Clear",
                        focusedDescription: nil,
                        focusedIdentifier: "clear-btn",
                        valuePresent: false,
                        valueSettable: false,
                        valueString: nil
                    )
                }
            }
        }

        var threwFocus = false
        do {
            _ = try driver.dispatchChar("A", holdMs: 20)
        } catch Failure.focus {
            threwFocus = true
        }
        require(threwFocus, "Mid-hold same-window control switch must throw .focus")
        require(!driver.isShiftHeld, "Shift must be released on mid-hold focus loss")
        require(driver.telemetry.charDownPostInvoked == 1, "Char down invoked once before focus loss")
        require(driver.telemetry.charUpPostInvoked == 1, "Char up cleanup invoked despite mid-hold focus loss")
        require(driver.telemetry.postAbortCharUpCleanupAttempts == 1, "Post-abort charUp cleanup counted")
        require(driver.telemetry.modifierCleanupPostInvoked == 1, "Shift cleanup post invoked")

        // Attempting another character after abort must fail closed with zero new keyDown posts
        var threwCancelled = false
        do {
            _ = try driver.dispatchChar("b")
        } catch Failure.cancelled {
            threwCancelled = true
        }
        require(threwCancelled, "Post-abort dispatch must fail closed")
        require(driver.telemetry.charDownPostInvoked == 1, "Zero additional keyDown events after abort")
        passed += 1
    }

    // 6. Clean AX readback end-to-end delivery + verifyFinalDocument + mismatch check
    do {
        let clock = FakeClock()
        let focus = FakeFocusInspector()
        let sink = FakeEventSink()
        sink.onPost = { ev in
            if ev.keyDown && ev.keyCode != CGKeyCode(kVK_Shift) {
                if ev.keyCode == CGKeyCode(kVK_ANSI_A) {
                    focus.readTextBuffer.append(ev.flags.contains(.maskShift) ? "A" : "a")
                } else if ev.keyCode == CGKeyCode(kVK_Space) {
                    focus.readTextBuffer.append(" ")
                } else if ev.keyCode == CGKeyCode(kVK_ANSI_1) {
                    focus.readTextBuffer.append(ev.flags.contains(.maskShift) ? "!" : "1")
                }
            }
        }
        let driver = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "local.typex.testpad", isBrowser: false,
            minIntervalMs: 300, keymap: UsAnsiKeymap(), clock: clock, focusInspector: focus, eventSink: sink
        )
        try driver.pinTarget()
        for (idx, ch) in ["A", " ", "!"] .enumerated() {
            if idx > 0 { clock.advanceMs(310) }
            let r = try driver.dispatchChar(ch)
            require(r.dispatched && r.verification == "ax-readback" && r.confirmedText == ch, "Char \(ch) AX verified")
        }
        clock.advanceMs(50)
        let finalOk = try driver.verifyFinalDocument("A !")
        require(finalOk.matched && finalOk.verification == "ax-readback", "Final document equality verified")
        focus.readTextBuffer = "A !x"
        let finalBad = try driver.verifyFinalDocument("A !")
        require(!finalBad.matched && finalBad.observedTail == "A !x", "Stray trailing char detected")
        passed += 1
    }

    // 7. KeyDown interval watchdog aborts sub-minInterval dispatch
    do {
        let clock = FakeClock()
        let focus = FakeFocusInspector()
        let sink = FakeEventSink()
        sink.onPost = { ev in
            if ev.keyDown && ev.keyCode == CGKeyCode(kVK_ANSI_A) {
                focus.readTextBuffer.append("a")
            }
        }
        let driver = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "local.typex.testpad", isBrowser: false,
            minIntervalMs: 300, keymap: UsAnsiKeymap(), clock: clock, focusInspector: focus, eventSink: sink
        )
        try driver.pinTarget()
        let first = try driver.dispatchChar("a")
        require(first.syncState == "SYNCHRONIZED", "Char 1 synchronized cleanly")
        clock.advanceMs(100) // Too fast (< 300ms)
        var threwOverspeed = false
        do {
            _ = try driver.dispatchChar("a")
        } catch Failure.unauthorized {
            threwOverspeed = true
        }
        require(threwOverspeed, "Sub-300ms dispatch must abort with .unauthorized")
        require(driver.telemetry.charDownPostInvoked == 1, "Overspeed second char must NOT invoke post")
        passed += 1
    }

    // 8. Missing char / late AX commit recovery (zero duplicate!) & outside-managed prefix protection
    do {
        let clock = FakeClock()
        let focus = FakeFocusInspector()
        focus.readTextBuffer = "pre:" // Pre-existing user prefix must never be touched
        let sink = FakeEventSink()
        let driver = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "com.google.Chrome", isBrowser: true,
            minIntervalMs: 300, keymap: UsAnsiKeymap(), clock: clock, focusInspector: focus, eventSink: sink
        )
        try driver.pinTarget()

        let r1 = try driver.dispatchChar("a")
        require(r1.syncState == "MISMATCH_DETECTED" && r1.mismatchKind == "missing_character", "Unchanged readback enters MISMATCH_DETECTED")
        require(driver.syncState == .mismatchDetected, "Driver must hold MISMATCH_DETECTED state")

        // Attempting forward dispatch while out of sync must be refused (no cascading desync!)
        clock.advanceMs(310)
        var blockedForward = false
        do {
            _ = try driver.dispatchChar("b")
        } catch Failure.unauthorized {
            blockedForward = true
        }
        require(blockedForward, "Forward dispatch MUST be refused while syncState == .mismatchDetected")

        // Simulate late async commit arriving right before recovery inspects
        focus.readTextBuffer = "pre:a"
        let rec = try driver.recoverToExpected("a")
        require(rec.recovered && rec.syncState == "SYNCHRONIZED", "Late commit recovers without duplicate char")
        require(driver.telemetry.backspacePostInvoked == 0 && driver.telemetry.recoveryCharDownPostInvoked == 0, "Zero unnecessary recovery keystrokes when late commit already landed")

        // Next character dispatches normally
        clock.advanceMs(310)
        sink.onPost = { ev in
            if ev.keyDown && ev.keyCode == CGKeyCode(kVK_ANSI_B) {
                focus.readTextBuffer.append("b")
            }
        }
        let r2 = try driver.dispatchChar("b")
        require(r2.syncState == "SYNCHRONIZED" && r2.confirmedText == "b", "Continuation after recovery succeeds")

        // Outside-managed prefix tampering aborts immediately with zero Backspaces
        focus.readTextBuffer = "MUTATED:ab"
        clock.advanceMs(310)
        var threwOutsideTamper = false
        do {
            _ = try driver.dispatchChar("c")
        } catch Failure.unconfirmed {
            threwOutsideTamper = true
        }
        require(threwOutsideTamper && driver.syncState == .aborted, "Mutated external prefix aborts cleanly")
        require(driver.telemetry.backspacePostInvoked == 0, "Zero Backspaces touching external prefix")
        passed += 1
    }

    // 9. Substitution -> detected, Backspace recovery (kVK_Delete), re-type, verified continuation
    do {
        let clock = FakeClock()
        let focus = FakeFocusInspector()
        let sink = FakeEventSink()
        var corruptFirstA = true
        sink.onPost = { ev in
            guard ev.keyDown else { return }
            if ev.keyCode == CGKeyCode(kVK_Delete) {
                if !focus.readTextBuffer.isEmpty { focus.readTextBuffer.removeLast() }
            } else if ev.keyCode == CGKeyCode(kVK_ANSI_A) {
                focus.readTextBuffer.append(corruptFirstA ? "x" : "a")
                corruptFirstA = false
            } else if ev.keyCode == CGKeyCode(kVK_ANSI_B) {
                focus.readTextBuffer.append("b")
            }
        }
        let driver = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "local.typex.testpad", isBrowser: false,
            minIntervalMs: 300, keymap: UsAnsiKeymap(), clock: clock, focusInspector: focus, eventSink: sink
        )
        try driver.pinTarget()
        let r1 = try driver.dispatchChar("a")
        require(r1.syncState == "MISMATCH_DETECTED" && r1.mismatchKind == "substitution" && r1.mismatchPosition == 0, "Substitution classified at position 0")

        let rec = try driver.recoverToExpected("a")
        require(rec.recovered && rec.syncState == "SYNCHRONIZED", "Substitution recovered via Backspace + retype")
        require(driver.telemetry.backspacePostInvoked == 1, "Exact 1 Backspace invoked")
        require(driver.telemetry.recoveryCharDownPostInvoked == 1, "Exact 1 retype char invoked")
        require(focus.readTextBuffer == "a", "Target buffer equals 'a'")

        clock.advanceMs(310)
        let r2 = try driver.dispatchChar("b")
        require(r2.syncState == "SYNCHRONIZED", "Next char succeeds after recovery")
        let finalDoc = try driver.verifyFinalDocument("ab")
        require(finalDoc.matched, "Final text matches 'ab'")
        passed += 1
    }

    // 10. Unexpected extra character -> Backspace recovery removes extra scalar without retyping
    do {
        let clock = FakeClock()
        let focus = FakeFocusInspector()
        let sink = FakeEventSink()
        sink.onPost = { ev in
            guard ev.keyDown else { return }
            if ev.keyCode == CGKeyCode(kVK_Delete) {
                if !focus.readTextBuffer.isEmpty { focus.readTextBuffer.removeLast() }
            } else if ev.keyCode == CGKeyCode(kVK_ANSI_A) {
                focus.readTextBuffer.append("az") // Extra char appears alongside 'a'
            }
        }
        let driver = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "local.typex.testpad", isBrowser: false,
            minIntervalMs: 300, keymap: UsAnsiKeymap(), clock: clock, focusInspector: focus, eventSink: sink
        )
        try driver.pinTarget()
        let r1 = try driver.dispatchChar("a")
        require(r1.syncState == "MISMATCH_DETECTED" && r1.mismatchKind == "extra_character" && r1.mismatchPosition == 1, "Extra character classified cleanly")
        let rec = try driver.recoverToExpected("a")
        require(rec.recovered && rec.syncState == "SYNCHRONIZED", "Extra character cleaned cleanly")
        require(driver.telemetry.backspacePostInvoked == 1 && driver.telemetry.recoveryCharDownPostInvoked == 0, "Single Backspace without retyping 'a'")
        require(focus.readTextBuffer == "a", "Observed buffer cleanly restored to 'a'")
        passed += 1
    }

    // 11. Never blindly send Backspace if caret moved away from end
    do {
        let clock = FakeClock()
        let focus = FakeFocusInspector()
        let sink = FakeEventSink()
        sink.onPost = { ev in
            if ev.keyDown && ev.keyCode == CGKeyCode(kVK_ANSI_A) {
                focus.readTextBuffer = "x" // Wrong char
            }
        }
        let driver = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "local.typex.testpad", isBrowser: false,
            minIntervalMs: 300, keymap: UsAnsiKeymap(), clock: clock, focusInspector: focus, eventSink: sink
        )
        try driver.pinTarget()
        let r1 = try driver.dispatchChar("a")
        require(r1.syncState == "MISMATCH_DETECTED", "Mismatch detected")

        // Move caret away from end (`location = 0` inside `"x"` whose utf16 count is 1)
        focus.snap = CgFocusSnapshot(
            frontmostPid: 4242, frontmostBundleId: "local.typex.testpad", appTerminated: false,
            axTrusted: true, postEventAccessGranted: true, windowElement: focus.snap.windowElement,
            windowTitle: "TypeX Test Pad", focusedElement: focus.snap.focusedElement,
            focusedRole: "AXTextArea", focusedSubrole: nil, focusedRoleDescription: nil,
            focusedTitle: nil, focusedDescription: nil, focusedIdentifier: "test-editor",
            valuePresent: true, valueSettable: true, valueString: "x",
            selectionLocation: 0, selectionLength: 0
        )
        let rec = try driver.recoverToExpected("a")
        require(!rec.recovered && rec.syncState == "ABORTED" && rec.abortReason == "recovery_caret_not_at_end", "Must abort instead of deleting at wrong caret position")
        require(driver.telemetry.backspacePostInvoked == 0, "Zero Backspaces sent when caret not at end")
        passed += 1
    }

    // 12. Stale AX readback & Backspace failure both abort safely without cascading
    do {
        // 12a: Frozen stale AX readback
        let clockA = FakeClock()
        let focusA = FakeFocusInspector()
        let sinkA = FakeEventSink()
        let driverA = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "local.typex.testpad", isBrowser: false,
            minIntervalMs: 300, keymap: UsAnsiKeymap(), clock: clockA, focusInspector: focusA, eventSink: sinkA
        )
        try driverA.pinTarget()
        _ = try driverA.dispatchChar("a")
        let recA = try driverA.recoverToExpected("a")
        require(!recA.recovered && recA.syncState == "ABORTED" && recA.abortReason == "stale_readback_unresponsive", "Repeated unchanged readback classifies as stale and aborts")
        require(driverA.telemetry.staleReadbackDetections == 1, "Stale readback counter incremented")

        // 12b: Failed Backspace verification (target ignores kVK_Delete)
        let clockB = FakeClock()
        let focusB = FakeFocusInspector()
        let sinkB = FakeEventSink()
        sinkB.onPost = { ev in
            if ev.keyDown && ev.keyCode == CGKeyCode(kVK_ANSI_A) {
                focusB.readTextBuffer = "x" // Wrong char, and delete is ignored!
            }
        }
        let driverB = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "local.typex.testpad", isBrowser: false,
            minIntervalMs: 300, keymap: UsAnsiKeymap(), clock: clockB, focusInspector: focusB, eventSink: sinkB
        )
        try driverB.pinTarget()
        _ = try driverB.dispatchChar("a")
        let recB = try driverB.recoverToExpected("a")
        require(!recB.recovered && recB.syncState == "ABORTED" && recB.abortReason == "recovery_backspace_unverified", "Ignored Backspace fails closed")
        require(driverB.telemetry.correctionsFailed == 1, "Failed correction counted")
        passed += 1
    }

    // 13. Focus loss and permission revocation during recovery abort cleanly
    do {
        let clock1 = FakeClock()
        let focus1 = FakeFocusInspector()
        let sink1 = FakeEventSink()
        sink1.onPost = { ev in
            if ev.keyDown && ev.keyCode == CGKeyCode(kVK_ANSI_A) {
                focus1.readTextBuffer = "x"
            }
        }
        let d1 = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "local.typex.testpad", isBrowser: false,
            minIntervalMs: 300, keymap: UsAnsiKeymap(), clock: clock1, focusInspector: focus1, eventSink: sink1
        )
        try d1.pinTarget()
        _ = try d1.dispatchChar("a")
        focus1.simulateAppDropOnNextSnapshot = true
        var threwFocus = false
        do { _ = try d1.recoverToExpected("a") } catch Failure.focus { threwFocus = true }
        require(threwFocus && d1.syncState == .aborted && d1.telemetry.backspacePostInvoked == 0, "Focus change before Backspace aborts recovery")

        // Permission revoked during run
        let clock2 = FakeClock()
        let focus2 = FakeFocusInspector()
        let sink2 = FakeEventSink()
        let d2 = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "local.typex.testpad", isBrowser: false,
            minIntervalMs: 300, keymap: UsAnsiKeymap(), clock: clock2, focusInspector: focus2, eventSink: sink2
        )
        try d2.pinTarget()
        focus2.snap = CgFocusSnapshot(
            frontmostPid: 4242, frontmostBundleId: "local.typex.testpad", appTerminated: false,
            axTrusted: false, postEventAccessGranted: true, windowElement: focus2.snap.windowElement,
            windowTitle: "TypeX Test Pad", focusedElement: focus2.snap.focusedElement,
            focusedRole: "AXTextArea", focusedSubrole: nil, focusedRoleDescription: nil,
            focusedTitle: nil, focusedDescription: nil, focusedIdentifier: "test-editor",
            valuePresent: true, valueSettable: true, valueString: ""
        )
        var threwPerm = false
        do { _ = try d2.dispatchChar("a") } catch Failure.permission { threwPerm = true }
        require(threwPerm && d2.syncState == .aborted, "Revoked AX permission aborts cleanly")
        passed += 1
    }

    // 14. Intentional deleteBack + commitLiveSegmentBaseline work cleanly across Human Mode & Live OCR
    do {
        let clock = FakeClock()
        let focus = FakeFocusInspector()
        focus.readTextBuffer = "prefix:"
        let sink = FakeEventSink()
        sink.onPost = { ev in
            if ev.keyDown {
                if ev.keyCode == CGKeyCode(kVK_Delete) {
                    if !focus.readTextBuffer.isEmpty { focus.readTextBuffer.removeLast() }
                } else if ev.keyCode == CGKeyCode(kVK_ANSI_A) {
                    focus.readTextBuffer.append("a")
                } else if ev.keyCode == CGKeyCode(kVK_ANSI_B) {
                    focus.readTextBuffer.append("b")
                } else if ev.keyCode == CGKeyCode(kVK_ANSI_C) {
                    focus.readTextBuffer.append("c")
                }
            }
        }
        let driver = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "com.google.Chrome", isBrowser: true,
            minIntervalMs: 20, keymap: UsAnsiKeymap(), clock: clock, focusInspector: focus, eventSink: sink
        )
        try driver.pinTarget()
        _ = try driver.dispatchChar("a")
        clock.advanceMs(25)
        _ = try driver.dispatchChar("c")
        let deleted = try driver.deleteBack(countScalars: 1, expectedSuffix: "c", holdMs: 12)
        require(deleted == 1, "deleteBack deleted 1 scalar via kVK_Delete on browser target")
        clock.advanceMs(25)
        _ = try driver.dispatchChar("b")
        let verified = try driver.verifyFinalDocument("ab")
        require(verified.matched && focus.readTextBuffer == "prefix:ab", "Prefix preserved and corrected document verified")

        driver.commitLiveSegmentBaseline()
        clock.advanceMs(25)
        _ = try driver.dispatchChar("a")
        let seg2Verified = try driver.verifyFinalDocument("a")
        require(seg2Verified.matched && focus.readTextBuffer == "prefix:aba", "Live OCR segment baseline advanced cleanly")
        passed += 1
    }

    // 15. Delayed browser AX readback resolves in stale grace without duplicate recovery, and traces record monotonic instrumentation
    do {
        let clock = FakeClock()
        let focus = FakeFocusInspector()
        focus.readTextBuffer = ""
        let sink = FakeEventSink()
        var pendingCommit = false
        var delayPollsRemaining = 0
        sink.onPost = { ev in
            if ev.keyDown && ev.keyCode == CGKeyCode(kVK_ANSI_A) {
                pendingCommit = true
                delayPollsRemaining = 30
            }
        }
        clock.onSleep = { _ in
            if pendingCommit {
                delayPollsRemaining -= 1
                if delayPollsRemaining <= 0 {
                    focus.readTextBuffer.append("a")
                    pendingCommit = false
                }
            }
        }
        let driver = try CGEventKeyboardDriver(
            appPid: 4242, bundleId: "com.google.Chrome", isBrowser: true,
            minIntervalMs: 30, keymap: UsAnsiKeymap(), clock: clock, focusInspector: focus, eventSink: sink
        )
        try driver.pinTarget()
        let res = try driver.dispatchChar("a")
        require(res.syncState == CgSyncState.synchronized.rawValue && focus.readTextBuffer == "a", "Delayed browser AX commit verified with zero duplicates")
        require(driver.telemetry.accidentalMismatches == 0, "Quiet stale grace must prevent false mismatch classification")
        require(driver.telemetry.charDownPostInvoked == 1, "Single keyDown dispatched without duplicate retype")
        let payload = driver.telemetryPayload()
        let traces = payload["charTraces"] as? [[String: Any]] ?? []
        require(traces.count == 1 && (traces[0]["seq"] as? Int) == 1 && (traces[0]["queueDepth"] as? Int) == 1, "Monotonic per-char instrumentation recorded")
        require(payload["verifyLatencyP50Ms"] != nil && payload["verifyLatencyP95Ms"] != nil, "Verification latency percentiles recorded")
        passed += 1
    }

    print("PASS: \(passed)/15 native CGEvent synchronization, Human correction & Live OCR baseline test groups succeeded.")
}

@main
struct NativeCgEventTestRunner {
    static func main() {
        do {
            try runTests()
        } catch {
            fputs("FAIL: uncaught error \(error)\n", stderr)
            exit(1)
        }
    }
}
