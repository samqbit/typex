import { calculateWpm } from './metrics.ts'

export type GovernorProfileName = 'arena' | 'standard'

export interface GovernorProfileSpec {
  readonly name: GovernorProfileName
  readonly defaultWpm: number
  readonly minWpm: number
  readonly maxWpm: number
  readonly hardMinIntervalMs: number
  readonly requiresEscalationAuthAboveWpm: number | null
  readonly defaultSafetyMarginMs: number
}

export const GOVERNOR_PROFILES: Record<GovernorProfileName, GovernorProfileSpec> = {
  arena: {
    name: 'arena',
    defaultWpm: 30,
    minWpm: 10,
    maxWpm: 40,
    hardMinIntervalMs: 300.0, // 12_000 / 40 WPM (5 chars = 1 word)
    requiresEscalationAuthAboveWpm: 30,
    defaultSafetyMarginMs: 4.0,
  },
  standard: {
    name: 'standard',
    defaultWpm: 30,
    minWpm: 20,
    maxWpm: 150,
    hardMinIntervalMs: 80.0, // 12_000 / 150 WPM
    requiresEscalationAuthAboveWpm: null,
    defaultSafetyMarginMs: 2.0,
  },
}

export type GovernorErrorCode =
  | 'invalid_speed'
  | 'exceeds_ceiling'
  | 'escalation_unauthorized'
  | 'overspeed'

export class GovernorError extends Error {
  readonly code: GovernorErrorCode
  constructor(code: GovernorErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

export interface GovernorConfig {
  profile: GovernorProfileName
  requestedWpm?: number
  authorizedEscalationWpm?: number | null
  safetyMarginMs?: number
}

export interface GovernorSnapshot {
  profile: GovernorProfileName
  requestedWpm: number
  scheduledWpm: number
  actualDispatchWpm: number | null
  cumulativeDispatchWpm: number | null
  rollingWindowWpm: number | null
  maxRollingWpm: number
  hardCeilingWpm: number
  scheduledIntervalMs: number
  minMeasuredIntervalMs: number | null
  meanMeasuredIntervalMs: number | null
  maxMeasuredIntervalMs: number | null
  dispatchedCount: number
  activeElapsedMs: number
  typingElapsedMs: number
  recoveryElapsedMs: number
}

export function validateGovernorConfig(config: GovernorConfig): {
  spec: GovernorProfileSpec
  requestedWpm: number
  safetyMarginMs: number
  scheduledIntervalMs: number
  scheduledWpm: number
} {
  const spec = GOVERNOR_PROFILES[config.profile]
  const requestedWpm = config.requestedWpm ?? spec.defaultWpm
  if (!Number.isFinite(requestedWpm) || requestedWpm < spec.minWpm) {
    throw new GovernorError(
      'invalid_speed',
      `Requested speed ${requestedWpm} WPM is below minimum ${spec.minWpm} WPM for ${spec.name} profile.`,
    )
  }
  if (requestedWpm > spec.maxWpm) {
    throw new GovernorError(
      'exceeds_ceiling',
      `Requested speed ${requestedWpm} WPM exceeds ${spec.name} ceiling of ${spec.maxWpm} WPM.`,
    )
  }
  if (
    spec.requiresEscalationAuthAboveWpm !== null &&
    requestedWpm > spec.requiresEscalationAuthAboveWpm &&
    config.authorizedEscalationWpm !== requestedWpm
  ) {
    throw new GovernorError(
      'escalation_unauthorized',
      `Speeds above default ${spec.requiresEscalationAuthAboveWpm} WPM require explicit user authorization in ${spec.name} profile.`,
    )
  }

  const safetyMarginMs = Math.max(0, config.safetyMarginMs ?? spec.defaultSafetyMarginMs)
  const nominalIntervalMs = 12_000 / requestedWpm
  const scheduledIntervalMs = Math.max(spec.hardMinIntervalMs, nominalIntervalMs) + safetyMarginMs
  const scheduledWpm = 12_000 / scheduledIntervalMs

  return { spec, requestedWpm, safetyMarginMs, scheduledIntervalMs, scheduledWpm }
}

/**
 * UI-independent typing speed governor.
 * Enforces minimum inter-character intervals, hard WPM ceiling, escalation authorization,
 * and zero catch-up bursts after pauses or scheduler jitter.
 */
export class SpeedGovernor {
  readonly spec: GovernorProfileSpec
  readonly requestedWpm: number
  readonly scheduledIntervalMs: number
  readonly scheduledWpm: number

  private static readonly ROLLING_WINDOW_MS = 5_000

  private activeElapsedOffsetMs = 0
  private activeSegmentStartMs: number | null = null
  private recoveryElapsedOffsetMs = 0
  private recoverySegmentStartMs: number | null = null
  private lastDispatchActiveMs: number | null = null
  private dispatchedCount = 0
  private maxRollingWpm = 0
  private rollingWindowWpm: number | null = null
  private intervalsMs: number[] = []
  private activeDispatchTimesMs: number[] = []

  constructor(config: GovernorConfig) {
    const validated = validateGovernorConfig(config)
    this.spec = validated.spec
    this.requestedWpm = validated.requestedWpm
    this.scheduledIntervalMs = validated.scheduledIntervalMs
    this.scheduledWpm = validated.scheduledWpm
  }

  startClock(nowMs: number): void {
    if (this.activeSegmentStartMs === null) {
      this.activeSegmentStartMs = nowMs
    }
  }

  pauseClock(nowMs: number): void {
    if (this.activeSegmentStartMs !== null) {
      this.activeElapsedOffsetMs += Math.max(0, nowMs - this.activeSegmentStartMs)
      this.activeSegmentStartMs = null
    }
    if (this.recoverySegmentStartMs !== null) {
      this.recoveryElapsedOffsetMs += Math.max(0, nowMs - this.recoverySegmentStartMs)
      this.recoverySegmentStartMs = null
    }
  }

  resumeClock(nowMs: number): void {
    if (this.activeSegmentStartMs === null && this.recoverySegmentStartMs === null) {
      this.activeSegmentStartMs = nowMs
    }
  }

  pauseRecovery(nowMs: number): void {
    if (this.activeSegmentStartMs !== null) {
      this.activeElapsedOffsetMs += Math.max(0, nowMs - this.activeSegmentStartMs)
      this.activeSegmentStartMs = null
    }
    if (this.recoverySegmentStartMs === null) {
      this.recoverySegmentStartMs = nowMs
    }
  }

  resumeRecovery(nowMs: number): void {
    if (this.recoverySegmentStartMs !== null) {
      this.recoveryElapsedOffsetMs += Math.max(0, nowMs - this.recoverySegmentStartMs)
      this.recoverySegmentStartMs = null
    }
    if (this.activeSegmentStartMs === null) {
      this.activeSegmentStartMs = nowMs
    }
  }

  typingElapsedMs(nowMs: number): number {
    if (this.activeSegmentStartMs !== null) {
      return this.activeElapsedOffsetMs + Math.max(0, nowMs - this.activeSegmentStartMs)
    }
    return this.activeElapsedOffsetMs
  }

  recoveryElapsedMs(nowMs: number): number {
    if (this.recoverySegmentStartMs !== null) {
      return this.recoveryElapsedOffsetMs + Math.max(0, nowMs - this.recoverySegmentStartMs)
    }
    return this.recoveryElapsedOffsetMs
  }

  activeElapsedMs(nowMs: number): number {
    return this.typingElapsedMs(nowMs) + this.recoveryElapsedMs(nowMs)
  }

  /**
   * Returns milliseconds until the next keystroke is permitted.
   * Never catches up past delays: shifts subsequent dispatches forward cleanly.
   */
  nextDelayMs(nowMs: number): number {
    const typing = this.typingElapsedMs(nowMs)
    const baselineTarget = (this.dispatchedCount + 1) * this.scheduledIntervalMs
    const spacingTarget = (this.lastDispatchActiveMs ?? 0) + this.scheduledIntervalMs
    const targetTypingMs = Math.max(baselineTarget, spacingTarget)
    return Math.max(0, targetTypingMs - typing)
  }

  private computeRollingWpm(timesMs: number[], activeNowMs: number): number | null {
    const cutoff = activeNowMs - SpeedGovernor.ROLLING_WINDOW_MS
    const windowTimes = timesMs.filter((t) => t >= cutoff)
    if (windowTimes.length === 0) return null
    if (windowTimes.length === 1) {
      return calculateWpm(1, Math.max(1, activeNowMs))
    }
    const spanMs = Math.max(1, activeNowMs - windowTimes[0]!)
    return calculateWpm(windowTimes.length - 1, spanMs)
  }

  /**
   * Runtime overspeed watchdog executed immediately before dispatching each character.
   */
  authorizeAndRecordDispatch(nowMs: number, measuredIntervalOverrideMs?: number): void {
    const active = this.typingElapsedMs(nowMs)
    if (this.lastDispatchActiveMs !== null) {
      const gap = measuredIntervalOverrideMs ?? active - this.lastDispatchActiveMs
      if (gap < this.spec.hardMinIntervalMs) {
        throw new GovernorError(
          'overspeed',
          `Inter-key interval ${gap.toFixed(2)} ms fell below hard minimum ${this.spec.hardMinIntervalMs.toFixed(2)} ms.`,
        )
      }
      this.intervalsMs.push(gap)
    } else {
      const initialDelay = measuredIntervalOverrideMs ?? active
      if (initialDelay < this.spec.hardMinIntervalMs) {
        throw new GovernorError(
          'overspeed',
          `Initial keystroke at ${initialDelay.toFixed(2)} ms violated hard minimum ${this.spec.hardMinIntervalMs.toFixed(2)} ms.`,
        )
      }
    }

    const projectedCount = this.dispatchedCount + 1
    const cumulativeWpm = calculateWpm(projectedCount, Math.max(1, active))
    if (cumulativeWpm !== null && cumulativeWpm > this.spec.maxWpm + 0.001) {
      throw new GovernorError(
        'overspeed',
        `Cumulative dispatch WPM (${cumulativeWpm.toFixed(2)}) exceeds ${this.spec.name} limit (${this.spec.maxWpm} WPM).`,
      )
    }

    const nextWindowTimes = [
      ...this.activeDispatchTimesMs.filter((t) => t >= active - SpeedGovernor.ROLLING_WINDOW_MS),
      active,
    ]
    const rollingWpm = this.computeRollingWpm(nextWindowTimes, active)
    if (rollingWpm !== null && rollingWpm > this.spec.maxWpm + 0.001) {
      throw new GovernorError(
        'overspeed',
        `Rolling 5s window WPM (${rollingWpm.toFixed(2)}) exceeds ${this.spec.name} limit (${this.spec.maxWpm} WPM).`,
      )
    }

    this.activeDispatchTimesMs = nextWindowTimes
    this.rollingWindowWpm = rollingWpm
    if (rollingWpm !== null) {
      this.maxRollingWpm = Math.max(this.maxRollingWpm, rollingWpm)
    }
    this.lastDispatchActiveMs = active
    this.dispatchedCount = projectedCount
  }

  snapshot(nowMs: number): GovernorSnapshot {
    const typing = this.typingElapsedMs(nowMs)
    const recovery = this.recoveryElapsedMs(nowMs)
    const active = typing + recovery
    const count = this.intervalsMs.length
    const min = count ? Math.min(...this.intervalsMs) : null
    const max = count ? Math.max(...this.intervalsMs) : null
    const mean = count ? this.intervalsMs.reduce((a, b) => a + b, 0) / count : null
    const cumulativeDispatchWpm = this.dispatchedCount > 0 ? calculateWpm(this.dispatchedCount, typing) : null
    const currentRolling =
      this.dispatchedCount > 0 ? this.computeRollingWpm(this.activeDispatchTimesMs, typing) : null
    return {
      profile: this.spec.name,
      requestedWpm: this.requestedWpm,
      scheduledWpm: this.scheduledWpm,
      actualDispatchWpm: cumulativeDispatchWpm,
      cumulativeDispatchWpm,
      rollingWindowWpm: currentRolling ?? this.rollingWindowWpm,
      maxRollingWpm: this.maxRollingWpm,
      hardCeilingWpm: this.spec.maxWpm,
      scheduledIntervalMs: this.scheduledIntervalMs,
      minMeasuredIntervalMs: min,
      meanMeasuredIntervalMs: mean,
      maxMeasuredIntervalMs: max,
      dispatchedCount: this.dispatchedCount,
      activeElapsedMs: active,
      typingElapsedMs: typing,
      recoveryElapsedMs: recovery,
    }
  }
}
