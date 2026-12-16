import type { BulkStrategy } from '../engine/bulk.ts'
import type { ConsistencyLevel } from '../engine/consistency.ts'
import type { LiveOcrTypingMode } from '../engine/ocr/types.ts'
import type { Measurement } from '../engine/session.ts'
import type { Passage } from '../settings/config.ts'

export type Mode = 'native' | 'external' | 'bulk' | 'human' | 'ocr'
export type Page = 'dashboard' | 'benchmark' | 'external' | 'bulk' | 'human' | 'ocr' | 'performance' | 'settings'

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
  verifiedEnteredChars?: number
  verifiedChars: number
  rawWpm?: number | null
  netWpm?: number | null
  grossWpm: number | null
  grossTypingMs: number
  activeTypingMs?: number
  recoveryDurationMs?: number
  correctionOverheadMs: number
  correctionOverheadPct: number | null
  recommendedMaxWpm?: number | null
  verificationSaturated?: boolean
  errorsIntroduced: number
  intentionalMistakes?: number
  accidentalMismatches?: number
  errorsCorrected: number
  uncorrectedErrors: number
  rawCorrect: number
  rawDenominator: number
  finalCorrect: number
  finalDenominator: number
  rawAccuracy: number | null
  firstAttemptAccuracy?: number | null
  finalAccuracy: number | null
  correctionDelayMs: number | null
  timingCV: number | null
  pauseDurationMs: number
  burstCount?: number
  shortPauseCount?: number
  longPauseCount?: number
}

export interface OcrResultDetails {
  typingMode: LiveOcrTypingMode
  charsDetected: number
  charsNew: number
  charsQueued: number
  charsDelivered: number
  charsVerified: number
  charsHeld: number
  duplicatesPrevented: number
  meanConfidence: number | null
}

export interface Result extends Measurement {
  mode: Mode
  finishedAt: number
  bulk?: BulkResultDetails
  human?: HumanResultDetails
  ocr?: OcrResultDetails
}

export interface Preferences {
  passage: Passage
  setPassage(passage: Passage): void
  speed: number
  setSpeed(speed: number): void
}

export interface SpeedProps {
  speed: number
  setSpeed(speed: number): void
}
