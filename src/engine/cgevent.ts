import { calculateTextAccuracy, scalarEditDistance } from './accuracy.ts'
import type { Clock } from './controller.ts'
import { SpeedGovernor, type GovernorConfig, type GovernorSnapshot } from './governor.ts'
import { calculateWpm } from './metrics.ts'

export type CgEventVerificationMode = 'ax-readback' | 'dispatch-only'

export type CgEventSyncState =
  | 'SYNCHRONIZED'
  | 'VERIFYING'
  | 'MISMATCH_DETECTED'
  | 'RECOVERING'
  | 'RECOVERY_VERIFICATION'
  | 'ABORTED'

export type CgMismatchKind =
  | 'none'
  | 'missing_character'
  | 'stale_readback'
  | 'substitution'
  | 'extra_character'
  | 'prefix_divergence'
  | 'outside_prefix_mutated'
  | 'readback_unavailable'
  | 'timeout'

export interface CgMismatchEvent {
  index: number
  kind: CgMismatchKind
  expectedChar: string
  observedText: string
  recovered: boolean
}

export interface CgCharTraceEntry {
  sessionId: string
  seq: number
  intendedChar: string
  dispatchStartMs: number
  dispatchEndMs: number
  dispatchResult: string
  axReadbackTimestampMs?: number | null
  axValueObserved?: string | null
  managedPrefixAfter: string
  verificationLatencyMs: number
  verificationResult: string
  syncState: string
  queueDepth: number
  governorIntervalMs: number
  recoveryStartMs?: number | null
  recoveryEndMs?: number | null
  mismatchKind: string
}

export interface NativeCgDispatchTelemetry {
  sessionId?: string
  charEventObjectsCreated: number
  charEventConstructionFailures: number
  charDownPostInvoked: number
  charUpPostInvoked: number
  modifierDownObjectsCreated: number
  modifierDownPostInvoked: number
  modifierUpObjectsCreated: number
  modifierUpPostInvoked: number
  modifierCleanupAttempted: number
  modifierCleanupObjectsCreated: number
  modifierCleanupConstructionFailures: number
  modifierCleanupPostInvoked: number
  modifierPossiblyHeldAfterExit: boolean
  postAbortCharKeyDownAttempts: number
  postAbortCharUpCleanupAttempts: number
  postAbortModifierCleanupAttempts: number
  postAcknowledgedByTarget: boolean
  modifierReleaseAcknowledged: boolean
  syncState?: CgEventSyncState | string
  verifiedPrefixLen?: number
  accidentalMismatches?: number
  staleReadbackDetections?: number
  readbackTimeouts?: number
  correctionsAttempted?: number
  correctionsVerified?: number
  correctionsFailed?: number
  recoveryCharsVerified?: number
  backspacePostInvoked?: number
  recoveryCharDownPostInvoked?: number
  recoveryCharUpPostInvoked?: number
  totalRecoveryDurationMs?: number
  meanVerifyLatencyMs?: number | null
  verifyLatencyP50Ms?: number | null
  verifyLatencyP95Ms?: number | null
  verifyLatencyP99Ms?: number | null
  recommendedMaxWpm?: number | null
  saturated?: boolean
  lastMismatchKind?: string
  lastMismatchPosition?: number
  abortReason?: string
  charTraces?: CgCharTraceEntry[]
}

export interface CgEventKeystrokeReceipt {
  dispatched: boolean
  verification: CgEventVerificationMode
  confirmedText?: string
  latencyMs?: number
  syncState?: CgEventSyncState
  expectedPrefix?: string
  observedText?: string
  mismatchKind?: CgMismatchKind
  mismatchPosition?: number
  telemetry?: NativeCgDispatchTelemetry
}

export interface CgEventRecoveryReceipt {
  recovered: boolean
  syncState: CgEventSyncState
  correctionsAttempted: number
  correctionsVerified: number
  observedText?: string
  recoveryDurationMs: number
  abortReason?: string
  telemetry?: NativeCgDispatchTelemetry
}

export interface CgEventFinalReceipt {
  matched: boolean
  verification: CgEventVerificationMode
  observedTail?: string
  telemetry?: NativeCgDispatchTelemetry
}

export interface CgEventDriver {
  sendKey(char: string, signal: AbortSignal): Promise<CgEventKeystrokeReceipt>
  recoverMismatch?(expectedText: string, signal: AbortSignal): Promise<CgEventRecoveryReceipt>
  verifyFinal?(expectedText: string, signal: AbortSignal): Promise<CgEventFinalReceipt>
  releaseModifiers?(): Promise<NativeCgDispatchTelemetry | void> | NativeCgDispatchTelemetry | void
  onPause?(): Promise<void> | void
}

export type CgEventStatus = 'running' | 'paused' | 'completed' | 'stopped' | 'failed'

export interface CgEventAccuracyStats {
  targetAccuracy: number
  firstAttemptAccuracy: number | null
  intentionalMistakes: number
  accidentalMismatches: number
  correctionsAttempted: number
  correctionsVerified: number
  unresolvedErrors: number
  finalTextAccuracy: number | null
}

export interface CgEventMeasurement {
  status: CgEventStatus
  syncState: CgEventSyncState
  total: number
  dispatched: number
  verified: number
  rejected: number
  unverified: number
  verificationMode: CgEventVerificationMode | 'mixed' | 'none'
  elapsedMs: number
  typingMs: number
  recoveryMs: number
  dispatchWpm: number | null
  verifiedProgressWpm: number | null
  finalAcceptedWpm: number | null
  verifiedWpm: number | null
  accuracyStats: CgEventAccuracyStats
  expectedPrefix: string
  observedText: string
  mismatchHistory: CgMismatchEvent[]
  governor: GovernorSnapshot
  meanKeyLatencyMs: number | null
  maxKeyLatencyMs: number | null
  telemetry?: NativeCgDispatchTelemetry
  abortReason?: string
  error?: string
}

export interface CgEventController {
  pause(): void
  resume(): void
  stop(): void
}

export interface CgEventOptions {
  clock?: Clock
  validateCharacters?: boolean
}

const US_ANSI_ASCII_CHARS = new Set(
  Array.from(
    'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()-_=+[{]}\\|;:\'",<.>/?`~ \n\t',
  ),
)

export function isSupportedCgEventChar(char: string): boolean {
  return US_ANSI_ASCII_CHARS.has(char)
}

export interface CharacterValidationResult {
  valid: boolean
  unsupported: Array<{ index: number; char: string; codePoint: string }>
}

export function validateCgEventText(text: string): CharacterValidationResult {
  const scalars = Array.from(text)
  const unsupported: CharacterValidationResult['unsupported'] = []
  for (let i = 0; i < scalars.length; i++) {
    const ch = scalars[i]
    if (!ch || !isSupportedCgEventChar(ch)) {
      const cp = ch ? `U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}` : 'U+0000'
      unsupported.push({ index: i, char: ch ?? '', codePoint: cp })
    }
  }
  return { valid: unsupported.length === 0, unsupported }
}

const browserClock: Clock = {
  now: () => performance.now(),
  schedule(callback, ms) {
    const id = setTimeout(callback, Math.max(1, Math.ceil(ms)))
    return () => clearTimeout(id)
  },
}

export function startCgEventTyping(
  text: string,
  governorConfig: GovernorConfig,
  driver: CgEventDriver,
  onUpdate: (state: CgEventMeasurement) => void,
  options: CgEventOptions = {},
): CgEventController {
  const scalars = Array.from(text)
  if (!scalars.length) {
    throw new Error('A non-empty passage is required.')
  }
  if (options.validateCharacters !== false) {
    const check = validateCgEventText(text)
    if (!check.valid) {
      const first = check.unsupported[0]
      throw new Error(
        `Unsupported character for US ANSI CGEvent mapping at index ${first?.index ?? 0}: ${first?.char ?? ''} (${first?.codePoint ?? ''}).`,
      )
    }
  }

  const governor = new SpeedGovernor(governorConfig)
  const clock = options.clock ?? browserClock
  const abort = new AbortController()

  let syncState: CgEventSyncState = 'SYNCHRONIZED'
  let cursorIndex = 0
  let dispatched = 0
  let verified = 0
  let rejected = 0
  let attemptedSlots = 0
  let firstAttemptCorrect = 0
  let accidentalMismatches = 0
  let localCorrectionsAttempted = 0
  let localCorrectionsVerified = 0
  let unresolvedErrors = 0
  let observedText = ''
  let sawAxReadback = false
  let sawDispatchOnly = false
  let latencySum = 0
  let maxLatency = 0
  let latestTelemetry: NativeCgDispatchTelemetry | undefined
  let abortReason: string | undefined
  let status: CgEventStatus = 'running'
  let writing = false
  let recovering = false
  let pauseRequested = false
  let cancelTimer: (() => void) | undefined
  let generation = 0
  const mismatchHistory: CgMismatchEvent[] = []

  governor.startClock(clock.now())

  function clearScheduled() {
    generation++
    cancelTimer?.()
    cancelTimer = undefined
  }

  function snapshot(curStatus: CgEventStatus, error?: string): CgEventMeasurement {
    const now = clock.now()
    const gov = governor.snapshot(now)
    const mode: CgEventMeasurement['verificationMode'] =
      sawAxReadback && sawDispatchOnly
        ? 'mixed'
        : sawAxReadback
          ? 'ax-readback'
          : sawDispatchOnly
            ? 'dispatch-only'
            : 'none'

    const expectedPrefix = scalars.slice(0, cursorIndex).join('')
    const compareTarget =
      curStatus === 'completed'
        ? text
        : scalars.slice(0, Math.max(cursorIndex, attemptedSlots)).join('')

    const correctionsAttempted = latestTelemetry?.correctionsAttempted ?? localCorrectionsAttempted
    const correctionsVerified = latestTelemetry?.correctionsVerified ?? localCorrectionsVerified
    const firstAttemptAccuracy =
      sawAxReadback && attemptedSlots > 0 ? (firstAttemptCorrect / attemptedSlots) * 100 : null
    const finalTextAccuracy =
      sawAxReadback && compareTarget.length > 0
        ? calculateTextAccuracy(compareTarget, observedText).accuracy
        : null

    const verifiedProgressWpm =
      sawAxReadback && verified > 0 ? calculateWpm(verified, gov.activeElapsedMs) : null
    const finalAcceptedWpm =
      curStatus === 'completed' && sawAxReadback && verified > 0
        ? calculateWpm(verified, gov.activeElapsedMs)
        : null

    return {
      status: curStatus,
      syncState,
      total: scalars.length,
      dispatched,
      verified,
      rejected,
      unverified: Math.max(0, dispatched - verified),
      verificationMode: mode,
      elapsedMs: gov.activeElapsedMs,
      typingMs: gov.typingElapsedMs,
      recoveryMs: gov.recoveryElapsedMs,
      dispatchWpm: gov.actualDispatchWpm,
      verifiedProgressWpm,
      finalAcceptedWpm,
      verifiedWpm: verifiedProgressWpm,
      accuracyStats: {
        targetAccuracy: 100,
        firstAttemptAccuracy,
        intentionalMistakes: 0,
        accidentalMismatches,
        correctionsAttempted,
        correctionsVerified,
        unresolvedErrors,
        finalTextAccuracy,
      },
      expectedPrefix,
      observedText,
      mismatchHistory: [...mismatchHistory],
      governor: gov,
      meanKeyLatencyMs: dispatched > 0 ? latencySum / dispatched : null,
      maxKeyLatencyMs: dispatched > 0 ? maxLatency : null,
      telemetry: latestTelemetry,
      abortReason: abortReason ?? latestTelemetry?.abortReason,
      error,
    }
  }

  function finish(nextStatus: 'completed' | 'stopped' | 'failed', error?: string) {
    if (abort.signal.aborted) return
    pauseRequested = false
    status = nextStatus
    if (nextStatus === 'stopped') {
      syncState = 'ABORTED'
      abortReason = abortReason ?? 'stopped'
    } else if (nextStatus === 'failed') {
      syncState = 'ABORTED'
      abortReason = abortReason ?? error ?? 'failed'
    }
    governor.pauseClock(clock.now())
    clearScheduled()
    abort.abort()
    void Promise.resolve(driver.releaseModifiers?.())
      .then((res) => {
        if (res && typeof res === 'object') latestTelemetry = res
      })
      .catch(() => {})
    onUpdate(snapshot(nextStatus, error))
  }

  async function runRecovery(
    intendedText: string,
    slotIndex: number,
    expectedChar: string,
    kind: CgMismatchKind,
    initialObserved: string,
  ): Promise<boolean> {
    if (!driver.recoverMismatch) {
      rejected++
      unresolvedErrors = Math.max(1, scalarEditDistance(Array.from(intendedText), Array.from(initialObserved)))
      mismatchHistory.push({
        index: slotIndex,
        kind,
        expectedChar,
        observedText: initialObserved,
        recovered: false,
      })
      finish(
        'failed',
        `AX readback mismatch at index ${slotIndex}: expected '${expectedChar}', observed '${initialObserved}'.`,
      )
      return false
    }

    recovering = true
    syncState = 'RECOVERING'
    governor.pauseRecovery(clock.now())
    clearScheduled()
    onUpdate(snapshot('running'))

    try {
      const rec = await driver.recoverMismatch(intendedText, abort.signal)
      if (rec.telemetry) latestTelemetry = rec.telemetry
      if (abort.signal.aborted) return false

      localCorrectionsAttempted += Math.max(1, rec.correctionsAttempted)
      if (rec.recovered) {
        localCorrectionsVerified += Math.max(1, rec.correctionsVerified)
      }
      if (rec.observedText !== undefined) {
        observedText = rec.observedText
      }

      if (rec.recovered && rec.syncState === 'SYNCHRONIZED') {
        syncState = 'SYNCHRONIZED'
        observedText = intendedText
        governor.resumeRecovery(clock.now())
        mismatchHistory.push({
          index: slotIndex,
          kind,
          expectedChar,
          observedText: initialObserved,
          recovered: true,
        })
        return true
      }

      const finalObs = rec.observedText ?? initialObserved
      unresolvedErrors = Math.max(1, scalarEditDistance(Array.from(intendedText), Array.from(finalObs)))
      rejected = unresolvedErrors
      syncState = 'ABORTED'
      abortReason = rec.abortReason ?? `recovery_failed_${kind}`
      mismatchHistory.push({
        index: slotIndex,
        kind,
        expectedChar,
        observedText: finalObs,
        recovered: false,
      })
      governor.resumeRecovery(clock.now())
      finish(
        'failed',
        `Desynchronization recovery aborted (${abortReason}): expected '${intendedText}', observed '${finalObs}'.`,
      )
      return false
    } catch (err) {
      if (abort.signal.aborted) return false
      unresolvedErrors = Math.max(1, unresolvedErrors)
      rejected = Math.max(rejected, 1)
      syncState = 'ABORTED'
      governor.resumeRecovery(clock.now())
      finish('failed', err instanceof Error ? err.message : 'CGEvent recovery failed.')
      return false
    } finally {
      recovering = false
    }
  }

  async function finalizeCompletion() {
    if (abort.signal.aborted) return
    if (driver.verifyFinal) {
      try {
        syncState = 'VERIFYING'
        const finalRes = await driver.verifyFinal(text, abort.signal)
        if (finalRes.telemetry) latestTelemetry = finalRes.telemetry
        if (abort.signal.aborted) return
        if (finalRes.verification === 'ax-readback') {
          if (!finalRes.matched) {
            const observed = finalRes.observedTail ?? observedText
            observedText = observed
            if (driver.recoverMismatch) {
              accidentalMismatches++
              const fixed = await runRecovery(
                text,
                Math.max(0, scalars.length - 1),
                scalars[scalars.length - 1] ?? '',
                'prefix_divergence',
                observed,
              )
              if (!fixed) return
            } else {
              rejected++
              unresolvedErrors = Math.max(1, scalarEditDistance(scalars, Array.from(observed)))
              finish(
                'failed',
                `Final document mismatch: expected '${text}', observed '${finalRes.observedTail ?? ''}'.`,
              )
              return
            }
          }
          sawAxReadback = true
          sawDispatchOnly = false
          syncState = 'SYNCHRONIZED'
          observedText = text
          verified = scalars.length
        }
      } catch (err) {
        if (abort.signal.aborted) return
        finish('failed', err instanceof Error ? err.message : 'Final CGEvent document verification failed.')
        return
      }
    } else {
      syncState = 'SYNCHRONIZED'
    }
    finish('completed')
  }

  async function dispatchNext() {
    if (abort.signal.aborted || status !== 'running' || writing || recovering) return
    // Strictly prevent any new character dispatch unless synchronized
    if (syncState !== 'SYNCHRONIZED') return
    if (cursorIndex >= scalars.length) {
      await finalizeCompletion()
      return
    }

    const delayMs = governor.nextDelayMs(clock.now())
    if (delayMs > 0) {
      const token = ++generation
      cancelTimer = clock.schedule(() => {
        if (token !== generation || abort.signal.aborted || status !== 'running') return
        void dispatchNext()
      }, delayMs)
      return
    }

    const ch = scalars[cursorIndex]
    if (!ch) {
      await finalizeCompletion()
      return
    }

    try {
      governor.authorizeAndRecordDispatch(clock.now())
    } catch (err) {
      finish('failed', err instanceof Error ? err.message : 'Speed governor aborted delivery.')
      return
    }

    writing = true
    syncState = 'VERIFYING'
    const slotIdx = cursorIndex
    const intendedUpToSlot = scalars.slice(0, slotIdx + 1).join('')
    if (attemptedSlots <= slotIdx) {
      attemptedSlots = slotIdx + 1
    }

    const t0 = clock.now()
    let needsRecovery: { kind: CgMismatchKind; observed: string } | null = null

    try {
      const receipt = await driver.sendKey(ch, abort.signal)
      if (receipt.telemetry) latestTelemetry = receipt.telemetry
      if (abort.signal.aborted) return

      const keyLatency = receipt.latencyMs ?? Math.max(0, clock.now() - t0)
      latencySum += keyLatency
      maxLatency = Math.max(maxLatency, keyLatency)

      if (receipt.dispatched) {
        dispatched++
      }

      if (receipt.verification === 'ax-readback') {
        sawAxReadback = true
        const syncMismatch =
          receipt.syncState === 'MISMATCH_DETECTED' ||
          receipt.syncState === 'ABORTED' ||
          !receipt.dispatched ||
          receipt.confirmedText !== ch

        if (receipt.syncState === 'ABORTED') {
          const obs = receipt.observedText ?? observedText
          observedText = obs
          unresolvedErrors = Math.max(1, scalarEditDistance(Array.from(intendedUpToSlot), Array.from(obs)))
          rejected = unresolvedErrors
          syncState = 'ABORTED'
          finish(
            'failed',
            `AX synchronization aborted at index ${slotIdx} (${receipt.mismatchKind ?? 'aborted'}): expected '${ch}', observed '${obs}'.`,
          )
          return
        }

        if (!syncMismatch) {
          syncState = 'SYNCHRONIZED'
          observedText = intendedUpToSlot
          cursorIndex++
          verified++
          firstAttemptCorrect++
        } else {
          syncState = 'MISMATCH_DETECTED'
          accidentalMismatches++
          const obs =
            receipt.observedText ??
            scalars.slice(0, slotIdx).join('') + (receipt.confirmedText ?? '')
          observedText = obs
          needsRecovery = {
            kind: receipt.mismatchKind ?? (receipt.dispatched ? 'substitution' : 'prefix_divergence'),
            observed: obs,
          }
        }
      } else {
        if (!receipt.dispatched) {
          rejected++
          finish('failed', `Target rejected character '${ch}' at index ${slotIdx}.`)
          return
        }
        sawDispatchOnly = true
        syncState = 'SYNCHRONIZED'
        cursorIndex++
      }
    } catch (err) {
      if (abort.signal.aborted) return
      finish('failed', err instanceof Error ? err.message : 'CGEvent delivery failed.')
      return
    } finally {
      writing = false
    }

    if (needsRecovery) {
      const recovered = await runRecovery(
        intendedUpToSlot,
        slotIdx,
        ch,
        needsRecovery.kind,
        needsRecovery.observed,
      )
      if (!recovered || abort.signal.aborted) return
      cursorIndex++
      verified = Math.max(verified, cursorIndex)
    }

    if (cursorIndex >= scalars.length) {
      await finalizeCompletion()
      return
    }

    if (pauseRequested) {
      pauseRequested = false
      status = 'paused'
      governor.pauseClock(clock.now())
      clearScheduled()
      onUpdate(snapshot('paused'))
      void Promise.resolve(driver.onPause?.()).catch(() => {})
      return
    }

    onUpdate(snapshot('running'))
    const nextDelay = governor.nextDelayMs(clock.now())
    const token = ++generation
    cancelTimer = clock.schedule(() => {
      if (token !== generation || abort.signal.aborted || status !== 'running') return
      void dispatchNext()
    }, nextDelay)
  }

  onUpdate(snapshot('running'))
  void dispatchNext()

  return {
    pause() {
      if (abort.signal.aborted || status !== 'running') return
      if (writing || recovering) {
        pauseRequested = true
        return
      }
      status = 'paused'
      governor.pauseClock(clock.now())
      clearScheduled()
      onUpdate(snapshot('paused'))
      void Promise.resolve(driver.onPause?.()).catch(() => {})
    },
    resume() {
      pauseRequested = false
      if (abort.signal.aborted || status !== 'paused') return
      status = 'running'
      governor.resumeClock(clock.now())
      onUpdate(snapshot('running'))
      void dispatchNext()
    },
    stop() {
      finish('stopped')
    },
  }
}
