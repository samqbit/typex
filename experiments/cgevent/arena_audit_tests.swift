import AppKit
import Carbon.HIToolbox
import Foundation

// MARK: - Test Doubles

final class FakeClock: ClockSource {
    var currentMs: Double = 0.0
    var onSleep: ((Double) -> Void)?

    func nowMs() -> Double { currentMs }

    func sleepMs(_ ms: Double) {
        if ms > 0 {
            currentMs += ms
            onSleep?(ms)
        }
    }
}

final class MockFocusInspector: FocusInspector {
    var snapshot: FocusSnapshot
    var onActivateBundle: ((String) -> Void)?

    init(
        bundleId: String = "local.typex.testpad",
        pid: pid_t = 100,
        windowTitle: String = "TypeX Test Pad",
        elementRole: String = "AXTextArea",
        elementSubrole: String? = nil,
        elementTitle: String? = "Editor",
        elementDescription: String? = nil,
        isValueSettable: Bool = true,
        windowToken: String? = "win-1",
        elementToken: String? = "elem-editor-1",
        axValue: String? = ""
    ) {
        self.snapshot = FocusSnapshot(
            bundleId: bundleId,
            pid: pid,
            isTerminated: false,
            windowTitle: windowTitle,
            elementRole: elementRole,
            elementSubrole: elementSubrole,
            elementTitle: elementTitle,
            elementDescription: elementDescription,
            axValue: axValue,
            isValueSettable: isValueSettable,
            axWindow: nil,
            axElement: nil,
            windowToken: windowToken,
            elementToken: elementToken
        )
    }

    func currentFocus() -> FocusSnapshot { snapshot }

    func activateBundle(_ bundleId: String) {
        onActivateBundle?(bundleId)
        snapshot = FocusSnapshot(
            bundleId: bundleId,
            pid: 999,
            isTerminated: false,
            windowTitle: "Other Window",
            elementRole: "AXWindow",
            elementSubrole: nil,
            elementTitle: nil,
            elementDescription: nil,
            axValue: nil,
            isValueSettable: false,
            axWindow: nil,
            axElement: nil,
            windowToken: "other-win",
            elementToken: "other-elem"
        )
    }
}

struct RecordedEvent: Equatable {
    let kind: KeyboardEventKind
    let keyCode: CGKeyCode
    let timestampMs: Double
}

final class MockKeyboardEventSink: KeyboardEventSink {
    private let clock: ClockSource
    var failCreateKinds: Set<KeyboardEventKind> = []
    var failOnCreateCallNumber: [KeyboardEventKind: Int] = [:]
    private var createCallCounts: [KeyboardEventKind: Int] = [:]
    var createdLog: [(kind: KeyboardEventKind, keyCode: CGKeyCode)] = []
    var postedLog: [RecordedEvent] = []
    var onPost: ((KeyboardEventKind, CGKeyCode) -> Void)?

    init(clock: ClockSource) {
        self.clock = clock
    }

    func createEvent(kind: KeyboardEventKind, keyCode: CGKeyCode, shiftMask: Bool) -> AnyObject? {
        let count = (createCallCounts[kind] ?? 0) + 1
        createCallCounts[kind] = count
        if failCreateKinds.contains(kind) || failOnCreateCallNumber[kind] == count {
            return nil
        }
        createdLog.append((kind, keyCode))
        return NSString(string: "\(kind.rawValue)-\(keyCode)-\(count)")
    }

    func postEvent(_ event: AnyObject, kind: KeyboardEventKind, keyCode: CGKeyCode) {
        postedLog.append(RecordedEvent(kind: kind, keyCode: keyCode, timestampMs: clock.nowMs()))
        onPost?(kind, keyCode)
    }
}

// MARK: - Minimal Test Runner

struct TestFailure: Error {
    let message: String
}

func assertTrue(_ cond: Bool, _ msg: String) throws {
    if !cond { throw TestFailure(message: msg) }
}

func assertEqual<T: Equatable>(_ a: T, _ b: T, _ msg: String) throws {
    if a != b { throw TestFailure(message: "\(msg) (got \(a), expected \(b))") }
}

// MARK: - Phase 1.2.1 Core Tests (Preserved)

func testRollingWindowWpmCalculation() throws {
    let gov = try ArenaSpeedGovernor(requestedWpm: 40.0, authorizedSpeedWpm: 40.0, rollingWindowMs: 5_000.0)
    gov.startClock(nowMs: 0.0)
    var t = 304.0
    for _ in 0..<10 {
        try gov.authorizeAndRecordDispatch(nowMs: t)
        t += 304.0
    }
    let lastT = t - 304.0
    let rolling = gov.rollingWindowWpm(nowMs: lastT)
    try assertTrue(abs(rolling - (12_000.0 / 304.0)) < 0.05, "Expected rolling WPM ~39.47, got \(rolling)")
    try assertTrue(gov.peakRollingWindowWpm <= 40.0, "Rolling WPM exceeded 40.0")
}

func testCumulativeVsRollingDistinction() throws {
    let gov = try ArenaSpeedGovernor(requestedWpm: 30.0, authorizedSpeedWpm: nil, rollingWindowMs: 3_000.0)
    gov.startClock(nowMs: 0.0)
    var t = 1_000.0
    for _ in 0..<20 {
        try gov.authorizeAndRecordDispatch(nowMs: t)
        t += 1_000.0
    }
    let cumulative = gov.cumulativeDispatchRateWpm(nowMs: t - 1_000.0)
    try assertTrue(cumulative < 13.0, "Cumulative rate should stay ~12 WPM")

    var aborted = false
    do {
        try gov.authorizeAndRecordDispatch(nowMs: (t - 1_000.0) + 250.0)
    } catch GovernorError.overspeedViolation {
        aborted = true
    }
    try assertTrue(aborted, "Expected burst after slow baseline to abort even when cumulative WPM is low")

    let gov2 = try ArenaSpeedGovernor(requestedWpm: 40.0, authorizedSpeedWpm: 40.0, rollingWindowMs: 2_000.0)
    gov2.startClock(nowMs: 0.0)
    var t2 = 1_000.0
    for _ in 0..<10 {
        try gov2.authorizeAndRecordDispatch(nowMs: t2)
        t2 += 1_000.0
    }
    var cur = t2 - 1_000.0 + 310.0
    for _ in 0..<8 {
        try gov2.authorizeAndRecordDispatch(nowMs: cur)
        cur += 310.0
    }
    let last2 = cur - 310.0
    let cum2 = gov2.cumulativeDispatchRateWpm(nowMs: last2)
    let roll2 = gov2.rollingWindowWpm(nowMs: last2)
    try assertTrue(cum2 < 20.0, "Expected cumulative WPM < 20 (got \(cum2))")
    try assertTrue(roll2 > 38.0 && roll2 <= 40.0, "Expected rolling WPM ~38.7 in recent window (got \(roll2))")
}

func testSameWindowControlFocusChange() throws {
    let clock = FakeClock()
    let focus = MockFocusInspector(elementRole: "AXTextArea", elementToken: "arena-textarea")
    let sink = MockKeyboardEventSink(clock: clock)
    var charCount = 0
    sink.onPost = { kind, _ in
        if kind == .keyUp {
            charCount += 1
            if charCount == 2 {
                focus.snapshot = FocusSnapshot(
                    bundleId: focus.snapshot.bundleId, pid: focus.snapshot.pid, isTerminated: false,
                    windowTitle: focus.snapshot.windowTitle, elementRole: "AXTextField",
                    elementSubrole: "AXSearchField", elementTitle: "Search", elementDescription: nil,
                    axValue: "", isValueSettable: true, axWindow: nil, axElement: nil,
                    windowToken: focus.snapshot.windowToken, elementToken: "chrome-omnibox"
                )
            }
        }
    }
    let gov = try ArenaSpeedGovernor(requestedWpm: 30.0, authorizedSpeedWpm: nil)
    var cfg = ArenaRunOptions()
    cfg.targetBundle = "local.typex.testpad"
    cfg.text = "abcde"
    cfg.forbidTitleSubstrings = []

    let outcome = ArenaRunner(cfg: cfg, governor: gov, clock: clock, focusInspector: focus, eventSink: sink).execute()
    try assertEqual(outcome.stopReason, "control_focus_loss", "Same-window control switch must abort")
    try assertEqual(outcome.payload["completedCharacters"] as? Int, 2, "Must complete 2 chars before control change")
    try assertEqual(outcome.payload["focusLostAtIndex"] as? Int, 2, "Must report focus loss at index 2")
    try assertEqual(outcome.payload["postAbortCharKeyDownAttempts"] as? Int, 0, "Zero keyDown after abort")
    try assertEqual(sink.postedLog.filter { $0.kind == .keyDown }.count, 2, "No keyDowns allowed after control focus loss")
}

func testAppFocusLoss() throws {
    let clock = FakeClock()
    let focus = MockFocusInspector(bundleId: "local.typex.testpad")
    let sink = MockKeyboardEventSink(clock: clock)
    let gov = try ArenaSpeedGovernor(requestedWpm: 40.0, authorizedSpeedWpm: 40.0)
    var cfg = ArenaRunOptions()
    cfg.targetBundle = "local.typex.testpad"
    cfg.text = "abcdef"
    cfg.wpm = 40.0
    cfg.authorizeSpeedWpm = 40.0
    cfg.simulateFocusLossAt = 3
    cfg.forbidTitleSubstrings = []

    let outcome = ArenaRunner(cfg: cfg, governor: gov, clock: clock, focusInspector: focus, eventSink: sink).execute()
    try assertEqual(outcome.stopReason, "focus_loss", "App focus change must trigger focus_loss")
    try assertEqual(outcome.payload["completedCharacters"] as? Int, 3, "Expected 3 chars before Finder activation")
    try assertEqual(outcome.payload["postAbortCharKeyDownAttempts"] as? Int, 0, "Zero keyDown after abort")
    try assertEqual(sink.postedLog.filter { $0.kind == .keyDown }.count, 3, "Zero keyDowns after focus loss")
}

func testShiftDownFollowedByConstructionFailure() throws {
    let clock = FakeClock()
    let focus = MockFocusInspector()
    let sink = MockKeyboardEventSink(clock: clock)
    sink.failCreateKinds = [.keyDown]
    let gov = try ArenaSpeedGovernor(requestedWpm: 30.0, authorizedSpeedWpm: nil)
    var cfg = ArenaRunOptions()
    cfg.targetBundle = "local.typex.testpad"
    cfg.text = "ABC"
    cfg.forbidTitleSubstrings = []

    let outcome = ArenaRunner(cfg: cfg, governor: gov, clock: clock, focusInspector: focus, eventSink: sink).execute()
    try assertEqual(outcome.stopReason, "event_construction_failed", "Expected construction failure")
    try assertEqual(sink.postedLog.map { $0.kind }, [.shiftDown, .shiftUp], "Shift-up cleanup must run after keyDown failure")
    try assertEqual(outcome.payload["charDownPostInvoked"] as? Int, 0, "Zero keyDown posts allowed")
    try assertEqual(outcome.payload["modifierCleanupAttempted"] as? Int, 1, "Cleanup attempted must be 1")
    try assertEqual(outcome.payload["modifierCleanupPostInvoked"] as? Int, 1, "Cleanup post invoked must be 1")
    try assertEqual(outcome.payload["modifierCleanupConstructionFailures"] as? Int, 0, "Cleanup construction failures must be 0")
    try assertEqual(outcome.payload["modifierPossiblyHeldAfterExit"] as? Bool, false, "Shift cleanup posted")
    try assertEqual(outcome.payload["postAbortCharKeyDownAttempts"] as? Int, 0, "Zero keyDowns after abort")
    try assertEqual(outcome.payload["postAbortModifierCleanupAttempts"] as? Int, 1, "Cleanup shiftUp recorded after abort")
}

func testCancellationDuringShiftedCharacter() throws {
    let clock = FakeClock()
    let focus = MockFocusInspector()
    let sink = MockKeyboardEventSink(clock: clock)
    var cancelNow = false
    sink.onPost = { kind, _ in
        if kind == .keyDown {
            cancelNow = true
        }
    }
    let gov = try ArenaSpeedGovernor(requestedWpm: 30.0, authorizedSpeedWpm: nil)
    var cfg = ArenaRunOptions()
    cfg.targetBundle = "local.typex.testpad"
    cfg.text = "ABC"
    cfg.forbidTitleSubstrings = []

    let outcome = ArenaRunner(cfg: cfg, governor: gov, clock: clock, focusInspector: focus, eventSink: sink)
        .execute(shouldStop: { cancelNow })
    try assertEqual(outcome.stopReason, "stopped", "Mid-hold cancellation must return stopped")
    try assertEqual(sink.postedLog.map { $0.kind }, [.shiftDown, .keyDown, .keyUp, .shiftUp], "Shifted char must emit keyUp + shiftUp cleanup and nothing for B/C")
    // Verify timestamps are non-decreasing and cleanup occurred AFTER keyDown
    try assertTrue(sink.postedLog[2].timestampMs >= sink.postedLog[1].timestampMs, "keyUp timestamp must be >= keyDown")
    try assertTrue(sink.postedLog[3].timestampMs >= sink.postedLog[2].timestampMs, "shiftUp timestamp must be >= keyUp")
    try assertEqual(outcome.payload["postAbortCharKeyDownAttempts"] as? Int, 0, "Zero new keyDowns after cancel")
    try assertEqual(outcome.payload["postAbortCharUpCleanupAttempts"] as? Int, 1, "keyUp cleanup accounted accurately")
    try assertEqual(outcome.payload["postAbortModifierCleanupAttempts"] as? Int, 1, "shiftUp cleanup accounted accurately")
    let seq = (outcome.payload["postAbortEventSequence"] as? [[String: Any]]) ?? []
    try assertEqual(seq.count, 2, "Post-abort sequence must record keyUp + shiftUp")
    try assertEqual(seq[0]["kind"] as? String, "keyUp", "First post-abort cleanup is keyUp")
    try assertEqual(seq[0]["classification"] as? String, "cleanup", "Classified as cleanup")
    try assertEqual(seq[1]["kind"] as? String, "shiftUp", "Second post-abort cleanup is shiftUp")
    try assertEqual(seq[1]["classification"] as? String, "cleanup", "Classified as cleanup")
}

func testNoEventsAfterAbort() throws {
    let clock = FakeClock()
    let focus = MockFocusInspector()
    let sink = MockKeyboardEventSink(clock: clock)
    let gov = try ArenaSpeedGovernor(requestedWpm: 40.0, authorizedSpeedWpm: 40.0)
    var cfg = ArenaRunOptions()
    cfg.targetBundle = "local.typex.testpad"
    cfg.text = "abcdefghij"
    cfg.wpm = 40.0
    cfg.authorizeSpeedWpm = 40.0
    cfg.simulateOverspeedAt = 3
    cfg.forbidTitleSubstrings = []

    let outcome = ArenaRunner(cfg: cfg, governor: gov, clock: clock, focusInspector: focus, eventSink: sink).execute()
    try assertEqual(outcome.stopReason, "governor_overspeed_abort", "Simulated overspeed must abort at index 3")
    try assertEqual(outcome.exitCode, 5, "Overspeed abort exit code must be 5")
    try assertEqual(outcome.payload["completedCharacters"] as? Int, 3, "Only chars 0,1,2 may dispatch")
    try assertEqual(sink.postedLog.filter { $0.kind == .keyDown }.count, 3, "Zero keyDowns allowed for index >= 3")
    try assertEqual(outcome.payload["postAbortCharKeyDownAttempts"] as? Int, 0, "Zero post-abort keyDowns")
    try assertEqual((outcome.payload["postAbortEventSequence"] as? [[String: Any]])?.count, 0, "No events posted after abort on non-shifted char")
}

func testNoCatchUpBurstAfterPauseResume() throws {
    let clock = FakeClock()
    let focus = MockFocusInspector()
    let sink = MockKeyboardEventSink(clock: clock)
    let gov = try ArenaSpeedGovernor(requestedWpm: 40.0, authorizedSpeedWpm: 40.0)
    var cfg = ArenaRunOptions()
    cfg.targetBundle = "local.typex.testpad"
    cfg.text = "abcdef"
    cfg.wpm = 40.0
    cfg.authorizeSpeedWpm = 40.0
    cfg.simulatePauseAt = 3
    cfg.simulatePauseMs = 5_000.0
    cfg.forbidTitleSubstrings = []

    let outcome = ArenaRunner(cfg: cfg, governor: gov, clock: clock, focusInspector: focus, eventSink: sink).execute()
    try assertTrue(outcome.ok, "Pause/resume run should complete cleanly")
    let intervals = (outcome.payload["characterIntervalsMs"] as? [Double]) ?? []
    try assertEqual(intervals.count, 5, "Should have 5 inter-char intervals for 6 chars")
    try assertTrue(intervals.allSatisfy { $0 >= 300.0 }, "All post-resume intervals must stay >= 300ms (got \(intervals))")
    let peakRoll = (outcome.payload["peakRollingWindowWpm"] as? Double) ?? 999.0
    try assertTrue(peakRoll <= 40.0, "Peak rolling WPM after pause/resume must stay <= 40.0 (got \(peakRoll))")
}

func testHard40WpmCeilingUnderJitter() throws {
    var ceilingRejected = false
    do { _ = try ArenaSpeedGovernor(requestedWpm: 40.1, authorizedSpeedWpm: 40.1) }
    catch GovernorError.exceedsCeiling { ceilingRejected = true }
    try assertTrue(ceilingRejected, "40.1 WPM must be rejected upfront")

    var escalationRejected = false
    do { _ = try ArenaSpeedGovernor(requestedWpm: 35.0, authorizedSpeedWpm: nil) }
    catch GovernorError.unauthorizedHigherSpeed { escalationRejected = true }
    try assertTrue(escalationRejected, "35 WPM without matching auth must be rejected upfront")

    let clock = FakeClock()
    clock.currentMs = 304.0
    let gov = try ArenaSpeedGovernor(requestedWpm: 40.0, authorizedSpeedWpm: 40.0)
    gov.startClock(nowMs: 0.0)
    try gov.authorizeAndRecordDispatch(nowMs: 304.0)
    try gov.authorizeAndRecordDispatch(nowMs: 304.0 + 301.0)

    var jitterAborted = false
    do {
        try gov.authorizeAndRecordDispatch(nowMs: 605.0 + 294.0)
    } catch GovernorError.overspeedViolation {
        jitterAborted = true
    }
    try assertTrue(jitterAborted, "Sub-300ms jitter must be blocked by governor")
}

func testExactDeliveryAndFinalTextEquality() throws {
    let clock = FakeClock()
    let focus = MockFocusInspector(axValue: "")
    let sink = MockKeyboardEventSink(clock: clock)
    var buffer = ""
    let targetChars = Array("Ab! 12")
    var charIdx = 0
    sink.onPost = { kind, _ in
        if kind == .keyDown && charIdx < targetChars.count {
            buffer.append(targetChars[charIdx])
            charIdx += 1
            focus.snapshot = FocusSnapshot(
                bundleId: focus.snapshot.bundleId, pid: focus.snapshot.pid, isTerminated: false,
                windowTitle: focus.snapshot.windowTitle, elementRole: focus.snapshot.elementRole,
                elementSubrole: focus.snapshot.elementSubrole, elementTitle: focus.snapshot.elementTitle,
                elementDescription: focus.snapshot.elementDescription, axValue: buffer,
                isValueSettable: true, axWindow: nil, axElement: nil,
                windowToken: focus.snapshot.windowToken, elementToken: focus.snapshot.elementToken
            )
        }
    }

    let gov = try ArenaSpeedGovernor(requestedWpm: 40.0, authorizedSpeedWpm: 40.0)
    var cfg = ArenaRunOptions()
    cfg.targetBundle = "local.typex.testpad"
    cfg.text = "Ab! 12"
    cfg.wpm = 40.0
    cfg.authorizeSpeedWpm = 40.0
    cfg.readAxAfter = true
    cfg.forbidTitleSubstrings = []

    let outcome = ArenaRunner(cfg: cfg, governor: gov, clock: clock, focusInspector: focus, eventSink: sink).execute()
    try assertTrue(outcome.ok, "Exact AX readback match should succeed")
    try assertEqual(outcome.payload["axDeltaMatchedDispatched"] as? Bool, true, "Final text equality must match")
    try assertEqual(outcome.payload["axObservedDelta"] as? String, "Ab! 12", "Observed delta must match exact passage")
    try assertEqual(outcome.payload["timingSource"] as? String, "monotonic_dispatch_call_boundary_not_physical_keyboard", "Timing label check")
    try assertEqual(outcome.payload["postAcknowledgedByTarget"] as? Bool, false, "postAcknowledgedByTarget must stay false")
    try assertEqual(outcome.payload["modifierReleaseAcknowledged"] as? Bool, false, "modifierReleaseAcknowledged must stay false")
}

// MARK: - Phase 1.2.2 Failure-Injection & Control-Validation Tests

func testShiftUpFailureAfterCompletedShiftedChar() throws {
    let clock = FakeClock()
    let focus = MockFocusInspector()
    let sink = MockKeyboardEventSink(clock: clock)
    // Fail normal-path shiftUp (1st call), allow defer structured cleanup shiftUp (2nd call)
    sink.failOnCreateCallNumber = [.shiftUp: 1]
    let gov = try ArenaSpeedGovernor(requestedWpm: 30.0, authorizedSpeedWpm: nil)
    var cfg = ArenaRunOptions()
    cfg.targetBundle = "local.typex.testpad"
    cfg.text = "AB"
    cfg.forbidTitleSubstrings = []

    let outcome = ArenaRunner(cfg: cfg, governor: gov, clock: clock, focusInspector: focus, eventSink: sink).execute()
    try assertTrue(!outcome.ok, "Run must fail on normal-path shiftUp construction failure")
    try assertEqual(outcome.stopReason, "modifier_cleanup_failed", "Stop reason must report modifier cleanup failure")
    try assertEqual(outcome.payload["completedCharacters"] as? Int, 1, "Char A completed before cleanup failure")
    try assertEqual(sink.postedLog.map { $0.kind }, [.shiftDown, .keyDown, .keyUp, .shiftUp], "Structured defer must retry shiftUp and never start B")
    try assertEqual(outcome.payload["modifierNormalConstructionFailures"] as? Int, 1, "Normal construction failure recorded")
    try assertEqual(outcome.payload["modifierCleanupAttempted"] as? Int, 1, "Structured cleanup retry triggered because shiftHeld stayed true")
    try assertEqual(outcome.payload["modifierCleanupObjectsCreated"] as? Int, 1, "Retry shiftUp created")
    try assertEqual(outcome.payload["modifierCleanupPostInvoked"] as? Int, 1, "Retry shiftUp post invoked")
    try assertEqual(outcome.payload["modifierCleanupConstructionFailures"] as? Int, 0, "Retry did not fail")
    try assertEqual(outcome.payload["modifierPossiblyHeldAfterExit"] as? Bool, false, "ShiftUp retry invoked cleanly")
    try assertEqual(outcome.payload["postAbortCharKeyDownAttempts"] as? Int, 0, "Zero keyDown after abort")
    try assertEqual(outcome.payload["postAbortModifierCleanupAttempts"] as? Int, 1, "Cleanup retry post accounted after abort")
}

func testShiftUpFailureDuringCancellation() throws {
    let clock = FakeClock()
    let focus = MockFocusInspector()
    let sink = MockKeyboardEventSink(clock: clock)
    sink.failCreateKinds = [.shiftUp]
    var cancelNow = false
    sink.onPost = { kind, _ in
        if kind == .keyDown { cancelNow = true }
    }
    let gov = try ArenaSpeedGovernor(requestedWpm: 30.0, authorizedSpeedWpm: nil)
    var cfg = ArenaRunOptions()
    cfg.targetBundle = "local.typex.testpad"
    cfg.text = "AB"
    cfg.forbidTitleSubstrings = []

    let outcome = ArenaRunner(cfg: cfg, governor: gov, clock: clock, focusInspector: focus, eventSink: sink)
        .execute(shouldStop: { cancelNow })
    try assertTrue(!outcome.ok, "Cancellation + shiftUp failure must not report ok")
    try assertEqual(outcome.stopReason, "stopped", "Cancel happened during hold")
    try assertEqual(sink.postedLog.map { $0.kind }, [.shiftDown, .keyDown, .keyUp], "keyUp posted, shiftUp failed creation")
    try assertEqual(outcome.payload["modifierCleanupAttempted"] as? Int, 1, "Cleanup attempted once")
    try assertEqual(outcome.payload["modifierCleanupObjectsCreated"] as? Int, 0, "Cleanup object creation failed")
    try assertEqual(outcome.payload["modifierCleanupConstructionFailures"] as? Int, 1, "Cleanup failure explicitly counted")
    try assertEqual(outcome.payload["modifierCleanupPostInvoked"] as? Int, 0, "Zero cleanup posts invoked")
    try assertEqual(outcome.payload["modifierPossiblyHeldAfterExit"] as? Bool, true, "Must report Shift may remain held!")
}

func testRepeatedShiftUpCleanupFailure() throws {
    let clock = FakeClock()
    let focus = MockFocusInspector()
    let sink = MockKeyboardEventSink(clock: clock)
    // Both normal-path shiftUp AND defer retry shiftUp return nil
    sink.failCreateKinds = [.shiftUp]
    let gov = try ArenaSpeedGovernor(requestedWpm: 30.0, authorizedSpeedWpm: nil)
    var cfg = ArenaRunOptions()
    cfg.targetBundle = "local.typex.testpad"
    cfg.text = "AB"
    cfg.forbidTitleSubstrings = []

    let outcome = ArenaRunner(cfg: cfg, governor: gov, clock: clock, focusInspector: focus, eventSink: sink).execute()
    try assertTrue(!outcome.ok, "Repeated cleanup failure must fail run")
    try assertEqual(outcome.stopReason, "modifier_cleanup_failed", "Expected modifier_cleanup_failed")
    try assertEqual(outcome.payload["modifierNormalConstructionFailures"] as? Int, 1, "Normal path failed once")
    try assertEqual(outcome.payload["modifierCleanupAttempted"] as? Int, 1, "Structured cleanup retried once")
    try assertEqual(outcome.payload["modifierCleanupConstructionFailures"] as? Int, 1, "Retry also failed once")
    try assertEqual(outcome.payload["modifierCleanupPostInvoked"] as? Int, 0, "Zero cleanup posts invoked")
    try assertEqual(outcome.payload["modifierPossiblyHeldAfterExit"] as? Bool, true, "Must warn Shift still held")
    let errs = (outcome.payload["modifierCleanupErrors"] as? [String]) ?? []
    try assertEqual(errs.count, 2, "Both normal and retry errors must be logged")
}

func testInitialFocusValidationMatrix() throws {
    let clock = FakeClock()
    let gov1 = try ArenaSpeedGovernor(requestedWpm: 30.0, authorizedSpeedWpm: nil)
    var cfg = ArenaRunOptions()
    cfg.targetBundle = "local.typex.testpad"
    cfg.text = "a"
    cfg.forbidTitleSubstrings = []

    // 1. Initial focus on editable AXTextArea -> allowed
    let okFocus = MockFocusInspector(elementRole: "AXTextArea", isValueSettable: true, axValue: "")
    let okSink = MockKeyboardEventSink(clock: clock)
    let okOutcome = ArenaRunner(cfg: cfg, governor: gov1, clock: clock, focusInspector: okFocus, eventSink: okSink).execute()
    try assertTrue(okOutcome.ok, "Editable AXTextArea must be allowed")

    // 2. Initial focus on AXButton -> rejected before ANY event created/posted
    let btnFocus = MockFocusInspector(elementRole: "AXButton", elementTitle: "Submit", isValueSettable: false, axValue: nil)
    let btnSink = MockKeyboardEventSink(clock: FakeClock())
    let gov2 = try ArenaSpeedGovernor(requestedWpm: 30.0, authorizedSpeedWpm: nil)
    let btnOutcome = ArenaRunner(cfg: cfg, governor: gov2, clock: FakeClock(), focusInspector: btnFocus, eventSink: btnSink).execute()
    try assertTrue(!btnOutcome.ok, "AXButton must fail closed")
    try assertEqual(btnOutcome.stopReason, "unapproved_focused_control", "Expected unapproved_focused_control")
    try assertEqual(btnSink.createdLog.count, 0, "Zero events created on button focus")
    try assertEqual(btnSink.postedLog.count, 0, "Zero events posted on button focus")

    // 3. Initial focus on non-editable AXTextField (isValueSettable == false) -> rejected
    let roFocus = MockFocusInspector(elementRole: "AXTextField", elementTitle: "Read-only field", isValueSettable: false, axValue: "readonly")
    let roSink = MockKeyboardEventSink(clock: FakeClock())
    let gov3 = try ArenaSpeedGovernor(requestedWpm: 30.0, authorizedSpeedWpm: nil)
    let roOutcome = ArenaRunner(cfg: cfg, governor: gov3, clock: FakeClock(), focusInspector: roFocus, eventSink: roSink).execute()
    try assertTrue(!roOutcome.ok, "Non-editable field must fail closed")
    try assertEqual(roOutcome.stopReason, "non_editable_focused_control", "Expected non_editable_focused_control")
    try assertEqual(roSink.postedLog.count, 0, "Zero events posted on non-editable field")

    // 4. Initial focus on browser address/omnibox AXTextField -> rejected
    let addrFocus = MockFocusInspector(elementRole: "AXTextField", elementTitle: "Address and search bar", isValueSettable: true, axValue: "https://")
    let addrSink = MockKeyboardEventSink(clock: FakeClock())
    let gov4 = try ArenaSpeedGovernor(requestedWpm: 30.0, authorizedSpeedWpm: nil)
    let addrOutcome = ArenaRunner(cfg: cfg, governor: gov4, clock: FakeClock(), focusInspector: addrFocus, eventSink: addrSink).execute()
    try assertTrue(!addrOutcome.ok, "Browser address bar must fail closed")
    try assertEqual(addrOutcome.stopReason, "disallowed_browser_control", "Expected disallowed_browser_control")
    try assertEqual(addrSink.postedLog.count, 0, "Zero events posted on address bar")
}

func testFocusLossDuringCharacterHold() throws {
    let clock = FakeClock()
    let focus = MockFocusInspector(elementRole: "AXTextArea", elementToken: "textarea-1")
    let sink = MockKeyboardEventSink(clock: clock)
    sink.onPost = { kind, _ in
        if kind == .keyDown {
            // Focus lost BETWEEN keyDown and keyUp of shifted char 'A'
            focus.activateBundle("com.apple.finder")
        }
    }
    let gov = try ArenaSpeedGovernor(requestedWpm: 30.0, authorizedSpeedWpm: nil)
    var cfg = ArenaRunOptions()
    cfg.targetBundle = "local.typex.testpad"
    cfg.text = "ABC"
    cfg.holdMs = 20.0
    cfg.forbidTitleSubstrings = []

    let outcome = ArenaRunner(cfg: cfg, governor: gov, clock: clock, focusInspector: focus, eventSink: sink).execute()
    try assertTrue(!outcome.ok, "Focus loss during hold must abort")
    try assertEqual(outcome.stopReason, "focus_loss", "Must detect focus loss mid-hold")
    try assertEqual(outcome.payload["focusLostDuringHoldAtIndex"] as? Int, 0, "Must record hold-time focus loss at index 0")
    // Verify BOTH keyUp AND shiftUp cleanup still executed for 'A', and 'B'/'C' never began
    try assertEqual(sink.postedLog.map { $0.kind }, [.shiftDown, .keyDown, .keyUp, .shiftUp], "Must release held keyUp & shiftUp and stop before 'B'")
    try assertEqual(outcome.payload["postAbortCharKeyDownAttempts"] as? Int, 0, "Zero new keyDown initiated after hold abort")
    try assertEqual(outcome.payload["postAbortCharUpCleanupAttempts"] as? Int, 1, "Hold keyUp cleanup counted post-abort")
    try assertEqual(outcome.payload["postAbortModifierCleanupAttempts"] as? Int, 1, "ShiftUp cleanup counted post-abort")
    try assertEqual(outcome.payload["modifierCleanupPostInvoked"] as? Int, 1, "Structured shiftUp cleanup invoked")
}

@main
struct AuditTestRunner {
    static func main() {
        let suite: [(String, () throws -> Void)] = [
            ("rolling_window_wpm_calculation", testRollingWindowWpmCalculation),
            ("cumulative_vs_rolling_distinction", testCumulativeVsRollingDistinction),
            ("same_window_control_focus_change", testSameWindowControlFocusChange),
            ("app_focus_loss", testAppFocusLoss),
            ("shift_down_followed_by_event_construction_failure", testShiftDownFollowedByConstructionFailure),
            ("cancellation_during_shifted_character", testCancellationDuringShiftedCharacter),
            ("no_events_after_abort", testNoEventsAfterAbort),
            ("no_catchup_burst_after_pause_resume", testNoCatchUpBurstAfterPauseResume),
            ("hard_40_wpm_ceiling_under_jitter", testHard40WpmCeilingUnderJitter),
            ("exact_delivery_and_final_text_equality", testExactDeliveryAndFinalTextEquality),
            ("shift_up_failure_after_completed_shifted_char", testShiftUpFailureAfterCompletedShiftedChar),
            ("shift_up_failure_during_cancellation", testShiftUpFailureDuringCancellation),
            ("repeated_shift_up_cleanup_failure", testRepeatedShiftUpCleanupFailure),
            ("initial_focus_validation_matrix", testInitialFocusValidationMatrix),
            ("focus_loss_during_character_hold", testFocusLossDuringCharacterHold),
        ]

        var passed = 0
        for (name, fn) in suite {
            do {
                try fn()
                print("PASS: \(name)")
                passed += 1
            } catch let e as TestFailure {
                print("FAIL: \(name) -> \(e.message)")
                exit(1)
            } catch {
                print("FAIL: \(name) -> \(error)")
                exit(1)
            }
        }
        print("SUMMARY: \(passed)/\(suite.count) isolated audit tests passed.")
    }
}
