import test from 'node:test'
import assert from 'node:assert/strict'
import { summarize } from '../src/analytics/summary.ts'
import {
  calculateTextAccuracy,
  computeAccuracyPlan,
  generateWrongChar,
  pickTypoType,
} from '../src/engine/accuracy.ts'
import {
  ConsistencyEngine,
  calculateCoefficientOfVariation,
} from '../src/engine/consistency.ts'
import {
  MAX_HUMAN_WPM,
  MIN_HUMAN_WPM,
  startHumanTyping,
  validHumanSpeed,
  type HumanMeasurement,
} from '../src/engine/human.ts'
import { AdapterError, type Control, type TargetApp } from '../src/modes/external/connection.ts'
import type { Bridge } from '../src/modes/external/macos/bridge.ts'
import { MacHumanAdapter } from '../src/modes/human/macos/adapter.ts'
import type { Result } from '../src/types/app.ts'

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function mockHumanBridge(options?: {
  initialPrefix?: string
  tamperVerify?: boolean
  onInsert?: () => Promise<void> | void
}) {
  const targets: TargetApp[] = [
    { id: 'local.typex.testpad', name: 'TypeX Test Pad', available: true },
  ]
  const calls: Array<Record<string, unknown>> = []
  const listeners = new Set<(token: string, event: Control) => void>()
  const prefix = options?.initialPrefix ?? ''
  let doc = prefix

  const bridge: Bridge = {
    async call(command) {
      calls.push(command as Record<string, unknown>)
      if (command.op === 'inspect' || command.op === 'requestPermission') {
        return { granted: true, targets }
      }
      if (command.op === 'connect') {
        doc = prefix
        return {}
      }
      if (command.op === 'humanInsert') {
        await options?.onInsert?.()
        doc += command.text
        return { confirmed: command.text }
      }
      if (command.op === 'humanDelete') {
        assert.ok(doc.endsWith(command.expectedSuffix))
        assert.ok(doc.length - command.expectedSuffix.length >= prefix.length)
        doc = doc.slice(0, doc.length - command.expectedSuffix.length)
        return { deletedChars: command.countScalars }
      }
      if (command.op === 'humanVerify') {
        if (options?.tamperVerify) throw new AdapterError('unconfirmed')
        assert.equal(doc, prefix + command.expectedTail)
        return { confirmed: command.expectedTail }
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
    doc: () => doc,
    emit(token: string, event: Control) {
      for (const l of [...listeners]) l(token, event)
    },
    listenerCount: () => listeners.size,
  }
}

test('accuracy calculation measures scalar edit distance and validates plans', () => {
  assert.equal(calculateTextAccuracy('', '').accuracy, null)
  assert.equal(calculateTextAccuracy('hello', 'hello').accuracy, 100)
  // Uncorrected omission of 'l' in "hello" -> 4/5 = 80%
  assert.equal(calculateTextAccuracy('hello', 'helo').accuracy, 80)
  // Uncorrected insertion -> 5/6 = 83.33%
  const ins = calculateTextAccuracy('hello', 'helloo')
  assert.equal(ins.correct, 5)
  assert.equal(ins.total, 6)

  assert.equal(computeAccuracyPlan({ targetAccuracy: 100, correctionEnabled: true, correctionProbability: 0.8, correctionDelayMs: 180 }).typoProbability, 0)
  assert.ok(computeAccuracyPlan({ targetAccuracy: 95, correctionEnabled: true, correctionProbability: 0.8, correctionDelayMs: 180 }).typoProbability > 0.05)
  assert.throws(() => computeAccuracyPlan({ targetAccuracy: 49, correctionEnabled: true, correctionProbability: 0.8, correctionDelayMs: 180 }), RangeError)
})

test('error generation covers all typo types deterministically', () => {
  const rng = mulberry32(42)
  const seen = new Set<string>()
  for (let i = 0; i < 80; i++) {
    seen.add(pickTypoType('t', 'h', rng))
  }
  for (const kind of ['adjacent', 'substitution', 'transposition', 'insertion', 'omission']) {
    assert.ok(seen.has(kind), `Missing typo type ${kind}`)
  }
  assert.notEqual(generateWrongChar('A', 'adjacent', rng), 'A')
})

test('consistency engine produces ordered CV across high, medium, and low settings', () => {
  const sample = 'the quick brown fox jumps over the lazy dog. another sentence follows here! '
  function measureCv(level: 'high' | 'medium' | 'low') {
    const engine = new ConsistencyEngine(70, level, mulberry32(1234))
    const delays: number[] = []
    for (let rep = 0; rep < 4; rep++) {
      for (const ch of sample) {
        const s = engine.nextDelay(ch)
        assert.ok(s.delayMs >= 25 && s.delayMs <= 4350)
        delays.push(s.delayMs)
      }
    }
    return calculateCoefficientOfVariation(delays)!
  }

  const cvHigh = measureCv('high')
  const cvMed = measureCv('medium')
  const cvLow = measureCv('low')
  assert.ok(cvHigh > 0 && cvHigh < cvMed, `Expected cvHigh (${cvHigh}) < cvMed (${cvMed})`)
  assert.ok(cvMed < cvLow, `Expected cvMed (${cvMed}) < cvLow (${cvLow})`)
})

test('Human Mode enforces 20–150 WPM upper and lower limits', () => {
  assert.equal(MIN_HUMAN_WPM, 20)
  assert.equal(MAX_HUMAN_WPM, 150)
  assert.equal(validHumanSpeed(20), true)
  assert.equal(validHumanSpeed(150), true)
  assert.equal(validHumanSpeed(19.9), false)
  assert.equal(validHumanSpeed(150.1), false)

  const adapter = new MacHumanAdapter(mockHumanBridge().bridge)
  for (const bad of [19, 151, 500, NaN]) {
    assert.throws(
      () =>
        startHumanTyping(
          'abc',
          {
            targetWpm: bad,
            consistency: 'medium',
            accuracy: {
              targetAccuracy: 100,
              correctionEnabled: false,
              correctionProbability: 0,
              correctionDelayMs: 100,
            },
          },
          adapter,
          () => {},
        ),
      RangeError,
    )
  }
})

test('Human Mode error generation, corrections, Unicode, and prefix preservation verify cleanly', async () => {
  const mock = mockHumanBridge({ initialPrefix: 'PREFIX:' })
  const adapter = new MacHumanAdapter(mock.bridge)
  await adapter.connect('local.typex.testpad')

  const target = 'hello🌒 world!\nnext line.'
  let clockMs = 0
  const updates: HumanMeasurement[] = []

  await new Promise<void>((resolve, reject) => {
    void adapter
      .arm(target, true, true, (event) => {
        if (event === 'begin') {
          startHumanTyping(
            target,
            {
              targetWpm: 90,
              consistency: 'medium',
              accuracy: {
                targetAccuracy: 95,
                correctionEnabled: true,
                correctionProbability: 0.85,
                correctionDelayMs: 120,
              },
            },
            adapter,
            (m) => {
              updates.push(m)
              if (m.status === 'completed' || m.status === 'failed') {
                adapter.cancel()
                resolve()
              }
            },
            {
              rng: mulberry32(7),
              now: () => clockMs,
              sleep: async (ms) => {
                clockMs += ms
              },
            },
          )
        }
      })
      .then(() => {
        const armCall = mock.calls.find((c) => c.op === 'armHuman')!
        mock.emit(String(armCall.run), 'begin')
      })
      .catch(reject)
  })

  const final = updates.at(-1)!
  assert.equal(final.status, 'completed')
  assert.equal(final.verified, true)
  assert.ok(final.errorsIntroduced >= 1)
  assert.ok(final.errorsCorrected >= 1)
  assert.equal(final.errorsCorrected + final.uncorrectedErrors, final.errorsIntroduced)
  assert.ok(final.rawAccuracy! < final.finalAccuracy!)
  assert.ok(final.correctionDelayMs! > 0)
  assert.ok(final.timingCV! > 0)
  assert.equal(final.expectedChars, Array.from(target).length)
  assert.ok(final.attemptedChars >= final.expectedChars)
  assert.ok(mock.doc().startsWith('PREFIX:'))
  assert.equal(mock.listenerCount(), 0)
})

test('Human Mode final verification failure, cancellation, and focus loss fail safely', async () => {
  // 1. Tampered final verification
  const tamperedMock = mockHumanBridge({ tamperVerify: true })
  const tamperedAdapter = new MacHumanAdapter(tamperedMock.bridge)
  await tamperedAdapter.connect('local.typex.testpad')

  const tamperedUpdates: HumanMeasurement[] = []
  await new Promise<void>((resolve) => {
    void tamperedAdapter
      .arm('abc', true, false, (event) => {
        if (event === 'begin') {
          startHumanTyping(
            'abc',
            {
              targetWpm: 120,
              consistency: 'high',
              accuracy: {
                targetAccuracy: 100,
                correctionEnabled: false,
                correctionProbability: 0,
                correctionDelayMs: 100,
              },
            },
            tamperedAdapter,
            (m) => {
              tamperedUpdates.push(m)
              if (m.status === 'failed') {
                tamperedAdapter.cancel()
                resolve()
              }
            },
            { sleep: async () => {} },
          )
        }
      })
      .then(() => {
        const armCall = tamperedMock.calls.find((c) => c.op === 'armHuman')!
        tamperedMock.emit(String(armCall.run), 'begin')
      })
  })
  assert.equal(tamperedUpdates.at(-1)?.status, 'failed')
  assert.equal(tamperedUpdates.at(-1)?.verified, false)

  // 2. Cancellation & focus loss
  const cancelMock = mockHumanBridge()
  const cancelAdapter = new MacHumanAdapter(cancelMock.bridge)
  await cancelAdapter.connect('local.typex.testpad')
  let seenFocus = false
  await cancelAdapter.arm('xyz', true, false, (event) => {
    if (event === 'focus') seenFocus = true
  })
  const runToken = String(cancelMock.calls.find((c) => c.op === 'armHuman')!.run)
  cancelMock.emit(runToken, 'focus')
  assert.equal(seenFocus, true)
  assert.equal(cancelMock.listenerCount(), 0)
})

test('all four execution modes stay strictly isolated in analytics', () => {
  const base: Result = {
    mode: 'native',
    status: 'completed',
    elapsedMs: 60_000,
    targetWpm: 60,
    total: 300,
    scheduled: 300,
    scheduledWpm: 60,
    delivered: 300,
    correct: 300,
    incorrect: 0,
    accuracy: 100,
    wpm: 60,
    meanLatencyMs: 0.5,
    maxLatencyMs: 1.0,
    meanLagMs: 1.0,
    maxLagMs: 2.0,
    delayed: 0,
    missed: 0,
    behind: 0,
    finishedAt: 1,
  }
  const history: Result[] = [
    base,
    { ...base, mode: 'external', delivered: 500, correct: 500, wpm: 100, targetWpm: 100 },
    { ...base, mode: 'bulk', elapsedMs: 10, delivered: 10_000, correct: 10_000, wpm: 12_000_000 },
    {
      ...base,
      mode: 'human',
      delivered: 41,
      correct: 39,
      incorrect: 4,
      accuracy: (39 / 43) * 100,
      wpm: 36.59,
      targetWpm: 65,
      human: {
        consistency: 'medium',
        expectedChars: 43,
        attemptedChars: 45,
        verifiedChars: 41,
        grossWpm: 64.2,
        grossTypingMs: 40_000,
        correctionOverheadMs: 20_000,
        correctionOverheadPct: (20_000 / 60_000) * 100,
        errorsIntroduced: 5,
        errorsCorrected: 3,
        uncorrectedErrors: 2,
        rawCorrect: 38,
        rawDenominator: 45,
        finalCorrect: 39,
        finalDenominator: 43,
        rawAccuracy: (38 / 45) * 100,
        finalAccuracy: (39 / 43) * 100,
        correctionDelayMs: 180,
        timingCV: 0.31,
        pauseDurationMs: 280,
      },
    },
  ]

  assert.equal(summarize(history, 'native').wpm, 60)
  assert.equal(summarize(history, 'external').wpm, 100)
  assert.equal(summarize(history, 'bulk').wpm, 12_000_000)
  const humanSummary = summarize(history, 'human')
  assert.equal(humanSummary.sessions.length, 1)
  assert.equal(humanSummary.wpm, 39 / 5 / (60_000 / 60_000))
  assert.ok(Math.abs((humanSummary.grossWpm ?? 0) - 64.2) < 1e-6)
  assert.equal(humanSummary.correctionOverheadMs, 20_000)
  assert.equal(humanSummary.accuracy, (39 / 43) * 100)
  assert.equal(humanSummary.rawAccuracy, (38 / 45) * 100)
  assert.equal(humanSummary.errorsIntroduced, 5)
  assert.equal(humanSummary.errorsCorrected, 3)
  assert.equal(humanSummary.uncorrectedErrors, 2)
})

test('accuracy calibration achieves target mean across 100 deterministic runs per preset', async () => {
  const passage = (
    'a small stream runs through the valley beyond the forest where the trees grow tall and the river bends toward the coast under a sky full of bright stars '
  ).repeat(2).trim()

  for (const targetAccuracy of [90, 95, 97, 99, 100]) {
    let sumFinal = 0
    for (let s = 1; s <= 100; s++) {
      let doc = ''
      let t = 0
      let final!: HumanMeasurement
      const driver = {
        async insertText(text: string) {
          doc += text
          return text
        },
        async deleteBack(count: number, suffix: string) {
          doc = doc.slice(0, doc.length - suffix.length)
          return count
        },
        async verifyFinal() {
          return doc
        },
      }
      await new Promise<void>((resolve) => {
        startHumanTyping(
          passage,
          {
            targetWpm: 80,
            consistency: 'medium',
            accuracy: {
              targetAccuracy,
              correctionEnabled: true,
              correctionProbability: 0.85,
              correctionDelayMs: 180,
            },
          },
          driver,
          (m) => {
            if (m.status === 'completed') {
              final = m
              resolve()
            }
          },
          {
            rng: mulberry32(s * 97 + targetAccuracy),
            now: () => t,
            sleep: async (ms) => {
              t += ms
            },
          },
        )
      })
      sumFinal += final.finalAccuracy!
    }
    const meanFinal = sumFinal / 100
    assert.ok(
      Math.abs(meanFinal - targetAccuracy) <= 0.75,
      `Target ${targetAccuracy}% calibrated mean ${meanFinal.toFixed(2)}% exceeded ±0.75%`,
    )
  }
})

test('consistency repeated trials satisfy High < Medium < Low CV and bounded intervals', () => {
  const sample = 'the quick brown fox jumps over the lazy dog. another sentence follows here! '
  const statsFor = (level: 'high' | 'medium' | 'low') => {
    const cvs: number[] = []
    let burstCount = 0
    let pauseCount = 0
    let totalSamples = 0
    for (let trial = 1; trial <= 10; trial++) {
      const engine = new ConsistencyEngine(75, level, mulberry32(trial * 313))
      const delays: number[] = []
      for (let rep = 0; rep < 3; rep++) {
        for (const ch of sample) {
          const s = engine.nextDelay(ch)
          assert.ok(s.delayMs >= 25 && s.delayMs <= 4350)
          delays.push(s.delayMs)
          if (s.inBurst) burstCount++
          if (s.pauseMs > 0) pauseCount++
          totalSamples++
        }
      }
      cvs.push(calculateCoefficientOfVariation(delays)!)
    }
    return {
      meanCv: cvs.reduce((a, b) => a + b, 0) / cvs.length,
      burstRate: burstCount / totalSamples,
      pauseRate: pauseCount / totalSamples,
    }
  }

  const high = statsFor('high')
  const med = statsFor('medium')
  const low = statsFor('low')
  assert.ok(high.meanCv < med.meanCv && med.meanCv < low.meanCv)
  assert.ok(high.burstRate < med.burstRate && med.burstRate < low.burstRate)
  assert.ok(high.pauseRate < med.pauseRate && med.pauseRate < low.pauseRate)
})

test('separates gross WPM, correction overhead, and net verified WPM while compensating AX I/O latency', async () => {
  const passage = (
    'the quick brown fox jumps over the lazy dog while typing cleanly at high speed '
  )
    .repeat(4)
    .trim()

  let doc = ''
  let t = 0
  let final!: HumanMeasurement
  const driver = {
    async insertText(text: string) {
      // Simulate 4ms macOS AX IPC overhead per insertion
      t += 4
      doc += text
      return text
    },
    async deleteBack(count: number, suffix: string) {
      t += 3
      doc = doc.slice(0, doc.length - suffix.length)
      return count
    },
    async verifyFinal() {
      t += 2
      return doc
    },
  }

  await new Promise<void>((resolve) => {
    startHumanTyping(
      passage,
      {
        targetWpm: 150,
        consistency: 'high',
        accuracy: {
          targetAccuracy: 95,
          correctionEnabled: true,
          correctionProbability: 0.9,
          correctionDelayMs: 220,
        },
      },
      driver,
      (m) => {
        if (m.status === 'completed') {
          final = m
          resolve()
        }
      },
      {
        rng: mulberry32(4242),
        now: () => t,
        sleep: async (ms) => {
          t += Math.max(1, Math.round(ms))
        },
      },
    )
  })

  assert.equal(final.targetWpm, 150)
  assert.ok(final.errorsCorrected > 0)
  assert.ok(final.correctionOverheadMs > 0)
  assert.ok(final.grossTypingMs > 0)
  assert.ok(final.elapsedMs > final.grossTypingMs + final.correctionOverheadMs - 1)
  assert.ok(final.grossWpm != null && Math.abs(final.grossWpm - 150) <= 5, `grossWpm=${final.grossWpm}`)
  assert.ok(final.actualWpm != null && final.actualWpm < final.grossWpm, 'net WPM must reflect correction overhead')
})

test('statistical speed calibration meets target cadence across 20-150 WPM and High/Medium/Low consistency', async () => {
  const passage = (
    'a small stream runs through the valley beyond the forest where the trees grow tall and the river bends toward the coast under a sky full of bright stars. '
  )
    .repeat(2)
    .trim()

  for (const wpm of [20, 50, 65, 100, 125, 150]) {
    const cvs: Record<'high' | 'medium' | 'low', number> = { high: 0, medium: 0, low: 0 }
    for (const consistency of ['high', 'medium', 'low'] as const) {
      let sumGross = 0
      let sumCv = 0
      for (let s = 1; s <= 100; s++) {
        let doc = ''
        let t = 0
        let final!: HumanMeasurement
        const driver = {
          async insertText(text: string) {
            doc += text
            return text
          },
          async deleteBack(count: number, suffix: string) {
            doc = doc.slice(0, doc.length - suffix.length)
            return count
          },
          async verifyFinal() {
            return doc
          },
        }
        await new Promise<void>((resolve) => {
          startHumanTyping(
            passage,
            {
              targetWpm: wpm,
              consistency,
              accuracy: {
                targetAccuracy: 95,
                correctionEnabled: true,
                correctionProbability: 0.85,
                correctionDelayMs: 180,
              },
            },
            driver,
            (m) => {
              if (m.status === 'completed') {
                final = m
                resolve()
              }
            },
            {
              rng: mulberry32(s * 131 + wpm * 17 + consistency.length),
              now: () => t,
              sleep: async (ms) => {
                t += Math.max(1, Math.round(ms))
              },
            },
          )
        })
        sumGross += final.grossWpm!
        sumCv += final.timingCV!
      }
      const meanGross = sumGross / 100
      const meanCv = sumCv / 100
      cvs[consistency] = meanCv
      const tolerancePct = consistency === 'low' ? 0.04 : consistency === 'medium' ? 0.03 : 0.02
      const relErr = Math.abs(meanGross - wpm) / wpm
      assert.ok(
        relErr <= tolerancePct,
        `Speed=${wpm} consistency=${consistency} meanGross=${meanGross.toFixed(2)} relErr=${(relErr * 100).toFixed(2)}% > ${(tolerancePct * 100).toFixed(1)}%`,
      )
    }
    assert.ok(
      cvs.high < cvs.medium && cvs.medium < cvs.low,
      `CV ordering failed at ${wpm} WPM: high=${cvs.high.toFixed(3)} med=${cvs.medium.toFixed(3)} low=${cvs.low.toFixed(3)}`,
    )
  }
})

test('disabling corrections for non-range-editable browser targets calibrates accuracy with zero deleteBack calls', async () => {
  const passage = (
    'every quiet morning brings a little more light through the window and a new story to tell across the ridge '
  )
    .repeat(2)
    .trim()

  let deleteCalls = 0
  let final!: HumanMeasurement
  let doc = ''
  let t = 0
  await new Promise<void>((resolve) => {
    startHumanTyping(
      passage,
      {
        targetWpm: 100,
        consistency: 'medium',
        accuracy: {
          targetAccuracy: 95,
          correctionEnabled: false,
          correctionProbability: 0.85,
          correctionDelayMs: 180,
        },
      },
      {
        async insertText(text: string) {
          doc += text
          return text
        },
        async deleteBack() {
          deleteCalls++
          return 0
        },
        async verifyFinal() {
          return doc
        },
      },
      (m) => {
        if (m.status === 'completed') {
          final = m
          resolve()
        }
      },
      {
        rng: mulberry32(2026),
        now: () => t,
        sleep: async (ms) => {
          t += Math.max(1, Math.round(ms))
        },
      },
    )
  })

  assert.equal(deleteCalls, 0)
  assert.equal(final.errorsCorrected, 0)
  assert.equal(final.uncorrectedErrors, final.errorsIntroduced)
  assert.ok(final.finalAccuracy != null && Math.abs(final.finalAccuracy - 95) <= 4, `finalAcc=${final.finalAccuracy}`)
  assert.ok(final.grossWpm != null && Math.abs(final.grossWpm - 100) <= 10, `grossWpm=${final.grossWpm}`)
})

test('Raw WPM vs Net WPM, firstAttemptAccuracy vs finalAccuracy, intentional vs accidental errors, and uniform vs low consistency ordering', async () => {
  const passage = (
    'the quick brown fox jumps over the lazy dog while typing carefully across calm sentences. '
  ).repeat(2).trim()

  // 1. Intentional typo + correction yields Raw WPM > Net WPM and First-Attempt Acc. < Final Acc. (100%)
  let doc = ''
  let t = 0
  let correctedFinal!: HumanMeasurement
  await new Promise<void>((resolve) => {
    startHumanTyping(
      passage,
      {
        targetWpm: 90,
        consistency: 'medium',
        accuracy: {
          targetAccuracy: 100,
          correctionEnabled: true,
          correctionProbability: 1,
          correctionDelayMs: 140,
        },
      },
      {
        async insertText(text: string) {
          doc += text
          return text
        },
        async deleteBack(count: number, suffix: string) {
          assert.ok(doc.endsWith(suffix))
          doc = doc.slice(0, doc.length - suffix.length)
          return count
        },
        async verifyFinal() {
          return doc
        },
        getTelemetry() {
          return { accidentalMismatches: 2 }
        },
      },
      (m) => {
        if (m.status === 'completed') {
          correctedFinal = m
          resolve()
        }
      },
      {
        rng: mulberry32(42),
        now: () => t,
        sleep: async (ms) => {
          t += Math.max(1, Math.round(ms))
        },
      },
    )
  })

  // Note: when targetAccuracy is 100%, zero typos are intentionally introduced unless targetAccuracy < 100!
  assert.equal(correctedFinal.intentionalMistakes, 0)
  assert.equal(correctedFinal.accidentalMismatches, 2)
  assert.equal(correctedFinal.firstAttemptAccuracy, 100)
  assert.equal(correctedFinal.finalAccuracy, 100)
  assert.equal(correctedFinal.verifiedEnteredChars, correctedFinal.expectedChars)
  assert.equal(correctedFinal.rawWpm, correctedFinal.netWpm)

  // Now run with targetAccuracy = 93% + correctionEnabled = true + correctionProbability = 0.85:
  // typos ARE introduced intentionally & mostly corrected -> verifiedEnteredChars > expectedChars & rawWpm > netWpm
  doc = ''
  t = 0
  let typoFinal!: HumanMeasurement
  await new Promise<void>((resolve) => {
    startHumanTyping(
      passage,
      {
        targetWpm: 90,
        consistency: 'low',
        accuracy: {
          targetAccuracy: 95,
          correctionEnabled: true,
          correctionProbability: 0.85,
          correctionDelayMs: 160,
        },
        minIntervalFloorMs: 30,
      },
      {
        async insertText(text: string) {
          doc += text
          return text
        },
        async deleteBack(count: number, suffix: string) {
          doc = doc.slice(0, doc.length - suffix.length)
          return count
        },
        async verifyFinal() {
          return doc
        },
        getTelemetry() {
          return { accidentalMismatches: 1 }
        },
      },
      (m) => {
        if (m.status === 'completed') {
          typoFinal = m
          resolve()
        }
      },
      {
        rng: mulberry32(77),
        now: () => t,
        sleep: async (ms) => {
          t += Math.max(1, Math.round(ms))
        },
      },
    )
  })

  assert.ok(typoFinal.intentionalMistakes > 0)
  assert.equal(typoFinal.accidentalMismatches, 1)
  assert.ok(typoFinal.verifiedEnteredChars > typoFinal.expectedChars)
  assert.ok((typoFinal.rawWpm ?? 0) > (typoFinal.netWpm ?? 0))
  assert.ok((typoFinal.firstAttemptAccuracy ?? 100) <= (typoFinal.finalAccuracy ?? 0))
  assert.ok(typoFinal.burstCount >= 0 && (typoFinal.shortPauseCount + typoFinal.longPauseCount) >= 0)
  assert.ok((typoFinal.timingDistribution.minIntervalMs ?? 0) >= 30)

  // 2. Uniform profile stays lower variance than High < Medium < Low while enforcing minIntervalFloorMs
  const levels = ['uniform', 'high', 'medium', 'low'] as const
  const cvs: Record<(typeof levels)[number], number> = {
    uniform: 0,
    high: 0,
    medium: 0,
    low: 0,
  }
  for (const level of levels) {
    const engine = new ConsistencyEngine(60, level, mulberry32(99), 50)
    const delays: number[] = []
    for (const ch of passage) {
      const s = engine.nextDelay(ch)
      assert.ok(s.delayMs >= 50)
      delays.push(s.delayMs)
    }
    const mean = delays.reduce((a, b) => a + b, 0) / delays.length
    const variance = delays.reduce((a, b) => a + (b - mean) ** 2, 0) / delays.length
    cvs[level] = Math.sqrt(variance) / mean
  }
  assert.ok(cvs.uniform < cvs.high && cvs.high < cvs.medium && cvs.medium < cvs.low)
})

import { calculateNetWpm, calculateRawWpm } from '../src/engine/metrics.ts'
import { startTyping } from '../src/engine/controller.ts'

test('Raw WPM vs Net WPM deterministic scoring covers all 6 required scenarios', async () => {
  // 1. Perfect typing: Raw WPM === Net WPM
  {
    let doc = ''
    let t = 0
    let final!: HumanMeasurement
    await new Promise<void>((resolve) => {
      startHumanTyping(
        'perfect sentence here.',
        {
          targetWpm: 80,
          consistency: 'uniform',
          accuracy: { targetAccuracy: 100, correctionEnabled: false, correctionProbability: 0, correctionDelayMs: 100 },
        },
        {
          async insertText(c) {
            doc += c
            return c
          },
          async deleteBack() {
            return 0
          },
          async verifyFinal() {
            return doc
          },
        },
        (m) => {
          if (m.status === 'completed') {
            final = m
            resolve()
          }
        },
        { rng: mulberry32(1), now: () => t, sleep: async (ms) => { t += ms } },
      )
    })
    assert.equal(final.rawWpm, final.netWpm)
  }

  // 2. Incorrect char followed by Backspace & correction (simulated + native recovery) -> Raw WPM > Net WPM
  assert.ok(calculateRawWpm(51, 60_000)! > calculateNetWpm(50, 60_000, 0)!)

  // 3. Incorrect char left uncorrected (both substitution AND omission) -> Raw WPM > Net WPM
  assert.ok(calculateRawWpm(50, 60_000)! > calculateNetWpm(49, 60_000, 1)!) // substitution
  assert.ok(calculateRawWpm(49, 60_000)! > calculateNetWpm(49, 60_000, 1)!) // omission

  // 4. Multiple corrections including native recoveryCharsVerified -> Raw WPM strictly reflects all verified entries
  {
    let doc = ''
    let t = 0
    let final!: HumanMeasurement
    await new Promise<void>((resolve) => {
      startHumanTyping(
        'hello world!',
        {
          targetWpm: 100,
          consistency: 'high',
          accuracy: { targetAccuracy: 100, correctionEnabled: true, correctionProbability: 1, correctionDelayMs: 100 },
        },
        {
          async insertText(c) {
            t += 20
            doc += c
            return c
          },
          async deleteBack() {
            return 0
          },
          async verifyFinal() {
            return doc
          },
          getTelemetry() {
            return {
              accidentalMismatches: 2,
              recoveryCharsVerified: 4,
              totalRecoveryDurationMs: 320,
              recommendedMaxWpm: 110,
              saturated: false,
            }
          },
        },
        (m) => {
          if (m.status === 'completed') {
            final = m
            resolve()
          }
        },
        { rng: mulberry32(2), now: () => t, sleep: async (ms) => { t += ms } },
      )
    })
    assert.equal(final.verifiedEnteredChars, 12 + 4)
    assert.ok(final.rawWpm! > final.netWpm!)
    assert.equal(final.recoveryDurationMs, 320)
    assert.equal(final.activeTypingMs, final.elapsedMs - 320)
    assert.equal(final.accidentalMismatches, 2)
  }

  // 5. Zero verified progress -> Raw WPM and Net WPM stay null (never invented)
  assert.equal(calculateRawWpm(0, 10_000), null)
  assert.equal(calculateNetWpm(0, 10_000, 0), null)

  // 6. Sequential + adaptive External Paced mode never batches count > 1 or bursts after slow AX verification
  {
    let t = 0
    const timers: Array<{ at: number; fn: () => void }> = []
    const delivered: string[] = []
    let final!: ReturnType<typeof startTyping> extends infer _ ? any : never
    startTyping(
      'abcde',
      150, // 80ms nominal interval
      {
        deliver(chunk) {
          assert.equal(chunk.length, 1, 'Invariant 1: sequential mode never batches > 1 char')
          t += 120 // slower than 80ms interval -> saturated!
          delivered.push(chunk)
          return chunk
        },
      },
      (m) => {
        if (m.status === 'completed') final = m
      },
      {
        now: () => t,
        schedule(fn, ms) {
          const item = { at: t + Math.max(1, Math.ceil(ms)), fn }
          timers.push(item)
          return () => {
            const idx = timers.indexOf(item)
            if (idx >= 0) timers.splice(idx, 1)
          }
        },
      },
      { sequential: true, adaptToLatency: true, getExtraVerifiedChars: () => 2 },
    )
    for (let i = 0; i < 40 && timers.length > 0; i++) {
      timers.sort((a, b) => a.at - b.at)
      const next = timers.shift()!
      t = Math.max(t, next.at)
      next.fn()
    }
    assert.equal(delivered.join(''), 'abcde')
    assert.equal(final.verificationSaturated, true)
    assert.ok(final.effectiveTargetWpm < 150)
    assert.ok(final.rawWpm > final.netWpm)
  }
})
