import type { ConsistencyLevel } from '../consistency.ts'
import type { AccuracyConfig } from '../accuracy.ts'

export interface NormalizedRect {
  x: number
  y: number
  width: number
  height: number
}

export interface RawOcrObservation {
  id: string
  frameSeq: number
  timestampMs: number
  text: string
  rawText?: string
  bbox: NormalizedRect
  confidence: number
  sourceId: string
}

export interface OrderedLine {
  id: string
  readingOrderIndex: number
  columnIndex: number
  paragraphIndex: number
  rawText: string
  normalizedText: string
  fingerprint: string
  bbox: NormalizedRect
  confidence: number
  observationIds: string[]
  sourceId: string
  timestampMs: number
}

export interface OrderedParagraph {
  paragraphIndex: number
  columnIndex: number
  text: string
  bbox: NormalizedRect
  confidence: number
  lines: OrderedLine[]
}

export interface OrderedFrame {
  frameSeq: number
  timestampMs: number
  sourceId: string
  lines: OrderedLine[]
  paragraphs: OrderedParagraph[]
  columnsDetected: number
  fullText: string
  meanConfidence: number
}

export interface TranscriptEntry {
  transcriptIndex: number
  rawText: string
  normalizedText: string
  fingerprint: string
  lastBbox: NormalizedRect
  confidence: number
  observationIds: string[]
  firstSeenAtMs: number
  lastSeenAtMs: number
  occurrences: number
  disappearedFrames: number
  lastColumnIndex: number
}

export type NoveltyClassification =
  | 'already_seen'
  | 'newly_appended'
  | 'scrolled_overlap'
  | 'edited_in_place'
  | 'partial_visible'
  | 'ambiguous_low_confidence'

export interface NoveltyDecision {
  lineId: string
  rawText: string
  segmentText: string
  classification: NoveltyClassification
  matchedTranscriptIndices: number[]
  confidence: number
  reason: string
  observationIds: string[]
  holdForReview: boolean
  readingOrderIndex: number
}

export interface NoveltyOptions {
  minConfidence?: number
  requireOverlapAfterTranscript?: boolean
  holdPartialEdgeLines?: boolean
}

export interface NoveltyBatch {
  frameSeq: number
  timestampMs: number
  sourceId: string
  decisions: NoveltyDecision[]
  newSegments: Array<{
    text: string
    observationIds: string[]
    confidence: number
    readingOrderPosition: number
    detectedAtMs: number
    classification: NoveltyClassification
  }>
  heldSegments: Array<{
    text: string
    observationIds: string[]
    confidence: number
    readingOrderPosition: number
    detectedAtMs: number
    classification: NoveltyClassification
    reason: string
  }>
  duplicatesPrevented: number
  charsDetected: number
  charsNew: number
  charsHeld: number
}

export type LedgerState =
  | 'OBSERVED'
  | 'MATCHED'
  | 'QUEUED'
  | 'DELIVERING'
  | 'VERIFIED'
  | 'FAILED'
  | 'UNCERTAIN'

export interface LedgerSegment {
  id: string
  observationIds: string[]
  rawText: string
  normalizedContent: string
  readingOrderPosition: number
  detectedAtMs: number
  queuedAtMs?: number
  deliveredAtMs?: number
  verifiedAtMs?: number
  expectedChars: number
  verifiedChars: number
  state: LedgerState
  classification: NoveltyClassification
  confidence: number
  reason?: string
}

export interface LiveOcrMetrics {
  charsDetected: number
  charsNew: number
  charsQueued: number
  charsDelivered: number
  charsVerified: number
  charsHeld: number
  duplicatesPrevented: number
  queueDepth: number
  backlogChars: number
  uncertainCount: number
  failedCount: number
  verifiedCount: number
  meanConfidence: number | null
  elapsedMs: number
  actualWpm: number | null
}

export type LiveOcrTypingMode = 'external' | 'human'

export interface LiveOcrTypingSettings {
  typingMode: LiveOcrTypingMode
  targetWpm: number
  consistency: ConsistencyLevel
  accuracy: AccuracyConfig
}

export interface OcrSourceInfo {
  kind: 'display' | 'window'
  id: string
  name: string
  appName?: string
  bundleId?: string
  displayId?: number
  windowId?: number
  frame: NormalizedRect
}

export interface OcrFrameEvent {
  kind: 'ocrFrame'
  frameSeq: number
  timestampMs: number
  sourceId: string
  observations: RawOcrObservation[]
  ocrDurationMs: number
  skippedStaticFrames: number
  previewDataUrl?: string
}

export interface OcrErrorEvent {
  kind: 'ocrError' | 'captureError'
  code: string
  message: string
}

export interface OcrCaptureStateEvent {
  kind: 'captureState'
  capturing: boolean
  paused: boolean
  sourceId?: string
  sourceLabel?: string
}

export type OcrHostEvent = OcrFrameEvent | OcrErrorEvent | OcrCaptureStateEvent
