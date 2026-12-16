export type ConsistencyLevel = 'uniform' | 'high' | 'medium' | 'low'

export interface ConsistencySample {
  delayMs: number
  pauseMs: number
  pauseKind: 'none' | 'short' | 'long'
  inBurst: boolean
}

export interface TimingDistributionSummary {
  sampleCount: number
  meanIntervalMs: number | null
  stdDevMs: number | null
  timingCV: number | null
  minIntervalMs: number | null
  maxIntervalMs: number | null
  p95IntervalMs: number | null
  pauseDurationMs: number
  burstCount: number
  shortPauseCount: number
  longPauseCount: number
}

interface ConsistencyProfile {
  /** AR(1) persistence across characters/words */
  phi: number
  /** Word/sentence drift standard deviation */
  wordSigma: number
  /** Per-keystroke jitter standard deviation */
  charSigma: number
  /** Burst entry probability at word boundaries */
  burstChance: number
  /** Burst speed multiplier (< 1 = faster) */
  burstScale: number
  /** Non-burst multiplier (> 1) balancing burstScale so expected cadence stays near 1.0 */
  steadyScale: number
  /** Short pause probability on spaces/punctuation */
  shortPauseChance: number
  /** Short pause multiplier range relative to baseIntervalMs */
  shortPauseFactorRange: [number, number]
  /** Long pause probability on sentence breaks */
  longPauseChance: number
  /** Long pause multiplier range relative to baseIntervalMs */
  longPauseFactorRange: [number, number]
}

const PROFILES: Record<ConsistencyLevel, ConsistencyProfile> = {
  uniform: {
    phi: 0,
    wordSigma: 0,
    charSigma: 0,
    burstChance: 0,
    burstScale: 1,
    steadyScale: 1,
    shortPauseChance: 0,
    shortPauseFactorRange: [0, 0],
    longPauseChance: 0,
    longPauseFactorRange: [0, 0],
  },
  high: {
    phi: 0.72,
    wordSigma: 0.05,
    charSigma: 0.06,
    burstChance: 0.15,
    burstScale: 0.9,
    steadyScale: 1.02,
    shortPauseChance: 0.04,
    shortPauseFactorRange: [0.45, 0.95],
    longPauseChance: 0.01,
    longPauseFactorRange: [1.4, 2.5],
  },
  medium: {
    phi: 0.78,
    wordSigma: 0.14,
    charSigma: 0.13,
    burstChance: 0.35,
    burstScale: 0.82,
    steadyScale: 1.08,
    shortPauseChance: 0.12,
    shortPauseFactorRange: [0.65, 1.5],
    longPauseChance: 0.04,
    longPauseFactorRange: [2.1, 4.2],
  },
  low: {
    phi: 0.82,
    wordSigma: 0.25,
    charSigma: 0.22,
    burstChance: 0.5,
    burstScale: 0.72,
    steadyScale: 1.12,
    shortPauseChance: 0.2,
    shortPauseFactorRange: [0.85, 2.1],
    longPauseChance: 0.08,
    longPauseFactorRange: [3.0, 6.2],
  },
}

function sampleNormal(rng: () => number): number {
  const u1 = Math.max(1e-7, rng())
  const u2 = rng()
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
  return Math.max(-2.5, Math.min(2.5, z))
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function calculateCoefficientOfVariation(values: readonly number[]): number | null {
  if (values.length < 2) return null
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  if (mean <= 0) return null
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length
  return Math.sqrt(variance) / mean
}

export function summarizeTimingDistribution(
  intervalsMs: readonly number[],
  counters?: {
    pauseDurationMs?: number
    burstCount?: number
    shortPauseCount?: number
    longPauseCount?: number
  },
): TimingDistributionSummary {
  const count = intervalsMs.length
  if (count === 0) {
    return {
      sampleCount: 0,
      meanIntervalMs: null,
      stdDevMs: null,
      timingCV: null,
      minIntervalMs: null,
      maxIntervalMs: null,
      p95IntervalMs: null,
      pauseDurationMs: counters?.pauseDurationMs ?? 0,
      burstCount: counters?.burstCount ?? 0,
      shortPauseCount: counters?.shortPauseCount ?? 0,
      longPauseCount: counters?.longPauseCount ?? 0,
    }
  }
  const sorted = [...intervalsMs].sort((a, b) => a - b)
  const mean = intervalsMs.reduce((a, b) => a + b, 0) / count
  const variance = intervalsMs.reduce((acc, v) => acc + (v - mean) ** 2, 0) / count
  const stdDev = Math.sqrt(variance)
  const p95Idx = Math.min(count - 1, Math.max(0, Math.ceil(count * 0.95) - 1))
  return {
    sampleCount: count,
    meanIntervalMs: mean,
    stdDevMs: stdDev,
    timingCV: mean > 0 ? stdDev / mean : null,
    minIntervalMs: sorted[0] ?? null,
    maxIntervalMs: sorted[count - 1] ?? null,
    p95IntervalMs: sorted[p95Idx] ?? null,
    pauseDurationMs: counters?.pauseDurationMs ?? 0,
    burstCount: counters?.burstCount ?? 0,
    shortPauseCount: counters?.shortPauseCount ?? 0,
    longPauseCount: counters?.longPauseCount ?? 0,
  }
}

export class ConsistencyEngine {
  private readonly baseIntervalMs: number
  private readonly minIntervalFloorMs: number
  private readonly profile: ConsistencyProfile
  private readonly level: ConsistencyLevel
  private readonly rng: () => number
  private tempoMultiplier = 1.0
  private burstRemaining = 0
  private prevChar = ''
  private scheduledTotalMs = 0
  private emittedCount = 0

  constructor(
    targetWpm: number,
    level: ConsistencyLevel,
    rng: () => number = Math.random,
    minIntervalFloorMs = 20,
  ) {
    this.minIntervalFloorMs = Math.max(1, minIntervalFloorMs)
    this.baseIntervalMs = Math.max(this.minIntervalFloorMs, 12_000 / targetWpm)
    this.level = level
    this.profile = PROFILES[level]
    this.rng = rng
  }

  nextDelay(char: string): ConsistencySample {
    if (this.level === 'uniform') {
      const delayMs = Math.max(this.minIntervalFloorMs, this.baseIntervalMs)
      this.emittedCount++
      this.scheduledTotalMs += delayMs
      this.prevChar = char
      return { delayMs, pauseMs: 0, pauseKind: 'none', inBurst: false }
    }

    const p = this.profile
    const isBoundary = this.prevChar === ' ' || this.prevChar === '\n' || this.prevChar === ''
    const isSentenceBreak =
      this.prevChar === '.' || this.prevChar === '!' || this.prevChar === '?' || this.prevChar === '\n'

    // Drift local speed state around an equilibrium nudged softly to preserve expected mean cadence
    if (isBoundary || this.rng() < 0.2) {
      const debtMs = this.scheduledTotalMs - this.emittedCount * this.baseIntervalMs
      const equilibrium = clamp(1.0 - debtMs / (14 * this.baseIntervalMs), 0.8, 1.2)
      const zWord = sampleNormal(this.rng)
      this.tempoMultiplier = clamp(
        p.phi * this.tempoMultiplier + (1 - p.phi) * equilibrium + p.wordSigma * zWord,
        0.55,
        1.7,
      )
      if (this.burstRemaining === 0 && this.rng() < p.burstChance) {
        this.burstRemaining = 3 + Math.floor(this.rng() * 5)
      }
    }

    const inBurst = this.burstRemaining > 0
    if (inBurst) this.burstRemaining--

    // Zero-mean motor adjustments around 1.0
    let motorFactor = 1.0
    if (char === this.prevChar) motorFactor *= 0.88
    else if (char === ' ') motorFactor *= 0.96
    else if (/[A-Z!@#$%^&*()_+{}|:"<>?]/.test(char)) motorFactor *= 1.14
    else motorFactor *= 1.02

    const burstFactor = inBurst ? p.burstScale : p.steadyScale
    const jitter = 1 + p.charSigma * sampleNormal(this.rng)
    const rawKeystroke =
      this.baseIntervalMs * this.tempoMultiplier * burstFactor * motorFactor * jitter

    const minDelay = Math.max(this.minIntervalFloorMs, this.baseIntervalMs * 0.4)
    const maxDelay = Math.min(2800, Math.max(minDelay, this.baseIntervalMs * 4.2))
    let delayMs = clamp(rawKeystroke, minDelay, maxDelay)
    let pauseMs = 0
    let pauseKind: 'none' | 'short' | 'long' = 'none'

    // Scale pause durations proportionally to baseIntervalMs so cadence holds from 20 to 150 WPM
    if (isSentenceBreak && this.rng() < p.longPauseChance) {
      const [lo, hi] = p.longPauseFactorRange
      pauseMs = clamp(this.baseIntervalMs * (lo + this.rng() * (hi - lo)), 80, 2200)
      pauseKind = 'long'
      delayMs += pauseMs
    } else if ((char === ' ' || char === ',' || char === ';') && this.rng() < p.shortPauseChance) {
      const [lo, hi] = p.shortPauseFactorRange
      pauseMs = clamp(this.baseIntervalMs * (lo + this.rng() * (hi - lo)), 40, 1200)
      pauseKind = 'short'
      delayMs += pauseMs
    }

    this.emittedCount++
    this.scheduledTotalMs += delayMs
    this.prevChar = char

    return {
      delayMs: Math.max(this.minIntervalFloorMs, delayMs),
      pauseMs,
      pauseKind,
      inBurst,
    }
  }
}
