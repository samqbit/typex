import {
  calculateTextAccuracy,
  computeAccuracyPlan,
  generateWrongChar,
  pickTypoType,
  type AccuracyConfig,
  type TypoType,
} from './accuracy.ts'
import {
  ConsistencyEngine,
  calculateCoefficientOfVariation,
  summarizeTimingDistribution,
  type ConsistencyLevel,
  type TimingDistributionSummary,
} from './consistency.ts'
import { calculateNetWpm, calculateRawWpm } from './metrics.ts'

export const MIN_HUMAN_WPM = 20
export const MAX_HUMAN_WPM = 150

export function validHumanSpeed(value: number): boolean {
  return Number.isFinite(value) && value >= MIN_HUMAN_WPM && value <= MAX_HUMAN_WPM
}

export type HumanStatus = 'running' | 'paused' | 'completed' | 'stopped' | 'failed'

export interface HumanTimelineEvent {
  atMs: number
  kind: 'burst' | 'pause' | 'typo' | 'correct' | 'complete' | 'error'
  detail: string
}

export interface HumanConfig {
  targetWpm: number
  consistency: ConsistencyLevel
  accuracy: AccuracyConfig
  minIntervalFloorMs?: number
}

export interface HumanDriver {
  insertText(text: string, signal: AbortSignal): Promise<string>
  deleteBack(countScalars: number, expectedSuffix: string, signal: AbortSignal): Promise<number>
  verifyFinal(expectedTail: string, signal: AbortSignal): Promise<string>
  getTelemetry?():
    | {
        accidentalMismatches?: number
        correctionsAttempted?: number
        correctionsVerified?: number
        recoveryCharsVerified?: number
        totalRecoveryDurationMs?: number
        recommendedMaxWpm?: number | null
        saturated?: boolean
      }
    | undefined
}

export interface HumanMeasurement {
  status: HumanStatus
  targetWpm: number
  /** Actual verified entered character rate (including corrected mistakes, retypes, and confirmed native recovery entries) over active elapsed time. */
  rawWpm: number | null
  /** Documented error-penalized net speed: max(0, (finalCorrect / 5 - uncorrectedFinalErrors)) / active elapsed minutes. */
  netWpm: number | null
  /** Gross forward typing speed excluding correction delays, backspaces, and retyping. */
  grossWpm: number | null
  /** Alias of netWpm kept for backwards compatibility. */
  actualWpm: number | null
  grossTypingMs: number
  activeTypingMs: number
  recoveryDurationMs: number
  correctionOverheadMs: number
  correctionOverheadPct: number | null
  recommendedMaxWpm: number | null
  verificationSaturated: boolean
  timingCV: number | null
  timingDistribution: TimingDistributionSummary
  rawAccuracy: number | null
  firstAttemptAccuracy: number | null
  finalAccuracy: number | null
  rawCorrect: number
  rawDenominator: number
  finalCorrect: number
  finalDenominator: number
  expectedChars: number
  attemptedChars: number
  verifiedEnteredChars: number
  verifiedChars: number
  errorsIntroduced: number
  intentionalMistakes: number
  accidentalMismatches: number
  errorsCorrected: number
  uncorrectedErrors: number
  correctionDelayMs: number | null
  pauseDurationMs: number
  burstCount: number
  shortPauseCount: number
  longPauseCount: number
  meanInsertLatencyMs: number | null
  maxInsertLatencyMs: number | null
  deliveredChars: number
  elapsedMs: number
  verified: boolean
  timeline: HumanTimelineEvent[]
  error?: string
}

export interface HumanController {
  pause(): void
  resume(): void
  stop(): void
}

export interface HumanOptions {
  rng?: () => number
  now?: () => number
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  return new Promise<void>((resolve, reject) => {
    const id = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, Math.max(1, Math.round(ms)))
    function onAbort() {
      clearTimeout(id)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export function startHumanTyping(
  target: string,
  config: HumanConfig,
  driver: HumanDriver,
  onUpdate: (state: HumanMeasurement) => void,
  options: HumanOptions = {},
): HumanController {
  if (!validHumanSpeed(config.targetWpm)) {
    throw new RangeError(`Human Mode speed must be between ${MIN_HUMAN_WPM} and ${MAX_HUMAN_WPM} WPM.`)
  }
  const scalars = Array.from(target)
  if (!scalars.length) throw new Error('A non-empty passage is required.')

  const plan = computeAccuracyPlan(config.accuracy)
  const rng = options.rng ?? Math.random
  const now = options.now ?? (() => performance.now())
  const sleep = options.sleep ?? defaultSleep
  const consistency = new ConsistencyEngine(
    config.targetWpm,
    config.consistency,
    rng,
    config.minIntervalFloorMs ?? 20,
  )
  const correctionConsistency = new ConsistencyEngine(
    config.targetWpm,
    config.consistency,
    rng,
    config.minIntervalFloorMs ?? 20,
  )

  const abort = new AbortController()
  const origin = now()
  let pausedAt: number | null = null
  let pausedTotal = 0
  let pauseRequested = false
  let resumeWaiter: (() => void) | null = null
  let terminal = false

  // Raw stream captures every character produced BEFORE corrections
  let rawTypedStream = ''
  // Tail tracks exact text currently expected inside the destination editor
  let currentTail = ''
  let verifiedTail = ''

  let errorsIntroduced = 0
  let errorsCorrected = 0
  let pauseDurationMs = 0
  let burstCount = 0
  let shortPauseCount = 0
  let longPauseCount = 0
  let verifiedEnteredChars = 0
  let grossCharsTyped = 0
  let grossTypingMs = 0
  let grossScheduleTargetMs = 0
  let correctionOverheadMs = 0
  let lastInsertIoMs = 0
  const interKeyDelaysMs: number[] = []
  const insertLatenciesMs: number[] = []
  const correctionDelaysMs: number[] = []
  const timeline: HumanTimelineEvent[] = []
  let lastBurstLogged = false
  let lastRawComputed = { correct: 0, total: 0, accuracy: null as number | null }

  const activeElapsed = () => Math.max(0, (pausedAt ?? now()) - origin - pausedTotal)

  function pushEvent(kind: HumanTimelineEvent['kind'], detail: string) {
    timeline.push({ atMs: activeElapsed(), kind, detail })
    if (timeline.length > 60) timeline.shift()
  }

  function snapshot(status: HumanStatus, verified = false, error?: string): HumanMeasurement {
    const elapsedMs = activeElapsed()
    const attemptedChars = Array.from(rawTypedStream).length
    const isTerminalOrPaused = status !== 'running'
    if (isTerminalOrPaused || (attemptedChars <= 400 && attemptedChars > 0 && attemptedChars % 25 === 0)) {
      const rawTargetSlice =
        status === 'completed'
          ? target
          : scalars.slice(0, Math.min(scalars.length, attemptedChars)).join('')
      lastRawComputed = attemptedChars
        ? calculateTextAccuracy(rawTargetSlice, rawTypedStream)
        : { correct: 0, total: 0, accuracy: null }
    }
    const rawComputed = attemptedChars ? lastRawComputed : { correct: 0, total: 0, accuracy: null }

    const finalComputed = verified
      ? calculateTextAccuracy(target, verifiedTail)
      : { correct: 0, total: 0, accuracy: null }

    const telemetry = driver.getTelemetry?.()
    const totalVerifiedEnteredChars = verifiedEnteredChars + (telemetry?.recoveryCharsVerified ?? 0)
    const uncorrectedFinalErrors = verified ? Math.max(0, finalComputed.total - finalComputed.correct) : 0
    const netWpm = verified
      ? calculateNetWpm(finalComputed.correct, elapsedMs, uncorrectedFinalErrors)
      : null
    const rawWpm = calculateRawWpm(totalVerifiedEnteredChars, elapsedMs)

    const nativeRecoveryMs = telemetry?.totalRecoveryDurationMs ?? 0
    const recoveryDurationMs = correctionOverheadMs + nativeRecoveryMs
    const activeTypingMs = Math.max(0, elapsedMs - recoveryDurationMs)

    const grossWpm =
      grossCharsTyped > 0 && grossTypingMs > 0
        ? (grossCharsTyped / 5) / (grossTypingMs / 60_000)
        : null

    const correctionOverheadPct =
      elapsedMs > 0 ? (correctionOverheadMs / elapsedMs) * 100 : null

    const correctionDelayMs = correctionDelaysMs.length
      ? correctionDelaysMs.reduce((a, b) => a + b, 0) / correctionDelaysMs.length
      : null

    let sumInsertIo = 0
    let maxInsertLatencyMs: number | null = null
    for (const ms of insertLatenciesMs) {
      sumInsertIo += ms
      if (maxInsertLatencyMs === null || ms > maxInsertLatencyMs) maxInsertLatencyMs = ms
    }
    const meanInsertLatencyMs = insertLatenciesMs.length ? sumInsertIo / insertLatenciesMs.length : null
    const timingDistribution = summarizeTimingDistribution(interKeyDelaysMs, {
      burstCount,
      shortPauseCount,
      longPauseCount,
    })
    const accidentalMismatches = telemetry?.accidentalMismatches ?? 0
    const targetIntervalMs = 12_000 / config.targetWpm
    const verificationSaturated =
      telemetry?.saturated === true ||
      (meanInsertLatencyMs !== null && meanInsertLatencyMs > targetIntervalMs * 0.9)
    const recommendedMaxWpm =
      telemetry?.recommendedMaxWpm ??
      (meanInsertLatencyMs !== null && meanInsertLatencyMs > 0
        ? Math.min(150, 12_000 / Math.max(20, meanInsertLatencyMs * 1.15))
        : null)

    return {
      status,
      targetWpm: config.targetWpm,
      rawWpm,
      netWpm,
      grossWpm,
      actualWpm: netWpm,
      grossTypingMs,
      activeTypingMs,
      recoveryDurationMs,
      correctionOverheadMs,
      correctionOverheadPct,
      recommendedMaxWpm,
      verificationSaturated,
      timingCV: timingDistribution.timingCV ?? calculateCoefficientOfVariation(interKeyDelaysMs),
      timingDistribution,
      rawAccuracy: rawComputed.accuracy,
      firstAttemptAccuracy: rawComputed.accuracy,
      finalAccuracy: finalComputed.accuracy,
      rawCorrect: rawComputed.correct,
      rawDenominator: rawComputed.total,
      finalCorrect: finalComputed.correct,
      finalDenominator: finalComputed.total,
      expectedChars: scalars.length,
      attemptedChars,
      verifiedEnteredChars: totalVerifiedEnteredChars,
      verifiedChars: verified ? Array.from(verifiedTail).length : 0,
      errorsIntroduced,
      intentionalMistakes: errorsIntroduced,
      accidentalMismatches,
      errorsCorrected,
      uncorrectedErrors: Math.max(0, errorsIntroduced - errorsCorrected),
      correctionDelayMs,
      pauseDurationMs,
      burstCount,
      shortPauseCount,
      longPauseCount,
      meanInsertLatencyMs,
      maxInsertLatencyMs,
      deliveredChars: Array.from(currentTail).length,
      elapsedMs,
      verified,
      timeline: [...timeline],
      error,
    }
  }

  function finish(status: 'completed' | 'stopped' | 'failed', verified = false, error?: string) {
    if (terminal) return
    terminal = true
    if (status !== 'completed') abort.abort()
    if (resumeWaiter) {
      const wake = resumeWaiter
      resumeWaiter = null
      wake()
    }
    onUpdate(snapshot(status, verified, error))
  }

  async function waitIfPaused(): Promise<boolean> {
    if (!pauseRequested || terminal || abort.signal.aborted) return !terminal && !abort.signal.aborted
    pauseRequested = false
    pausedAt = now()
    onUpdate(snapshot('paused'))
    await new Promise<void>((resolve) => {
      resumeWaiter = resolve
    })
    if (terminal || abort.signal.aborted) return false
    if (pausedAt !== null) {
      pausedTotal += Math.max(0, now() - pausedAt)
      pausedAt = null
    }
    onUpdate(snapshot('running'))
    return true
  }

  async function emitChar(
    ch: string,
    charForTiming: string,
    phaseKind: 'gross' | 'correction',
  ): Promise<void> {
    const sample =
      phaseKind === 'gross'
        ? consistency.nextDelay(charForTiming)
        : correctionConsistency.nextDelay(charForTiming)
    if (phaseKind === 'gross') {
      if (sample.pauseMs > 0) {
        pauseDurationMs += sample.pauseMs
        if (sample.pauseKind === 'long') longPauseCount++
        else if (sample.pauseKind === 'short') shortPauseCount++
        pushEvent('pause', `Paused ${Math.round(sample.pauseMs)} ms`)
      }
      if (sample.inBurst && !lastBurstLogged) {
        burstCount++
        pushEvent('burst', 'Typing burst')
      }
      lastBurstLogged = sample.inBurst
    }

    let waitMs: number
    if (phaseKind === 'gross') {
      // Only compensate I/O latency when verification latency stays below the requested cadence;
      // enforce a non-zero cooldown floor when real I/O latency is present to prevent catch-up bursts.
      const minSafeWaitMs = lastInsertIoMs > 0
        ? Math.max(config.minIntervalFloorMs ?? 20, lastInsertIoMs * 0.35)
        : 1
      const maxDeficitCarryMs = lastInsertIoMs > 0
        ? Math.min(sample.delayMs, 40)
        : Math.max(sample.delayMs * 2, 160)
      if (grossTypingMs - grossScheduleTargetMs > maxDeficitCarryMs) {
        grossScheduleTargetMs = grossTypingMs - maxDeficitCarryMs
      }
      grossScheduleTargetMs += sample.delayMs
      waitMs = Math.max(minSafeWaitMs, grossScheduleTargetMs - grossTypingMs)
    } else {
      const minSafeWaitMs = lastInsertIoMs > 0 ? Math.max(20, lastInsertIoMs * 0.35) : 1
      waitMs = Math.max(minSafeWaitMs, sample.delayMs - lastInsertIoMs)
    }

    const stepStartActive = activeElapsed()
    await sleep(waitMs, abort.signal)
    if (!(await waitIfPaused())) return

    const ioStartActive = activeElapsed()
    const confirmed = await driver.insertText(ch, abort.signal)
    if (terminal || abort.signal.aborted) return
    const stepEndActive = activeElapsed()

    const insertIoMs = Math.max(0, stepEndActive - ioStartActive)
    insertLatenciesMs.push(insertIoMs)
    lastInsertIoMs = lastInsertIoMs === 0 ? insertIoMs : lastInsertIoMs * 0.6 + insertIoMs * 0.4

    if (confirmed !== ch) {
      throw new Error(`Inserted text mismatch: expected ${JSON.stringify(ch)}, got ${JSON.stringify(confirmed)}.`)
    }
    verifiedEnteredChars += Array.from(confirmed).length
    currentTail += confirmed

    const stepDurationMs = Math.max(0, stepEndActive - stepStartActive)
    if (phaseKind === 'gross') {
      grossTypingMs += stepDurationMs
      grossCharsTyped++
      interKeyDelaysMs.push(stepDurationMs)
    } else {
      correctionOverheadMs += stepDurationMs
    }
  }

  async function run() {
    onUpdate(snapshot('running'))
    try {
      let i = 0
      while (i < scalars.length) {
        if (!(await waitIfPaused())) return
        const expected = scalars[i]!
        const next = scalars[i + 1]

        // Never introduce typos on newlines to keep line breaks deterministic
        const shouldTypo = expected !== '\n' && plan.typoProbability > 0 && rng() < plan.typoProbability

        if (!shouldTypo) {
          rawTypedStream += expected
          await emitChar(expected, expected, 'gross')
          if (terminal || abort.signal.aborted) return
          onUpdate(snapshot('running'))
          i++
          continue
        }

        const typoType: TypoType = pickTypoType(expected, next, rng)
        const willCorrect =
          config.accuracy.correctionEnabled && rng() < plan.effectiveCorrectionProbability
        errorsIntroduced++

        let typedWrong = ''
        let consumed = 1
        let intendedSegment = expected

        if (typoType === 'transposition' && next !== undefined) {
          typedWrong = next + expected
          intendedSegment = expected + next
          consumed = 2
        } else if (typoType === 'adjacent' || typoType === 'substitution') {
          typedWrong = generateWrongChar(expected, typoType, rng)
        } else if (typoType === 'insertion') {
          typedWrong = expected + generateWrongChar(expected, 'adjacent', rng)
        } else {
          // omission
          typedWrong = ''
        }

        rawTypedStream += typedWrong
        pushEvent('typo', `${typoType} at #${i + 1}`)

        for (const ch of Array.from(typedWrong)) {
          await emitChar(ch, ch, 'gross')
          if (terminal || abort.signal.aborted) return
        }

        // Optional 1-char lookahead before noticing the typo (when correcting and next char exists)
        let lookaheadText = ''
        if (willCorrect && i + consumed < scalars.length && rng() < 0.45) {
          const look = scalars[i + consumed]!
          if (look !== '\n') {
            lookaheadText = look
            rawTypedStream += look
            await emitChar(look, look, 'gross')
            if (terminal || abort.signal.aborted) return
          }
        }

        if (willCorrect) {
          const jitterDelay = Math.max(
            20,
            config.accuracy.correctionDelayMs * (0.75 + rng() * 0.55),
          )
          correctionDelaysMs.push(jitterDelay)
          const corrStartActive = activeElapsed()
          await sleep(jitterDelay, abort.signal)
          if (!(await waitIfPaused())) return

          const suffixToDelete = typedWrong + lookaheadText
          const deleteScalars = Array.from(suffixToDelete).length
          if (deleteScalars > 0) {
            const deleted = await driver.deleteBack(deleteScalars, suffixToDelete, abort.signal)
            if (terminal || abort.signal.aborted) return
            if (deleted !== deleteScalars) {
              throw new Error(`Correction verification failed: expected to delete ${deleteScalars} chars, deleted ${deleted}.`)
            }
            const tailScalars = Array.from(currentTail)
            currentTail = tailScalars.slice(0, tailScalars.length - deleteScalars).join('')
          }
          correctionOverheadMs += Math.max(0, activeElapsed() - corrStartActive)

          const retype = intendedSegment + lookaheadText
          for (const ch of Array.from(retype)) {
            await emitChar(ch, ch, 'correction')
            if (terminal || abort.signal.aborted) return
          }
          errorsCorrected++
          pushEvent('correct', `Corrected ${typoType} (${Math.round(jitterDelay)} ms)`)
          i += consumed + Array.from(lookaheadText).length
        } else {
          i += consumed
        }

        onUpdate(snapshot('running'))
      }

      if (!(await waitIfPaused())) return
      const verified = await driver.verifyFinal(currentTail, abort.signal)
      if (terminal || abort.signal.aborted) return
      if (verified !== currentTail) {
        throw new Error('Final Human Mode document verification failed.')
      }
      verifiedTail = verified
      pushEvent('complete', 'Verified final document')
      finish('completed', true)
    } catch (cause) {
      if (terminal || abort.signal.aborted) return
      const message = cause instanceof Error ? cause.message : 'Human Mode execution failed.'
      pushEvent('error', message)
      finish('failed', false, message)
    }
  }

  void run()

  return {
    pause() {
      if (terminal || pausedAt !== null) return
      pauseRequested = true
    },
    resume() {
      pauseRequested = false
      if (terminal || pausedAt === null || !resumeWaiter) return
      const wake = resumeWaiter
      resumeWaiter = null
      wake()
    },
    stop() {
      finish('stopped', false)
    },
  }
}
