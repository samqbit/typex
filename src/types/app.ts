import type { BulkStrategy } from '../engine/bulk.ts'
import type { ConsistencyLevel } from '../engine/consistency.ts'
import type { Measurement } from '../engine/session.ts'
import type { Passage } from '../settings/config.ts'

export type Mode = 'native' | 'external' | 'bulk' | 'human'
export type Page = 'dashboard' | 'benchmark' | 'external' | 'bulk' | 'human' | 'performance' | 'settings'

export interface BulkResultDetails {
  strategy: BulkStrategy
  insertionMs: number
  verificationMs: number
  insertionCps: number
  insertionWpm: number
  verifiedCps: number
  verifiedWpm: number
  chunks: number
  verifiedChars: number
}

export interface HumanResultDetails {
  consistency: ConsistencyLevel
  expectedChars: number
  attemptedChars: number
  verifiedChars: number
  grossWpm: number | null
  grossTypingMs: number
  correctionOverheadMs: number
  correctionOverheadPct: number | null
  errorsIntroduced: number
  errorsCorrected: number
  uncorrectedErrors: number
  rawCorrect: number
  rawDenominator: number
  finalCorrect: number
  finalDenominator: number
  rawAccuracy: number | null
  finalAccuracy: number | null
  correctionDelayMs: number | null
  timingCV: number | null
  pauseDurationMs: number
}

export interface Result extends Measurement {
  mode: Mode
  finishedAt: number
  bulk?: BulkResultDetails
  human?: HumanResultDetails
}

export interface SpeedProps {
  speed: number
  setSpeed(value: number): void
}

export interface Preferences extends SpeedProps {
  passage: Passage
  setPassage(value: Passage): void
}
