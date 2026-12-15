export const ACCURACY_PRESETS = [100, 99, 97, 95, 90] as const
export const MIN_ACCURACY = 50
export const MAX_ACCURACY = 100

export type TypoType = 'adjacent' | 'substitution' | 'transposition' | 'omission' | 'insertion'

export interface AccuracyConfig {
  /** Desired final accuracy percentage after corrections (50–100). */
  targetAccuracy: number
  /** Whether corrections are attempted after typos. */
  correctionEnabled: boolean
  /** Probability [0, 1] of correcting an introduced typo when correctionEnabled is true. */
  correctionProbability: number
  /** Base delay in ms before starting a correction. */
  correctionDelayMs: number
}

export interface AccuracyPlan {
  typoProbability: number
  effectiveCorrectionProbability: number
}

export interface ErrorEvent {
  type: TypoType
  expectedText: string
  typedText: string
  corrected: boolean
  lookaheadChars: number
  correctionDelayMs: number
}

const QWERTY_NEIGHBORS: Record<string, string> = {
  a: 'qwsz',
  b: 'vghn',
  c: 'xdfv',
  d: 'serfcx',
  e: 'wsdr',
  f: 'drtgvc',
  g: 'ftyhbv',
  h: 'gyujnb',
  i: 'ujko',
  j: 'huikmn',
  k: 'jiolm',
  l: 'kop',
  m: 'njk',
  n: 'bhjm',
  o: 'iklp',
  p: 'ol',
  q: 'wa',
  r: 'edft',
  s: 'awedxz',
  t: 'rfgy',
  u: 'yhji',
  v: 'cfgb',
  w: 'qase',
  x: 'zsdc',
  y: 'tghu',
  z: 'asx',
  '0': '9',
  '1': '2',
  '2': '13',
  '3': '24',
  '4': '35',
  '5': '46',
  '6': '57',
  '7': '68',
  '8': '79',
  '9': '80',
}

export function validAccuracy(value: number): boolean {
  return Number.isFinite(value) && value >= MIN_ACCURACY && value <= MAX_ACCURACY
}

export function computeAccuracyPlan(config: AccuracyConfig): AccuracyPlan {
  if (!validAccuracy(config.targetAccuracy)) {
    throw new RangeError(`Target accuracy must be between ${MIN_ACCURACY}% and ${MAX_ACCURACY}%.`)
  }
  if (!Number.isFinite(config.correctionProbability) || config.correctionProbability < 0 || config.correctionProbability > 1) {
    throw new RangeError('Correction probability must be between 0 and 1.')
  }
  if (!Number.isFinite(config.correctionDelayMs) || config.correctionDelayMs < 0) {
    throw new RangeError('Correction delay must be non-negative.')
  }

  let effectiveCorrection = config.correctionEnabled ? config.correctionProbability : 0
  if (config.targetAccuracy >= 100) {
    return { typoProbability: 0, effectiveCorrectionProbability: effectiveCorrection }
  }

  const desiredErrorRate = (100 - config.targetAccuracy) / 100
  // Account for transposition (~20% of typos consuming 2 chars / 2 edits -> ~1.17 factor)
  // and optional 1-char lookahead on corrected typos (~0.45 * p_c chars skipped).
  // Solve (a * p) / (1 + b * p) = r  =>  p = r / (a - r * b).
  const maxTypoProb = 0.85
  const calc = (r: number, pc: number) => {
    const a = 1.17 * (1 - pc)
    const b = 0.17 + 0.45 * pc
    const denom = a - r * b
    return denom > 0 ? r / denom : Infinity
  }

  let typoProbability = calc(desiredErrorRate, effectiveCorrection)
  if (typoProbability > maxTypoProb) {
    // If requested correction probability makes desired uncorrected error rate unreachable
    // without exceeding maxTypoProb, bound effective correction so final accuracy hits target.
    typoProbability = maxTypoProb
    const solvedPc =
      (1.17 * maxTypoProb - desiredErrorRate * (1 + 0.17 * maxTypoProb)) /
      (maxTypoProb * (1.17 + 0.45 * desiredErrorRate))
    effectiveCorrection = Math.max(0, Math.min(effectiveCorrection, solvedPc))
  }

  return { typoProbability, effectiveCorrectionProbability: effectiveCorrection }
}

export function pickTypoType(
  current: string,
  next: string | undefined,
  rng: () => number,
): TypoType {
  const canTranspose = next !== undefined && next !== current && next !== '\n'
  const r = rng()
  if (canTranspose && r < 0.2) return 'transposition'
  if (r < 0.55) return 'adjacent'
  if (r < 0.72) return 'substitution'
  if (r < 0.86) return 'insertion'
  return 'omission'
}

export function generateWrongChar(expected: string, type: 'adjacent' | 'substitution', rng: () => number): string {
  const lower = expected.toLowerCase()
  const neighbors = QWERTY_NEIGHBORS[lower]
  if (type === 'adjacent' && neighbors && neighbors.length > 0) {
    const picked = neighbors[Math.floor(rng() * neighbors.length)] ?? 'e'
    return expected !== lower ? picked.toUpperCase() : picked
  }
  const pool = 'etaoinshrdlucmfwypvbgkqjxz'
  let ch = pool[Math.floor(rng() * pool.length)] ?? 'x'
  if (ch === lower) ch = lower === 'x' ? 'z' : 'x'
  return expected !== lower ? ch.toUpperCase() : ch
}

/**
 * Compute Levenshtein edit distance between Unicode scalar arrays.
 * Used to measure actual raw and final accuracy without collapsing the rest of a passage
 * after an uncorrected omission or insertion.
 */
export function scalarEditDistance(expected: readonly string[], actual: readonly string[]): number {
  const m = expected.length
  const n = actual.length
  if (m === 0) return n
  if (n === 0) return m

  let prev = new Uint32Array(n + 1)
  let curr = new Uint32Array(n + 1)
  for (let j = 0; j <= n; j++) prev[j] = j

  for (let i = 1; i <= m; i++) {
    curr[0] = i
    const exp = expected[i - 1]
    for (let j = 1; j <= n; j++) {
      const cost = exp === actual[j - 1] ? 0 : 1
      const del = (prev[j] ?? 0) + 1
      const ins = (curr[j - 1] ?? 0) + 1
      const sub = (prev[j - 1] ?? 0) + cost
      curr[j] = Math.min(del, ins, sub)
    }
    const swap = prev
    prev = curr
    curr = swap
  }
  return prev[n] ?? 0
}

export function calculateTextAccuracy(expectedText: string, actualText: string): {
  correct: number
  total: number
  accuracy: number | null
} {
  const exp = Array.from(expectedText)
  const act = Array.from(actualText)
  const total = Math.max(exp.length, act.length)
  if (total === 0) return { correct: 0, total: 0, accuracy: null }
  if (expectedText === actualText) return { correct: total, total, accuracy: 100 }
  const dist = scalarEditDistance(exp, act)
  const correct = Math.max(0, total - dist)
  return { correct, total, accuracy: (correct / total) * 100 }
}
