import test from 'node:test'
import assert from 'node:assert/strict'
import { summarize } from '../src/analytics/summary.ts'
import type { Clock } from '../src/engine/controller.ts'
import { DeliveryLedger } from '../src/engine/ocr/ledger.ts'
import { NoveltyEngine } from '../src/engine/ocr/novelty.ts'
import { reconstructReadingOrder } from '../src/engine/ocr/readingOrder.ts'
import { LiveOcrQueueRunner } from '../src/engine/ocr/runner.ts'
import type { LiveOcrTypingSettings, RawOcrObservation } from '../src/engine/ocr/types.ts'
import { AdapterError, type Control } from '../src/modes/external/connection.ts'
import type { Bridge } from '../src/modes/external/macos/bridge.ts'
import { MacLiveOcrAdapter } from '../src/modes/ocr/macos/adapter.ts'
import type { Result } from '../src/types/app.ts'

let obsCounter = 1
function obs(
  text: string,
  x: number,
  y: number,
  width = 0.4,
  height = 0.03,
  confidence = 0.96,
  frameSeq = 1,
): RawOcrObservation {
  return {
    id: `obs-${obsCounter++}`,
    frameSeq,
    timestampMs: frameSeq * 300,
    text,
    bbox: { x, y, width, height },
    confidence,
    sourceId: 'test-region',
  }
}

function makeFrame(
  lines: Array<{ text: string; y: number; conf?: number; x?: number; w?: number; h?: number }>,
  frameSeq: number,
) {
  return reconstructReadingOrder(
    lines.map((l) => obs(l.text, l.x ?? 0.05, l.y, l.w ?? 0.7, l.h ?? 0.03, l.conf ?? 0.95, frameSeq)),
    { frameSeq, timestampMs: frameSeq * 300, sourceId: 'test-region' },
  )
}

function fakeClock(): { clock: Clock; flushAll: (maxSteps?: number) => Promise<void> } {
  let time = 0
  const timers = new Map<number, { fireAt: number; fn: () => void }>()
  let nextId = 1
  const clock: Clock = {
    now: () => time,
    schedule(fn, ms) {
      const id = nextId++
      timers.set(id, { fireAt: time + Math.max(1, Math.ceil(ms)), fn })
      return () => {
        timers.delete(id)
      }
    },
  }
  async function flushAll(maxSteps = 500) {
    for (let i = 0; i < maxSteps && timers.size > 0; i++) {
      let earliestId = -1
      let earliestAt = Infinity
      for (const [id, entry] of timers) {
        if (entry.fireAt < earliestAt) {
          earliestAt = entry.fireAt
          earliestId = id
        }
      }
      if (earliestId === -1) break
      const item = timers.get(earliestId)
      timers.delete(earliestId)
      if (!item) continue
      time = Math.max(time, item.fireAt)
      item.fn()
      await new Promise((r) => setTimeout(r, 0))
    }
  }
  return { clock, flushAll }
}

function mockOcrBridge(options?: {
  onWrite?: (text: string) => Promise<string> | string
  supportsCorrection?: boolean
}) {
  const listeners = new Set<(token: string, event: Control) => void>()
  let documentText = ''
  const writtenChunks: string[] = []

  const bridge: Bridge = {
    async call(cmd) {
      if (cmd.op === 'ocrStatus') {
        return {
          screenPermission: true,
          granted: true,
          targets: [
            {
              id: 'local.typex.testpad',
              name: 'TypeX Test Pad',
              available: true,
              supportsCorrection: options?.supportsCorrection ?? true,
            },
          ],
        }
      }
      if (cmd.op === 'connect' || cmd.op === 'armLiveOcr' || cmd.op === 'liveOcrAuthorizeSegment' || cmd.op === 'liveOcrCommitSegment' || cmd.op === 'pause' || cmd.op === 'resume' || cmd.op === 'cancel' || cmd.op === 'disconnect') {
        return { authorized: true, committed: true }
      }
      if (cmd.op === 'write' || cmd.op === 'humanInsert') {
        const confirmed = options?.onWrite ? await options.onWrite(cmd.text) : cmd.text
        documentText += confirmed
        writtenChunks.push(confirmed)
        return { confirmed }
      }
      if (cmd.op === 'humanVerify') {
        return { confirmed: cmd.expectedTail }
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
    emit(token: string, event: Control) {
      for (const fn of [...listeners]) fn(token, event)
    },
    getDocumentText: () => documentText,
    writtenChunks,
    getActiveTokens: () => listeners.size,
  }
}

test('reading order reconstructs same-line tokens, paragraphs, and multi-column layouts independently', () => {
  const mixed = [
    // Right column out of order
    obs('Right two', 0.56, 0.2, 0.3, 0.03),
    obs('Right one', 0.56, 0.1, 0.3, 0.03),
    // Left column split across two fragments on line 1 + paragraph break before line 3
    obs('world!', 0.19, 0.102, 0.12, 0.03),
    obs('Hello', 0.05, 0.1, 0.12, 0.03),
    obs('Left second', 0.05, 0.15, 0.25, 0.03),
    obs('Left next para', 0.05, 0.28, 0.25, 0.03),
  ]

  const ordered = reconstructReadingOrder(mixed, { frameSeq: 1, timestampMs: 100, sourceId: 'col' })
  assert.equal(ordered.columnsDetected, 2)
  assert.deepEqual(
    ordered.lines.map((l) => l.rawText),
    ['Hello world!', 'Left second', 'Left next para', 'Right one', 'Right two'],
  )
  assert.equal(ordered.fullText, 'Hello world!\nLeft second\n\nLeft next para\n\nRight one\n\nRight two'.replace('Right one\n\nRight two', 'Right one\nRight two'))
})

test('novelty engine: static repeated frames, appended end text, and scroll overlap example', () => {
  const engine = new NoveltyEngine({ minConfidence: 0.55 })

  // Prompt Phase 4 required example:
  const b1 = engine.processFrame(makeFrame([{ text: 'The quick brown fox', y: 0.2 }], 1))
  assert.equal(b1.newSegments.map((s) => s.text).join(''), 'The quick brown fox')

  const b2 = engine.processFrame(makeFrame([{ text: 'The quick brown fox jumps', y: 0.2 }], 2))
  assert.equal(b2.newSegments.map((s) => s.text).join(''), ' jumps')

  const b3 = engine.processFrame(makeFrame([{ text: 'The quick brown fox jumps', y: 0.2 }], 3))
  assert.equal(b3.newSegments.length, 0)
  assert.equal(b3.duplicatesPrevented, 1)

  const b4 = engine.processFrame(makeFrame([{ text: 'brown fox jumps over the dog', y: 0.2 }], 4))
  assert.equal(b4.newSegments.map((s) => s.text).join(''), ' over the dog')

  const b5 = engine.processFrame(makeFrame([{ text: 'The quick brown fox jumps', y: 0.2 }], 5))
  assert.equal(b5.newSegments.length, 0)
})

test('novelty engine: vertical scroll down then scrolling back up never re-queues', () => {
  const engine = new NoveltyEngine({ minConfidence: 0.55 })

  const f1 = engine.processFrame(
    makeFrame(
      [
        { text: 'Line 1 alpha', y: 0.1 },
        { text: 'Line 2 beta', y: 0.2 },
        { text: 'Line 3 gamma', y: 0.3 },
      ],
      1,
    ),
  )
  assert.equal(f1.newSegments.map((s) => s.text).join(''), 'Line 1 alpha\nLine 2 beta\nLine 3 gamma')

  // Scrolled down: Line 1 scrolled off top, Line 2 & 3 moved upward, Line 4 appeared
  const f2 = engine.processFrame(
    makeFrame(
      [
        { text: 'Line 2 beta', y: 0.1 },
        { text: 'Line 3 gamma', y: 0.2 },
        { text: 'Line 4 delta', y: 0.3 },
      ],
      2,
    ),
  )
  assert.equal(f2.newSegments.map((s) => s.text).join(''), '\nLine 4 delta')

  // Scrolled back up to Line 1..3
  const f3 = engine.processFrame(
    makeFrame(
      [
        { text: 'Line 1 alpha', y: 0.1 },
        { text: 'Line 2 beta', y: 0.2 },
        { text: 'Line 3 gamma', y: 0.3 },
      ],
      3,
    ),
  )
  assert.equal(f3.newSegments.length, 0)
  assert.equal(f3.heldSegments.length, 0)
  assert.equal(f3.duplicatesPrevented, 3)
})

test('novelty engine: partially overlapping paragraph continuation queues only new suffix', () => {
  const engine = new NoveltyEngine({ minConfidence: 0.55 })
  const f1 = engine.processFrame(
    makeFrame([{ text: 'Opening statement. Continuing the long explanation', y: 0.8 }], 1),
  )
  assert.equal(f1.newSegments.length, 1)

  const f2 = engine.processFrame(
    makeFrame(
      [
        { text: 'the long explanation finishes right here.', y: 0.15 },
        { text: 'Next paragraph starts.', y: 0.25 },
      ],
      2,
    ),
  )
  assert.equal(
    f2.newSegments.map((s) => s.text).join(''),
    ' finishes right here.\nNext paragraph starts.',
  )
})

test('novelty engine: repeated identical sentences in different locations queue only when genuinely new', () => {
  const engine = new NoveltyEngine({ minConfidence: 0.55 })

  const f1 = engine.processFrame(
    makeFrame(
      [
        { text: 'Step 1 prepare input', y: 0.1 },
        { text: 'Status: verified OK.', y: 0.2 },
      ],
      1,
    ),
  )
  assert.equal(f1.newSegments.length, 2)

  // Scrolled: "Status: verified OK." moved up, followed by Step 2 and ANOTHER "Status: verified OK."
  const f2 = engine.processFrame(
    makeFrame(
      [
        { text: 'Status: verified OK.', y: 0.1 },
        { text: 'Step 2 run check', y: 0.2 },
        { text: 'Status: verified OK.', y: 0.3 },
      ],
      2,
    ),
  )
  assert.deepEqual(
    f2.newSegments.map((s) => s.text),
    ['\nStep 2 run check', '\nStatus: verified OK.'],
  )

  // Repeated static frame of the second window emits nothing
  const f3 = engine.processFrame(
    makeFrame(
      [
        { text: 'Status: verified OK.', y: 0.1 },
        { text: 'Step 2 run check', y: 0.2 },
        { text: 'Status: verified OK.', y: 0.3 },
      ],
      3,
    ),
  )
  assert.equal(f3.newSegments.length, 0)
  assert.equal(f3.duplicatesPrevented, 3)
})

test('novelty engine: confidence fluctuations & in-place edits are held instead of mis-queued', () => {
  const engine = new NoveltyEngine({ minConfidence: 0.6 })

  const f1 = engine.processFrame(
    makeFrame(
      [
        { text: 'The brown cat slept.', y: 0.1, conf: 0.95 },
        { text: 'Second stable line.', y: 0.2, conf: 0.95 },
      ],
      1,
    ),
  )
  assert.equal(f1.newSegments.length, 2)

  // Already-seen line dips in confidence -> recognized as already_seen, NOT spammed as held
  const f2 = engine.processFrame(
    makeFrame(
      [
        { text: 'The brown cat slept.', y: 0.1, conf: 0.4 },
        { text: 'Second stable line.', y: 0.2, conf: 0.95 },
      ],
      2,
    ),
  )
  assert.equal(f2.newSegments.length, 0)
  assert.equal(f2.heldSegments.length, 0)

  // First sentence edited in place while second anchor remains -> held for review as edited_in_place
  const f3 = engine.processFrame(
    makeFrame(
      [
        { text: 'The black cat slept.', y: 0.1, conf: 0.95 },
        { text: 'Second stable line.', y: 0.2, conf: 0.95 },
      ],
      3,
    ),
  )
  assert.equal(f3.newSegments.length, 0)
  assert.equal(f3.heldSegments.length, 1)
  assert.equal(f3.heldSegments[0]?.classification, 'edited_in_place')

  // Brand-new blurry low-confidence line at bottom -> held as ambiguous_low_confidence
  const f4 = engine.processFrame(
    makeFrame(
      [
        { text: 'The brown cat slept.', y: 0.1, conf: 0.95 },
        { text: 'Second stable line.', y: 0.2, conf: 0.95 },
        { text: 'Blurry unreadable fragment', y: 0.3, conf: 0.35 },
      ],
      4,
    ),
  )
  assert.equal(f4.newSegments.length, 0)
  assert.equal(f4.heldSegments.length, 1)
  assert.equal(f4.heldSegments[0]?.classification, 'ambiguous_low_confidence')

  // Later frame recovers crisp confidence on line 3 -> now queued once!
  const f5 = engine.processFrame(
    makeFrame(
      [
        { text: 'The brown cat slept.', y: 0.1, conf: 0.95 },
        { text: 'Second stable line.', y: 0.2, conf: 0.95 },
        { text: 'Crisp readable continuation.', y: 0.3, conf: 0.94 },
      ],
      5,
    ),
  )
  assert.equal(f5.newSegments.length, 1)
  assert.equal(f5.newSegments[0]?.text, '\nCrisp readable continuation.')
})

test('novelty engine: text disappearing and reappearing does not duplicate', () => {
  const engine = new NoveltyEngine({ minConfidence: 0.55 })

  const f1 = engine.processFrame(
    makeFrame(
      [
        { text: 'Alpha header', y: 0.1 },
        { text: 'Middle covered soon', y: 0.2 },
        { text: 'Omega footer', y: 0.3 },
      ],
      1,
    ),
  )
  assert.equal(f1.newSegments.length, 3)

  // Empty frame / occlusion hides everything
  const f2 = engine.processFrame(makeFrame([], 2))
  assert.equal(f2.newSegments.length, 0)

  // All 3 lines reappear
  const f3 = engine.processFrame(
    makeFrame(
      [
        { text: 'Alpha header', y: 0.1 },
        { text: 'Middle covered soon', y: 0.2 },
        { text: 'Omega footer', y: 0.3 },
      ],
      3,
    ),
  )
  assert.equal(f3.newSegments.length, 0)
  assert.equal(f3.duplicatesPrevented, 3)
})

test('delivery ledger prevents duplicate enqueues and reconciles partial delivery safely', () => {
  const ledger = new DeliveryLedger()
  const first = ledger.enqueue({
    text: 'Hello world!',
    observationIds: ['obs-1'],
    confidence: 0.95,
    readingOrderPosition: 0,
    detectedAtMs: 100,
    classification: 'newly_appended',
  })
  assert.ok(first)
  // Duplicate observation+text is rejected
  const dup = ledger.enqueue({
    text: 'Hello world!',
    observationIds: ['obs-1'],
    confidence: 0.95,
    readingOrderPosition: 0,
    detectedAtMs: 100,
    classification: 'newly_appended',
  })
  assert.equal(dup, null)
  assert.equal(ledger.getCounters().duplicatesPrevented, 1)

  ledger.markDelivering(first.id, 150)
  // Partial insertion verified 6 chars ("Hello ") before focus loss
  const remainder = ledger.markPartialFailure(first.id, 6, 'Focus lost mid-write', true)
  assert.equal(remainder.state, 'UNCERTAIN')
  assert.equal(remainder.rawText, 'world!')

  const all = ledger.getSegments()
  assert.equal(all.length, 2)
  assert.equal(all[0]?.state, 'VERIFIED')
  assert.equal(all[0]?.rawText, 'Hello ')
  assert.equal(all[1]?.state, 'UNCERTAIN')
  assert.equal(all[1]?.rawText, 'world!')

  // Manual user approval queues ONLY the remaining unconfirmed suffix, never retyping "Hello "
  const requeued = ledger.reconcile(remainder.id, 'requeue')
  assert.equal(requeued.state, 'QUEUED')
  assert.equal(requeued.rawText, 'world!')
})

test('queue runner drains ordered backlog through External Paced scheduler, handles pause/resume & focus loss', async () => {
  const ledger = new DeliveryLedger()
  const { clock, flushAll } = fakeClock()
  let written = ''
  let writeCount = 0

  const settings: LiveOcrTypingSettings = {
    typingMode: 'external',
    targetWpm: 300,
    consistency: 'medium',
    accuracy: {
      targetAccuracy: 100,
      correctionEnabled: false,
      correctionProbability: 0.85,
      correctionDelayMs: 180,
    },
  }

  const snapshots: number[] = []
  const runner = new LiveOcrQueueRunner(
    ledger,
    {
      authorizeSegment: async () => {},
      commitSegment: async () => {},
      deliverPaced: async (chunk) => {
        writeCount++
        written += chunk
        return chunk
      },
      humanInsert: async (t) => t,
      humanDeleteBack: async (c) => c,
      humanVerifyFinal: async (t) => t,
      getClock: () => clock,
    },
    () => settings,
    (snap) => snapshots.push(snap.verifiedChars),
  )

  ledger.enqueue({
    text: 'First ',
    observationIds: ['o1'],
    confidence: 0.99,
    readingOrderPosition: 0,
    detectedAtMs: 10,
    classification: 'newly_appended',
  })
  ledger.enqueue({
    text: 'Second',
    observationIds: ['o2'],
    confidence: 0.99,
    readingOrderPosition: 1,
    detectedAtMs: 20,
    classification: 'newly_appended',
  })

  runner.begin()
  // Pause midway while queue still has backlog, confirm pause holds backlog cleanly
  await new Promise((r) => setTimeout(r, 0))
  runner.pause()
  await flushAll(5)
  assert.equal(runner.getPhase(), 'paused')
  const queuedWhilePaused = ledger.getQueuedSegments().length
  assert.ok(queuedWhilePaused >= 1)

  runner.resume()
  await flushAll(100)

  assert.equal(written, 'First Second')
  assert.equal(ledger.getCounters().verifiedCount, 2)
  assert.equal(ledger.getCounters().queueDepth, 0)
  assert.ok(writeCount >= 2)
  assert.equal(snapshots[snapshots.length - 1], 12)
})

test('MacLiveOcrAdapter propagates focus loss and stops queued delivery safely without retyping verified text', async () => {
  const sentTokens: string[] = []
  const mock = mockOcrBridge()
  const origCall = mock.bridge.call.bind(mock.bridge)
  mock.bridge.call = async (cmd) => {
    if ('run' in cmd && typeof cmd.run === 'string') sentTokens.push(cmd.run)
    return origCall(cmd)
  }
  const adapter = new MacLiveOcrAdapter(mock.bridge)
  await adapter.connectTarget('local.typex.testpad')

  const ledger = new DeliveryLedger()
  const engine = new NoveltyEngine()
  const batch = engine.processFrame(makeFrame([{ text: 'Hello OCR target', y: 0.1 }], 1))
  ledger.recordBatch(batch)

  const settings: LiveOcrTypingSettings = {
    typingMode: 'external',
    targetWpm: 600,
    consistency: 'high',
    accuracy: {
      targetAccuracy: 100,
      correctionEnabled: false,
      correctionProbability: 0.85,
      correctionDelayMs: 180,
    },
  }

  const { clock, flushAll } = fakeClock()
  const runner = new LiveOcrQueueRunner(
    ledger,
    {
      authorizeSegment: (text) => adapter.authorizeSegment(text),
      commitSegment: () => adapter.commitSegment(),
      deliverPaced: (chunk, signal) => adapter.deliverPaced(chunk, signal),
      humanInsert: (text, signal) => adapter.humanInsert(text, signal),
      humanDeleteBack: (c, s, sig) => adapter.humanDeleteBack(c, s, sig),
      humanVerifyFinal: (t, sig) => adapter.humanVerifyFinal(t, sig),
      getClock: () => clock,
      pauseHost: () => adapter.pauseDelivery(),
    },
    () => settings,
    () => {},
  )

  await adapter.armDelivery(true, 'external', false, (ev) => {
    if (ev === 'begin') runner.begin()
    else if (ev === 'focus') runner.fail('Focus lost.')
  })

  const runToken = sentTokens[0]
  assert.ok(runToken)
  mock.emit(runToken, 'begin')
  await new Promise((r) => setTimeout(r, 0))
  await flushAll(6)

  const partialWritten = mock.getDocumentText()
  assert.ok(partialWritten.length > 0 && partialWritten.length < 'Hello OCR target'.length)

  mock.emit(runToken, 'focus')
  await flushAll(10)

  assert.equal(runner.getPhase(), 'failed')
  assert.equal(mock.getDocumentText(), partialWritten)
  const segs = ledger.getSegments()
  assert.equal(segs.length, 2)
  assert.equal(segs[0]?.state, 'VERIFIED')
  assert.equal(segs[0]?.rawText, partialWritten)
  assert.equal(segs[1]?.state, 'UNCERTAIN')
  assert.equal(segs[1]?.rawText, 'Hello OCR target'.slice(partialWritten.length))
  await adapter.dispose()
})

test('MacLiveOcrAdapter end-to-end mocked bridge handles begin, focus loss failure, and Human Mode driver', async () => {
  const sentTokens: string[] = []
  const mock = mockOcrBridge()
  const origCall = mock.bridge.call.bind(mock.bridge)
  mock.bridge.call = async (cmd) => {
    if ('run' in cmd && typeof cmd.run === 'string') sentTokens.push(cmd.run)
    return origCall(cmd)
  }

  const adapter = new MacLiveOcrAdapter(mock.bridge)
  await adapter.connectTarget('local.typex.testpad')

  const ledger = new DeliveryLedger()
  ledger.enqueue({
    text: 'Human segment',
    observationIds: ['h1'],
    confidence: 0.99,
    readingOrderPosition: 0,
    detectedAtMs: 1,
    classification: 'newly_appended',
  })

  const settings: LiveOcrTypingSettings = {
    typingMode: 'human',
    targetWpm: 120,
    consistency: 'high',
    accuracy: {
      targetAccuracy: 100,
      correctionEnabled: false,
      correctionProbability: 0.85,
      correctionDelayMs: 180,
    },
  }

  const runner = new LiveOcrQueueRunner(
    ledger,
    {
      authorizeSegment: (t) => adapter.authorizeSegment(t),
      commitSegment: () => adapter.commitSegment(),
      deliverPaced: (c, s) => adapter.deliverPaced(c, s),
      humanInsert: (c, s) => adapter.humanInsert(c, s),
      humanDeleteBack: (c, x, s) => adapter.humanDeleteBack(c, x, s),
      humanVerifyFinal: (t, s) => adapter.humanVerifyFinal(t, s),
      pauseHost: () => adapter.pauseDelivery(),
    },
    () => settings,
    () => {},
  )

  await adapter.armDelivery(true, 'human', false, (ev) => {
    if (ev === 'begin') runner.begin()
    else if (ev === 'focus') runner.fail('Focus lost')
  })

  const runToken = sentTokens[0]
  assert.ok(runToken)
  mock.emit(runToken, 'begin')

  // Simulate focus loss shortly after Human Mode begins
  await new Promise((r) => setTimeout(r, 80))
  mock.emit(runToken, 'focus')
  await new Promise((r) => setTimeout(r, 30))

  assert.equal(runner.getPhase(), 'failed')
  const held = ledger.getHeldSegments()
  // Either failed unstarted or split with exact confirmed prefix
  assert.ok(held.length >= 1)
  assert.equal(held[0]?.state, 'UNCERTAIN')
  // Adapter should refuse further deliveries after focus loss
  await assert.rejects(
    () => adapter.humanInsert('more', new AbortController().signal),
    (err: unknown) => err instanceof AdapterError,
  )
  await adapter.dispose()
})

test('Live OCR analytics stay strictly isolated from native, external, bulk, and human modes', () => {
  const base: Result = {
    mode: 'ocr',
    status: 'completed',
    elapsedMs: 12_000,
    targetWpm: 100,
    total: 100,
    scheduled: 100,
    scheduledWpm: 100,
    delivered: 100,
    correct: 100,
    incorrect: 0,
    accuracy: 100,
    wpm: 100,
    meanLatencyMs: 25,
    maxLatencyMs: 30,
    meanLagMs: null,
    maxLagMs: null,
    delayed: 0,
    missed: 0,
    behind: 0,
    finishedAt: 1000,
    ocr: {
      typingMode: 'external',
      charsDetected: 500,
      charsNew: 100,
      charsQueued: 100,
      charsDelivered: 100,
      charsVerified: 100,
      charsHeld: 0,
      duplicatesPrevented: 12,
      meanConfidence: 0.96,
    },
  }
  assert.equal(summarize([base], 'ocr').sessions.length, 1)
  assert.equal(summarize([base], 'external').sessions.length, 0)
  assert.equal(summarize([base], 'native').sessions.length, 0)
  assert.equal(summarize([base], 'bulk').sessions.length, 0)
  assert.equal(summarize([base], 'human').sessions.length, 0)
})
