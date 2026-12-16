import test from 'node:test'
import assert from 'node:assert/strict'
import { summarize } from '../src/analytics/summary.ts'
import {
  isSupportedCgEventChar,
  startCgEventTyping,
  validateCgEventText,
  type CgEventMeasurement,
} from '../src/engine/cgevent.ts'
import type { Clock } from '../src/engine/controller.ts'
import { SpeedGovernor, GovernorError, validateGovernorConfig } from '../src/engine/governor.ts'
import { featureFlags } from '../src/settings/config.ts'
import { AdapterError, type Control, type TargetApp } from '../src/modes/external/connection.ts'
import type { Bridge } from '../src/modes/external/macos/bridge.ts'
import { MacCgEventAdapter } from '../src/modes/cgevent/macos/adapter.ts'
import type { Result } from '../src/types/app.ts'

function fakeClock() {
  let time = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  let nextId = 1
  const clock: Clock = {
    now: () => time,
    schedule(fn, ms) {
      const id = nextId++
      timers.set(id, { at: time + Math.max(1, Math.ceil(ms)), fn })
      return () => {
        timers.delete(id)
      }
    },
  }
  async function stepToNext() {
    let bestId = -1
    let bestAt = Infinity
    for (const [id, item] of timers) {
      if (item.at < bestAt) {
        bestAt = item.at
        bestId = id
      }
    }
    if (bestId === -1) return false
    const entry = timers.get(bestId)
    timers.delete(bestId)
    if (!entry) return false
    time = Math.max(time, entry.at)
    entry.fn()
    await new Promise((r) => setTimeout(r, 0))
    return true
  }
  async function flushAll(limit = 500) {
    for (let i = 0; i < limit; i++) {
      if (!(await stepToNext())) break
    }
  }
  return { clock, now: () => time, advanceTimeOnly: (ms: number) => { time += ms }, stepToNext, flushAll }
}

function mockCgBridge(options?: {
  postEventGranted?: boolean
  axGranted?: boolean
  layoutSupported?: boolean
  targets?: TargetApp[]
  onKey?: (char: string, run: string) => Promise<{ dispatched: boolean; verification: 'ax-readback' | 'dispatch-only'; confirmedText?: string }> | { dispatched: boolean; verification: 'ax-readback' | 'dispatch-only'; confirmedText?: string }
  onVerifyFinal?: (expectedText: string, run: string) => { matched: boolean; verification: 'ax-readback' | 'dispatch-only'; observedTail?: string }
}) {
  const postEventGranted = options?.postEventGranted ?? true
  const axGranted = options?.axGranted ?? true
  const layoutSupported = options?.layoutSupported ?? true
  const targets = options?.targets ?? [
    { id: 'local.typex.testpad', name: 'TypeX Test Pad', available: true },
  ]
  const calls: Array<Record<string, unknown>> = []
  const listeners = new Set<(token: string, event: Control) => void>()

  const bridge: Bridge = {
    async call(cmd) {
      calls.push(cmd as Record<string, unknown>)
      if (cmd.op === 'cgeventInspect' || cmd.op === 'cgeventRequestPermission') {
        return {
          postEventGranted,
          granted: axGranted,
          layoutId: layoutSupported ? 'com.apple.keylayout.ABC' : 'com.apple.keylayout.French',
          layoutName: layoutSupported ? 'ABC' : 'French',
          layoutSupported,
          targets,
        }
      }
      if (cmd.op === 'cgeventConnect' || cmd.op === 'armCgEvent' || cmd.op === 'cgeventReleaseModifiers' || cmd.op === 'cgeventDisconnect' || cmd.op === 'pause' || cmd.op === 'resume' || cmd.op === 'cancel') {
        return {}
      }
      if (cmd.op === 'cgeventKey') {
        const res = options?.onKey
          ? await options.onKey(cmd.text, cmd.run)
          : { dispatched: true, verification: 'ax-readback' as const, confirmedText: cmd.text }
        return { ...res, latencyMs: 18 }
      }
      if (cmd.op === 'cgeventVerifyFinal') {
        if (options?.onVerifyFinal) {
          return options.onVerifyFinal(cmd.expectedText, cmd.run)
        }
        return { matched: true, verification: 'ax-readback' as const, observedTail: cmd.expectedText }
      }
      return {}
    },
    listen(handler) {
      listeners.add(handler)
      return () => listeners.delete(handler)
    },
  }

  return {
    bridge,
    calls,
    emit(token: string, event: Control) {
      for (const fn of [...listeners]) fn(token, event)
    },
    activeListeners: () => listeners.size,
  }
}

test('supported character validation accepts US ANSI ASCII and rejects unsupported Unicode upfront', () => {
  const ok = validateCgEventText('Hello, Arena 2026! (a-z_0/9)\n')
  assert.equal(ok.valid, true)
  assert.equal(ok.unsupported.length, 0)
  assert.equal(isSupportedCgEventChar('~'), true)

  const bad = validateCgEventText('café 🚀')
  assert.equal(bad.valid, false)
  assert.deepEqual(
    bad.unsupported.map((u) => ({ index: u.index, char: u.char })),
    [
      { index: 3, char: 'é' },
      { index: 5, char: '🚀' },
    ],
  )
})

test('SpeedGovernor enforces Arena 30 default, escalation auth, 40 ceiling, and 300ms floor', () => {
  const def = validateGovernorConfig({ profile: 'arena' })
  assert.equal(def.requestedWpm, 30)
  assert.equal(def.scheduledIntervalMs, 404)

  assert.throws(
    () => validateGovernorConfig({ profile: 'arena', requestedWpm: 35 }),
    (err: unknown) => err instanceof GovernorError && err.code === 'escalation_unauthorized',
  )
  assert.throws(
    () => validateGovernorConfig({ profile: 'arena', requestedWpm: 41, authorizedEscalationWpm: 41 }),
    (err: unknown) => err instanceof GovernorError && err.code === 'exceeds_ceiling',
  )
  assert.throws(
    () => validateGovernorConfig({ profile: 'arena', requestedWpm: 5 }),
    (err: unknown) => err instanceof GovernorError && err.code === 'invalid_speed',
  )

  const max40 = new SpeedGovernor({
    profile: 'arena',
    requestedWpm: 40,
    authorizedEscalationWpm: 40,
  })
  assert.equal(max40.scheduledIntervalMs, 304)

  // Watchdog aborts on sub-300ms dispatch attempt
  max40.startClock(0)
  max40.authorizeAndRecordDispatch(304)
  assert.throws(
    () => max40.authorizeAndRecordDispatch(450), // 146ms delta < 300ms
    (err: unknown) => err instanceof GovernorError && err.code === 'overspeed',
  )

  // Standard profile permits up to 150 WPM independently of Arena limit
  const std = validateGovernorConfig({ profile: 'standard', requestedWpm: 100 })
  assert.equal(std.requestedWpm, 100)
})

test('startCgEventTyping rejects unsupported chars and never catches up with bursts after pause', async () => {
  assert.throws(
    () =>
      startCgEventTyping(
        'bad café',
        { profile: 'arena', requestedWpm: 30 },
        { sendKey: async () => ({ dispatched: true, verification: 'dispatch-only' }) },
        () => {},
      ),
    /Unsupported character/,
  )

  const { clock, now, advanceTimeOnly, flushAll } = fakeClock()
  const keyDownTimes: number[] = []
  let releaseCalled = 0
  const resultBox: { state: CgEventMeasurement | null } = { state: null }

  const ctrl = startCgEventTyping(
    'Ab c!',
    { profile: 'arena', requestedWpm: 40, authorizedEscalationWpm: 40 },
    {
      async sendKey(ch) {
        keyDownTimes.push(now())
        return { dispatched: true, verification: 'ax-readback', confirmedText: ch, latencyMs: 16 }
      },
      releaseModifiers() {
        releaseCalled++
      },
    },
    (state) => {
      if (state.status === 'completed' || state.status === 'stopped' || state.status === 'failed') {
        resultBox.state = state
      }
    },
    { clock },
  )

  // Dispatch first 2 chars cleanly
  await flushAll(2)
  assert.equal(keyDownTimes.length, 2)
  assert.ok((keyDownTimes[1] ?? 0) - (keyDownTimes[0] ?? 0) >= 304)

  // Pause cleanly, spend 2500ms paused idle, then resume
  ctrl.pause()
  advanceTimeOnly(2500)
  ctrl.resume()
  await flushAll(20)

  assert.equal(resultBox.state?.status, 'completed')
  assert.equal(resultBox.state?.dispatched, 5)
  assert.equal(resultBox.state?.verified, 5)
  assert.equal(releaseCalled, 1)

  // Active intervals between every adjacent char must remain >= 304ms (zero catch-up burst)
  assert.ok((resultBox.state?.governor.minMeasuredIntervalMs ?? 0) >= 300)
  assert.ok((resultBox.state?.governor.maxRollingWpm ?? 999) <= 40)
})

test('MacCgEventAdapter validates layout & permission, drains pause, releases modifiers on focus loss', async () => {
  const badLayout = new MacCgEventAdapter(mockCgBridge({ layoutSupported: false }).bridge)
  await assert.rejects(
    () => badLayout.connect('local.typex.testpad'),
    (err: unknown) => err instanceof AdapterError && err.code === 'unsupported',
  )

  const denied = new MacCgEventAdapter(mockCgBridge({ postEventGranted: false }).bridge)
  await assert.rejects(
    () => denied.connect('local.typex.testpad'),
    (err: unknown) => err instanceof AdapterError && err.code === 'permission',
  )

  let resolveInflight!: (v: { dispatched: boolean; verification: 'ax-readback'; confirmedText: string }) => void
  let callIndex = 0
  const mock = mockCgBridge({
    onKey(ch) {
      callIndex++
      if (callIndex === 1) {
        return new Promise((res) => {
          resolveInflight = res
        })
      }
      return { dispatched: true, verification: 'ax-readback', confirmedText: ch }
    },
  })

  const adapter = new MacCgEventAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const { clock, flushAll } = fakeClock()
  const measBox: { state: CgEventMeasurement | null } = { state: null }
  let controller: ReturnType<typeof startCgEventTyping> | null = null

  await adapter.arm('Abcd', true, { profile: 'arena', requestedWpm: 30 }, (ev) => {
    if (ev === 'begin') {
      controller = startCgEventTyping(
        'Abcd',
        { profile: 'arena', requestedWpm: 30 },
        {
          sendKey: (c, sig) => adapter.sendKey(c, sig),
          releaseModifiers: () => adapter.releaseModifiers(),
          onPause: () => adapter.pause(),
        },
        (m) => {
          measBox.state = m
        },
        { clock },
      )
    } else if (ev === 'focus') {
      controller?.stop()
    }
  })

  const armCall = mock.calls.find((c) => c.op === 'armCgEvent')
  const runToken = String(armCall?.run ?? '')
  assert.ok(runToken)

  mock.emit(runToken, 'begin')
  await flushAll(2) // Key 1 in-flight

  const pausePromise = adapter.pause()
  assert.equal(mock.calls.some((c) => c.op === 'pause'), false)
  resolveInflight({ dispatched: true, verification: 'ax-readback', confirmedText: 'A' })
  await pausePromise
  assert.equal(mock.calls.some((c) => c.op === 'pause'), true)

  // Focus loss ends run and triggers releaseModifiers
  mock.emit(runToken, 'focus')
  assert.equal(measBox.state?.status, 'stopped')
  assert.ok(mock.calls.some((c) => c.op === 'cgeventReleaseModifiers'))
  assert.equal(mock.activeListeners(), 0)
  await adapter.dispose()
})

test('distinguishes dispatch-only vs ax-readback verification and stops cleanly on partial rejection', async () => {
  const { clock, flushAll } = fakeClock()
  const dispBox: { state: CgEventMeasurement | null } = { state: null }

  startCgEventTyping(
    'abc',
    { profile: 'arena', requestedWpm: 30 },
    {
      sendKey: async () => ({ dispatched: true, verification: 'dispatch-only' }),
    },
    (m) => {
      dispBox.state = m
    },
    { clock },
  )
  await flushAll(20)
  assert.equal(dispBox.state?.status, 'completed')
  assert.equal(dispBox.state?.dispatched, 3)
  assert.equal(dispBox.state?.verified, 0)
  assert.equal(dispBox.state?.unverified, 3)
  assert.equal(dispBox.state?.verifiedWpm, null)
  assert.ok((dispBox.state?.dispatchWpm ?? 0) > 25)
  assert.equal(dispBox.state?.verificationMode, 'dispatch-only')

  // Partial failure: 2nd character mismatch / rejection halts cleanly without silent retry
  const clock2 = fakeClock()
  let idx = 0
  const failBox: { state: CgEventMeasurement | null } = { state: null }
  let releaseOnFail = 0
  startCgEventTyping(
    'Abc',
    { profile: 'arena', requestedWpm: 30 },
    {
      sendKey: async (ch) => {
        idx++
        if (idx === 2) return { dispatched: true, verification: 'ax-readback', confirmedText: 'x' }
        return { dispatched: true, verification: 'ax-readback', confirmedText: ch }
      },
      releaseModifiers() {
        releaseOnFail++
      },
    },
    (m) => {
      failBox.state = m
    },
    { clock: clock2.clock },
  )
  await clock2.flushAll(20)
  assert.equal(failBox.state?.status, 'failed')
  assert.equal(failBox.state?.dispatched, 2)
  assert.equal(failBox.state?.verified, 1)
  assert.equal(failBox.state?.rejected, 1)
  assert.equal(releaseOnFail, 1)
})

test('mode analytics stay strictly isolated across existing user modes (native, external, bulk, human, ocr)', () => {
  const item: Result = {
    mode: 'human',
    status: 'completed',
    elapsedMs: 10_000,
    targetWpm: 30,
    total: 25,
    scheduled: 25,
    scheduledWpm: 30,
    delivered: 25,
    correct: 25,
    incorrect: 0,
    accuracy: 100,
    wpm: 30,
    meanLatencyMs: 18,
    maxLatencyMs: 22,
    meanLagMs: null,
    maxLagMs: null,
    delayed: 0,
    missed: 0,
    behind: 0,
    finishedAt: 100,
  }
  assert.equal(summarize([item], 'human').sessions.length, 1)
  assert.equal(summarize([item], 'native').sessions.length, 0)
  assert.equal(summarize([item], 'external').sessions.length, 0)
  assert.equal(summarize([item], 'bulk').sessions.length, 0)
  assert.equal(summarize([item], 'ocr').sessions.length, 0)
})

test('detects unexpected trailing character via verifyFinal even when all 7/7 keystrokes succeeded', async () => {
  const clock = fakeClock()
  const sent: string[] = []
  const box: { state: CgEventMeasurement | null } = { state: null }

  startCgEventTyping(
    'Abc! 12',
    { profile: 'arena', requestedWpm: 40, authorizedEscalationWpm: 40 },
    {
      async sendKey(ch) {
        sent.push(ch)
        return { dispatched: true, verification: 'ax-readback', confirmedText: ch }
      },
      async verifyFinal() {
        // Simulate stray trailing 'x' in destination document after typing finished
        return { matched: false, verification: 'ax-readback', observedTail: 'Abc! 12x' }
      },
    },
    (m) => {
      box.state = m
    },
    { clock: clock.clock },
  )

  await clock.flushAll(40)
  assert.equal(sent.join(''), 'Abc! 12')
  assert.equal(box.state?.status, 'failed')
  assert.equal(box.state?.dispatched, 7)
  assert.equal(box.state?.verified, 7)
  assert.equal(box.state?.rejected, 1)
  assert.match(box.state?.error ?? '', /Final document mismatch.*Abc! 12x/)
})

test('guarantees exact final-document equality and zero extra keystrokes after completion or stop', async () => {
  const mock = mockCgBridge()
  const adapter = new MacCgEventAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const clock = fakeClock()
  const sentChars: string[] = []
  const doneBox: { state: CgEventMeasurement | null } = { state: null }

  await adapter.arm('Abc! 12', true, { profile: 'arena', requestedWpm: 30 }, (ev) => {
    if (ev === 'begin') {
      startCgEventTyping(
        'Abc! 12',
        { profile: 'arena', requestedWpm: 30 },
        {
          sendKey: async (c, sig) => {
            sentChars.push(c)
            return adapter.sendKey(c, sig)
          },
          verifyFinal: (exp, sig) => adapter.verifyFinal(exp, sig),
          releaseModifiers: () => adapter.releaseModifiers(),
        },
        (m) => {
          doneBox.state = m
        },
        { clock: clock.clock },
      )
    }
  })

  const runToken = String(mock.calls.find((c) => c.op === 'armCgEvent')?.run ?? '')
  mock.emit(runToken, 'begin')
  await clock.flushAll(40)

  assert.equal(doneBox.state?.status, 'completed')
  assert.equal(doneBox.state?.total, 7)
  assert.equal(doneBox.state?.dispatched, 7)
  assert.equal(doneBox.state?.verified, 7)
  assert.equal(sentChars.join(''), 'Abc! 12')
  assert.equal(mock.calls.filter((c) => c.op === 'cgeventVerifyFinal').length, 1)

  // Advancing extra timers must dispatch zero additional events after completion
  await clock.flushAll(20)
  assert.equal(sentChars.length, 7)
  await adapter.dispose()
})

test('SpeedGovernor separates genuine 5s rollingWindowWpm from cumulativeDispatchWpm', () => {
  const gov = new SpeedGovernor({
    profile: 'arena',
    requestedWpm: 30,
  })
  gov.startClock(0)
  // First two keys slow (800ms apart -> ~15 WPM cumulative)
  gov.authorizeAndRecordDispatch(800)
  gov.authorizeAndRecordDispatch(1600)
  // Later dispatches run near 30 WPM (~404ms spacing) after 6s window has moved past t=1600ms
  gov.authorizeAndRecordDispatch(7000)
  gov.authorizeAndRecordDispatch(7404)
  gov.authorizeAndRecordDispatch(7808)
  const snap = gov.snapshot(7808)
  assert.ok(snap.cumulativeDispatchWpm !== null && snap.cumulativeDispatchWpm < 12)
  assert.ok(snap.rollingWindowWpm !== null && snap.rollingWindowWpm > 25 && snap.rollingWindowWpm <= 40)
  assert.ok(snap.maxRollingWpm >= (snap.rollingWindowWpm ?? 0))
})

test('MacCgEventAdapter enforces AX permission, returns compatibility matrix, and propagates native telemetry', async () => {
  const axDenied = new MacCgEventAdapter(mockCgBridge({ axGranted: false }).bridge)
  await assert.rejects(
    () => axDenied.connect('local.typex.testpad'),
    (err: unknown) => err instanceof AdapterError && err.code === 'permission',
  )

  let releasedCalls = 0
  const sampleTelemetry = {
    charEventObjectsCreated: 4,
    charEventConstructionFailures: 0,
    charDownPostInvoked: 2,
    charUpPostInvoked: 2,
    modifierDownObjectsCreated: 1,
    modifierDownPostInvoked: 1,
    modifierUpObjectsCreated: 1,
    modifierUpPostInvoked: 1,
    modifierCleanupAttempted: 1,
    modifierCleanupObjectsCreated: 1,
    modifierCleanupConstructionFailures: 0,
    modifierCleanupPostInvoked: 1,
    modifierPossiblyHeldAfterExit: false,
    postAbortCharKeyDownAttempts: 0,
    postAbortCharUpCleanupAttempts: 1,
    postAbortModifierCleanupAttempts: 1,
    postAcknowledgedByTarget: false,
    modifierReleaseAcknowledged: false,
    abortReason: 'focused_control_changed',
  }

  const customBridge: Bridge = {
    async call(cmd) {
      if (cmd.op === 'cgeventInspect') {
        return {
          postEventGranted: true,
          granted: true,
          layoutId: 'com.apple.keylayout.ABC',
          layoutName: 'ABC',
          layoutSupported: true,
          targets: [{ id: 'local.typex.testpad', name: 'TypeX Test Pad', available: true }],
          compatibilityMatrix: [
            {
              id: 'local.typex.testpad',
              name: 'TypeX Test Pad',
              verification: 'ax-readback',
              editabilityCheck: 'AXTextArea + AXValue settable',
              notes: 'Full readback.',
            },
          ],
        }
      }
      if (cmd.op === 'cgeventKey') {
        return {
          dispatched: true,
          verification: 'ax-readback',
          confirmedText: cmd.text,
          latencyMs: 19,
          telemetry: sampleTelemetry,
        }
      }
      if (cmd.op === 'cgeventVerifyFinal') {
        return { matched: true, verification: 'ax-readback', observedTail: 'Ab', telemetry: sampleTelemetry }
      }
      if (cmd.op === 'cgeventReleaseModifiers') {
        releasedCalls++
        return { telemetry: sampleTelemetry }
      }
      if (cmd.op === 'cgeventTelemetry') {
        return { telemetry: sampleTelemetry }
      }
      return {}
    },
    listen: () => () => {},
  }

  const adapter = new MacCgEventAdapter(customBridge)
  const avail = await adapter.initialize()
  assert.equal(avail.compatibilityMatrix?.length, 1)
  await adapter.connect('local.typex.testpad')

  const clock = fakeClock()
  const finalBox: { state: CgEventMeasurement | null } = { state: null }
  startCgEventTyping(
    'Ab',
    { profile: 'arena', requestedWpm: 30 },
    {
      sendKey: async (c) => ({
        dispatched: true,
        verification: 'ax-readback',
        confirmedText: c,
        telemetry: sampleTelemetry,
      }),
      releaseModifiers: () => adapter.releaseModifiers(),
    },
    (m) => {
      finalBox.state = m
    },
    { clock: clock.clock },
  )
  await clock.flushAll(20)
  assert.equal(finalBox.state?.status, 'completed')
  assert.equal(finalBox.state?.telemetry?.charDownPostInvoked, 2)
  assert.equal(finalBox.state?.telemetry?.postAcknowledgedByTarget, false)
  assert.equal(releasedCalls >= 1, true)
  const fetched = await adapter.fetchTelemetry()
  assert.equal(fetched?.abortReason, 'focused_control_changed')
  await adapter.dispose()
})

test('CGEvent engine remains disabled by default (Phase 8 safety) and reconciles delayed commits via verifyFinal', async () => {
  assert.equal(featureFlags.cgeventEngineEnabled, false)

  const clock = fakeClock()
  let idx = 0
  const box: { state: CgEventMeasurement | null } = { state: null }

  startCgEventTyping(
    'Ab',
    { profile: 'arena', requestedWpm: 30 },
    {
      async sendKey(ch) {
        idx++
        if (idx === 1) {
          return { dispatched: true, verification: 'dispatch-only' }
        }
        return { dispatched: true, verification: 'ax-readback', confirmedText: ch }
      },
      async verifyFinal() {
        return { matched: true, verification: 'ax-readback', observedTail: 'Ab' }
      },
    },
    (m) => {
      box.state = m
    },
    { clock: clock.clock },
  )

  await clock.flushAll(20)
  assert.equal(box.state?.status, 'completed')
  assert.equal(box.state?.verified, 2)
  assert.equal(box.state?.unverified, 0)
  assert.equal(box.state?.verificationMode, 'ax-readback')
  assert.ok((box.state?.verifiedWpm ?? 0) > 25)
})

test('desynchronization recovery halts forward dispatch, recovers substitution/missing/extra, and separates accuracy & WPM', async () => {
  const { clock, advanceTimeOnly, flushAll } = fakeClock()
  const events: string[] = []
  let buffer = ''
  let substitutedSecondChar = true
  let droppedFourthChar = true
  let extraFifthChar = true
  const box: { state: CgEventMeasurement | null } = { state: null }

  startCgEventTyping(
    'abcde',
    { profile: 'arena', requestedWpm: 30 },
    {
      async sendKey(ch) {
        events.push(`send:${ch}`)
        if (ch === 'b' && substitutedSecondChar) {
          substitutedSecondChar = false
          buffer += 'x'
          return {
            dispatched: true,
            verification: 'ax-readback',
            confirmedText: 'x',
            syncState: 'MISMATCH_DETECTED',
            observedText: buffer,
            mismatchKind: 'substitution',
            mismatchPosition: 1,
          }
        }
        if (ch === 'd' && droppedFourthChar) {
          droppedFourthChar = false
          return {
            dispatched: true,
            verification: 'ax-readback',
            confirmedText: undefined,
            syncState: 'MISMATCH_DETECTED',
            observedText: buffer,
            mismatchKind: 'missing_character',
            mismatchPosition: 3,
          }
        }
        if (ch === 'e' && extraFifthChar) {
          extraFifthChar = false
          buffer += 'ez'
          return {
            dispatched: true,
            verification: 'ax-readback',
            confirmedText: 'ez',
            syncState: 'MISMATCH_DETECTED',
            observedText: buffer,
            mismatchKind: 'extra_character',
            mismatchPosition: 5,
          }
        }
        buffer += ch
        return {
          dispatched: true,
          verification: 'ax-readback',
          confirmedText: ch,
          syncState: 'SYNCHRONIZED',
          observedText: buffer,
        }
      },
      async recoverMismatch(expectedText) {
        events.push(`recover:${expectedText}`)
        advanceTimeOnly(500) // Simulated Backspace + retype recovery duration
        buffer = expectedText
        return {
          recovered: true,
          syncState: 'SYNCHRONIZED',
          correctionsAttempted: 1,
          correctionsVerified: 1,
          observedText: buffer,
          recoveryDurationMs: 500,
        }
      },
      async verifyFinal(expectedText) {
        return {
          matched: buffer === expectedText,
          verification: 'ax-readback',
          observedTail: buffer,
        }
      },
    },
    (m) => {
      box.state = m
    },
    { clock },
  )

  await flushAll(60)
  // Verify exact synchronized order: zero subsequent sendKey fired before recover restored sync
  assert.deepEqual(events, [
    'send:a',
    'send:b',
    'recover:ab',
    'send:c',
    'send:d',
    'recover:abcd',
    'send:e',
    'recover:abcde',
  ])
  assert.equal(box.state?.status, 'completed')
  assert.equal(box.state?.syncState, 'SYNCHRONIZED')
  assert.equal(box.state?.observedText, 'abcde')
  assert.equal(box.state?.verified, 5)
  // Phase 5 independent accuracy checks: 2/5 passed on first attempt (40%), 3 accidental mismatches fixed -> 100% final accuracy!
  assert.equal(box.state?.accuracyStats.firstAttemptAccuracy, 40)
  assert.equal(box.state?.accuracyStats.accidentalMismatches, 3)
  assert.equal(box.state?.accuracyStats.correctionsAttempted, 3)
  assert.equal(box.state?.accuracyStats.correctionsVerified, 3)
  assert.equal(box.state?.accuracyStats.unresolvedErrors, 0)
  assert.equal(box.state?.accuracyStats.finalTextAccuracy, 100)
  // Phase 6 independent WPM & time separation: typingMs excludes 1500ms recovery overhead
  assert.equal(box.state?.recoveryMs, 1500)
  assert.ok((box.state?.typingMs ?? 0) > 0 && (box.state?.elapsedMs ?? 0) === (box.state?.typingMs ?? 0) + 1500)
  assert.ok((box.state?.dispatchWpm ?? 0) > (box.state?.finalAcceptedWpm ?? 0))
})

test('recovery failure aborts safely without firing remaining chars and uses alignment for accuracy', async () => {
  const { clock, advanceTimeOnly, flushAll } = fakeClock()
  const sent: string[] = []
  const box: { state: CgEventMeasurement | null } = { state: null }

  startCgEventTyping(
    'abcdef',
    { profile: 'arena', requestedWpm: 30 },
    {
      async sendKey(ch) {
        sent.push(ch)
        if (ch === 'b') {
          return {
            dispatched: true,
            verification: 'ax-readback',
            confirmedText: 'x',
            syncState: 'MISMATCH_DETECTED',
            observedText: 'ax',
            mismatchKind: 'substitution',
            mismatchPosition: 1,
          }
        }
        return { dispatched: true, verification: 'ax-readback', confirmedText: ch, syncState: 'SYNCHRONIZED' }
      },
      async recoverMismatch() {
        advanceTimeOnly(400)
        return {
          recovered: false,
          syncState: 'ABORTED',
          correctionsAttempted: 1,
          correctionsVerified: 0,
          observedText: 'ax',
          recoveryDurationMs: 400,
          abortReason: 'stale_readback_unresponsive',
        }
      },
    },
    (m) => {
      box.state = m
    },
    { clock },
  )

  await flushAll(30)
  // Never typed c, d, e, f after recovery failure!
  assert.deepEqual(sent, ['a', 'b'])
  assert.equal(box.state?.status, 'failed')
  assert.equal(box.state?.syncState, 'ABORTED')
  assert.equal(box.state?.abortReason, 'stale_readback_unresponsive')
  assert.equal(box.state?.accuracyStats.unresolvedErrors, 1)
  assert.equal(box.state?.finalAcceptedWpm, null)
  assert.equal(box.state?.verified, 1)
})

import { MacAdapter } from '../src/modes/external/macos/adapter.ts'
import { MacBulkAdapter } from '../src/modes/bulk/macos/adapter.ts'
import { MacHumanAdapter } from '../src/modes/human/macos/adapter.ts'
import { MacLiveOcrAdapter } from '../src/modes/ocr/macos/adapter.ts'
import { SharedKeyboardTransport } from '../src/modes/shared/keyboardTransport.ts'
import { calculateNetWpm, calculateRawWpm } from '../src/engine/metrics.ts'

function mockUnifiedBridge(options: {
  axGranted?: boolean
  postEventGranted?: boolean
  layoutSupported?: boolean
  onCommand?: (cmd: { op: string; [k: string]: unknown }) => Record<string, unknown> | Promise<Record<string, unknown>>
} = {}) {
  const calls: Array<{ op: string; [k: string]: unknown }> = []
  const listeners = new Set<(token: string, ev: Control) => void>()
  const targets: TargetApp[] = [
    { id: 'local.typex.testpad', name: 'TypeX Test Pad', available: true, supportsCorrection: true },
    { id: 'com.google.Chrome', name: 'Google Chrome', available: true, supportsCorrection: false },
    { id: 'com.operasoftware.OperaGX', name: 'Opera GX', available: true, supportsCorrection: false },
  ]
  const bridge: Bridge = {
    async call(cmd) {
      calls.push(cmd as unknown as { op: string; [k: string]: unknown })
      if (options.onCommand) {
        const extra = await options.onCommand(cmd as unknown as { op: string; [k: string]: unknown })
        if (Object.keys(extra).length > 0) return extra
      }
      if (cmd.op === 'inspect' || cmd.op === 'requestPermission' || cmd.op === 'ocrStatus') {
        return {
          granted: options.axGranted ?? true,
          postEventGranted: options.postEventGranted ?? true,
          screenPermission: true,
          layoutId: 'com.apple.keylayout.ABC',
          layoutName: 'ABC',
          layoutSupported: options.layoutSupported ?? true,
          targets,
        }
      }
      if (cmd.op === 'arm' || cmd.op === 'armBulk' || cmd.op === 'armHuman' || cmd.op === 'armLiveOcr' || cmd.op === 'connect' || cmd.op === 'pause' || cmd.op === 'resume' || cmd.op === 'cancel' || cmd.op === 'disconnect') {
        return {}
      }
      if (cmd.op === 'write' || cmd.op === 'humanInsert') {
        return { confirmed: (cmd as { text: string }).text }
      }
      if (cmd.op === 'humanDelete') {
        return { deletedChars: (cmd as { countScalars: number }).countScalars }
      }
      if (cmd.op === 'humanVerify') {
        return { confirmed: (cmd as { expectedTail: string }).expectedTail }
      }
      if (cmd.op === 'bulkSingle') {
        return { confirmedChars: Array.from((cmd as { text: string }).text).length, insertionMs: 12, verificationMs: 2 }
      }
      if (cmd.op === 'bulkChunk') {
        return { confirmedChars: Array.from((cmd as { text: string }).text).length, insertionMs: 6 }
      }
      if (cmd.op === 'bulkVerify') {
        return { verifiedChars: 10, verificationMs: 2 }
      }
      if (cmd.op === 'liveOcrAuthorizeSegment') {
        return { authorized: true, chars: Array.from((cmd as { text: string }).text).length }
      }
      if (cmd.op === 'liveOcrCommitSegment') {
        return { committed: true }
      }
      return {}
    },
    listen(handler) {
      listeners.add(handler)
      return () => {
        listeners.delete(handler)
      }
    },
  }
  return {
    bridge,
    calls,
    emit(token: string, ev: Control) {
      for (const l of listeners) l(token, ev)
    },
    activeListeners: () => listeners.size,
  }
}

test('SharedKeyboardTransport routes External Paced, External Bulk, Human, and Live OCR through CGEvent transport with fail-closed checks', async () => {
  // Feature flag remains false by default and fail-closed enforcement blocks cgevent when enforced
  assert.equal(featureFlags.cgeventEngineEnabled, false)
  assert.throws(
    () => new SharedKeyboardTransport({ transport: 'cgevent', enforceFeatureFlag: true }),
    (err: unknown) => err instanceof AdapterError && err.code === 'unauthorized',
  )

  // Fail closed when PostEvent denied or layout unsupported
  const postDenied = new MacAdapter(mockUnifiedBridge({ postEventGranted: false }).bridge, 'cgevent')
  await assert.rejects(
    () => postDenied.connect('com.google.Chrome'),
    (err: unknown) => err instanceof AdapterError && err.code === 'permission',
  )
  const badLayout = new MacAdapter(mockUnifiedBridge({ layoutSupported: false }).bridge, 'cgevent')
  await assert.rejects(
    () => badLayout.connect('com.operasoftware.OperaGX'),
    (err: unknown) => err instanceof AdapterError && err.code === 'unsupported',
  )

  // External Paced through shared CGEvent transport preserves transport='cgevent' and non-ASCII rejection
  const extMock = mockUnifiedBridge()
  const ext = new MacAdapter(extMock.bridge, 'cgevent')
  const chromeTarget = await ext.connect('com.google.Chrome')
  assert.equal(chromeTarget.supportsCorrection, true)
  await assert.rejects(
    () => ext.arm('café', true, () => {}),
    (err: unknown) => err instanceof AdapterError && err.code === 'unsupported',
  )
  await ext.arm('Hello', true, () => {})
  const armExt = extMock.calls.find((c) => c.op === 'arm')
  assert.equal(armExt?.transport, 'cgevent')
  extMock.emit(String(armExt?.run), 'begin')
  const receipt = await ext.deliverText('Hello', new AbortController().signal)
  assert.equal(receipt.confirmed, 'Hello')
  assert.equal(ext.getDeliveryStatus().method, 'keyboard-events')
  await ext.dispose()
  assert.equal(extMock.activeListeners(), 0)

  // External Bulk uses shared CGEvent transport without bypassing verification
  const bulkMock = mockUnifiedBridge()
  const bulk = new MacBulkAdapter(bulkMock.bridge, 'cgevent')
  await bulk.connect('com.operasoftware.OperaGX')
  await bulk.arm('abc 123', true, () => {})
  const armBulk = bulkMock.calls.find((c) => c.op === 'armBulk')
  assert.equal(armBulk?.transport, 'cgevent')
  bulkMock.emit(String(armBulk?.run), 'begin')
  const bulkRes = await bulk.insertSingle('abc 123', new AbortController().signal)
  assert.equal(bulkRes.confirmedChars, 7)
  await bulk.dispose()

  // Human Mode supports Chrome/Opera GX corrections when transport is 'cgevent'
  const humanMock = mockUnifiedBridge()
  const human = new MacHumanAdapter(humanMock.bridge, 'cgevent')
  const opera = await human.connect('com.operasoftware.OperaGX')
  assert.equal(opera.supportsCorrection, true)
  await human.arm('Hi!', true, true, () => {})
  const armHuman = humanMock.calls.find((c) => c.op === 'armHuman')
  assert.equal(armHuman?.transport, 'cgevent')
  humanMock.emit(String(armHuman?.run), 'begin')
  assert.equal(await human.insertText('H', new AbortController().signal), 'H')
  assert.equal(await human.deleteBack(1, 'H', new AbortController().signal), 1)
  assert.equal(await human.verifyFinal('Hi!', new AbortController().signal), 'Hi!')
  await human.dispose()

  // Live OCR routes novel segment authorization & typing through shared CGEvent transport
  const ocrMock = mockUnifiedBridge()
  const ocr = new MacLiveOcrAdapter(ocrMock.bridge, 'cgevent')
  const av = await ocr.initialize()
  assert.equal(av.targets.find((t) => t.id === 'com.google.Chrome')?.supportsCorrection, true)
  await ocr.connectTarget('com.google.Chrome')
  await ocr.armDelivery(true, 'human', true, () => {})
  const armOcr = ocrMock.calls.find((c) => c.op === 'armLiveOcr')
  assert.equal(armOcr?.transport, 'cgevent')
  ocrMock.emit(String(armOcr?.run), 'begin')
  await ocr.authorizeSegment('ocr line')
  assert.equal(await ocr.humanInsert('o', new AbortController().signal), 'o')
  await ocr.commitSegment()
  await ocr.dispose()
})

test('Raw WPM counts verified entered characters including corrections while Net WPM counts accepted final output', () => {
  // Pure typing of 50 correct chars in 60s -> Raw WPM = 10, Net WPM = 10
  assert.equal(calculateRawWpm(50, 60_000), 10)
  assert.equal(calculateNetWpm(50, 60_000), 10)
  // With 10 extra corrected characters entered (60 total verified chars entered) yielding 50 accepted final chars in 60s:
  assert.equal(calculateRawWpm(60, 60_000), 12)
  assert.equal(calculateNetWpm(50, 60_000), 10)
})
