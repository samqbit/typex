import { lineFingerprint, normalizeOcrText } from './readingOrder.ts'
import type {
  NoveltyBatch,
  NoveltyDecision,
  NoveltyOptions,
  OrderedFrame,
  OrderedLine,
  TranscriptEntry,
} from './types.ts'

const DEFAULT_MIN_CONFIDENCE = 0.55

function levenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  let prev = new Array<number>(n + 1).fill(0)
  let curr = new Array<number>(n + 1).fill(0)
  for (let j = 0; j <= n; j++) prev[j] = j
  for (let i = 1; i <= m; i++) {
    curr[0] = i
    const ai = a.charCodeAt(i - 1)
    for (let j = 1; j <= n; j++) {
      const cost = ai === b.charCodeAt(j - 1) ? 0 : 1
      curr[j] = Math.min((curr[j - 1] ?? 0) + 1, (prev[j] ?? 0) + 1, (prev[j - 1] ?? 0) + cost)
    }
    ;[prev, curr] = [curr, prev]
  }
  return prev[n] ?? m
}

export function stringSimilarity(a: string, b: string): number {
  const na = lineFingerprint(a)
  const nb = lineFingerprint(b)
  if (!na && !nb) return 1
  if (!na || !nb) return 0
  if (na === nb) return 1
  const maxLen = Math.max(na.length, nb.length)
  if (maxLen > 400) {
    return tokenJaccard(na, nb)
  }
  return Math.max(0, 1 - levenshtein(na, nb) / maxLen)
}

function tokenJaccard(a: string, b: string): number {
  const wa = new Set(a.split(/\s+/).filter(Boolean))
  const wb = new Set(b.split(/\s+/).filter(Boolean))
  if (!wa.size || !wb.size) return 0
  let inter = 0
  for (const w of wa) if (wb.has(w)) inter++
  return inter / (wa.size + wb.size - inter)
}

/**
 * Finds the longest suffix of `prior` matching a prefix of `incoming`.
 * Requires a meaningful overlap (at least 8 chars or >= 2 words) so short
 * incidental words/whitespace cannot falsely anchor unrelated lines.
 */
function findSuffixPrefixOverlap(prior: string, incoming: string): number {
  if (!prior || !incoming) return 0
  const maxOverlap = Math.min(prior.length, incoming.length)
  for (let len = maxOverlap; len >= 4; len--) {
    const suffix = prior.slice(prior.length - len)
    const prefix = incoming.slice(0, len)
    if (suffix === prefix) {
      const trimmed = suffix.trim()
      const wordCount = trimmed ? trimmed.split(/\s+/).length : 0
      if (len >= 8 || wordCount >= 2) {
        return len
      }
    }
  }
  return 0
}

function isClippedLowConfEdge(line: OrderedLine, minConf: number): boolean {
  const nearEdge =
    line.bbox.y <= 0.015 ||
    line.bbox.y + line.bbox.height >= 0.985 ||
    line.bbox.x <= 0.01
  return nearEdge && line.confidence < minConf + 0.1
}

interface AnchorPair {
  lIdx: number
  tIdx: number
  kind: 'exact' | 'extend' | 'overlap' | 'fuzzy'
  score: number
  overlapChars: number
}

function candidateMatch(
  line: OrderedLine,
  entry: TranscriptEntry,
  isLastTranscript: boolean,
): Omit<AnchorPair, 'lIdx' | 'tIdx'> | null {
  if (line.fingerprint === entry.fingerprint) {
    return { kind: 'exact', score: 1.0, overlapChars: line.rawText.length }
  }

  if (
    line.rawText.length > entry.rawText.length &&
    line.rawText.startsWith(entry.rawText)
  ) {
    return {
      kind: 'extend',
      score: isLastTranscript ? 0.96 : 0.72,
      overlapChars: entry.rawText.length,
    }
  }

  const overlap = findSuffixPrefixOverlap(entry.rawText, line.rawText)
  if (overlap > 0 && overlap < line.rawText.length) {
    return {
      kind: 'overlap',
      score: isLastTranscript ? 0.88 : 0.75,
      overlapChars: overlap,
    }
  }

  if (
    entry.rawText.length >= line.rawText.length + 2 &&
    entry.rawText.includes(line.rawText) &&
    line.rawText.length >= 6
  ) {
    return { kind: 'exact', score: 0.9, overlapChars: line.rawText.length }
  }

  const sim = stringSimilarity(line.rawText, entry.rawText)
  if (sim >= 0.88 && Math.min(line.normalizedText.length, entry.normalizedText.length) >= 5) {
    return { kind: 'fuzzy', score: sim * 0.86, overlapChars: line.rawText.length }
  }

  return null
}

function alignToTranscript(
  lines: readonly OrderedLine[],
  transcript: readonly TranscriptEntry[],
): AnchorPair[] {
  const m = lines.length
  const n = transcript.length
  if (!m || !n) return []

  const nodes: AnchorPair[] = []
  for (let i = 0; i < m; i++) {
    const line = lines[i]
    if (!line) continue
    for (let j = 0; j < n; j++) {
      const entry = transcript[j]
      if (!entry) continue
      const match = candidateMatch(line, entry, j === n - 1)
      if (match) {
        nodes.push({ lIdx: i, tIdx: j, ...match })
      }
    }
  }

  if (!nodes.length) return []

  const dp = nodes.map((node) => {
    const line = lines[node.lIdx]
    const entry = transcript[node.tIdx]
    const recencyBias = (node.tIdx / Math.max(1, n)) * 0.05
    const yDiff = line && entry ? Math.abs(line.bbox.y - entry.lastBbox.y) : 1
    const yBonus = Math.max(0, 0.03 * (1 - yDiff))
    return node.score + recencyBias + yBonus
  })
  const parent = new Array<number>(nodes.length).fill(-1)

  let bestEnd = 0
  for (let k = 0; k < nodes.length; k++) {
    const cur = nodes[k]
    if (!cur) continue
    const curLine = lines[cur.lIdx]
    const curEntry = transcript[cur.tIdx]
    for (let p = 0; p < k; p++) {
      const prev = nodes[p]
      if (!prev) continue
      if (prev.lIdx < cur.lIdx && prev.tIdx < cur.tIdx) {
        const prevLine = lines[prev.lIdx]
        const prevEntry = transcript[prev.tIdx]
        const contiguous =
          cur.lIdx === prev.lIdx + 1 && cur.tIdx === prev.tIdx + 1 ? 0.35 : 0
        const scrollConsistency =
          prevLine && prevEntry && curLine && curEntry
            ? Math.abs(
                prevLine.bbox.y -
                  prevEntry.lastBbox.y -
                  (curLine.bbox.y - curEntry.lastBbox.y),
              ) < 0.06
              ? 0.08
              : 0
            : 0
        const candidateScore = (dp[p] ?? 0) + cur.score + contiguous + scrollConsistency
        if (candidateScore > (dp[k] ?? 0)) {
          dp[k] = candidateScore
          parent[k] = p
        }
      }
    }
    if ((dp[k] ?? 0) > (dp[bestEnd] ?? 0)) bestEnd = k
  }

  const chain: AnchorPair[] = []
  let cursor: number = bestEnd
  while (cursor !== -1) {
    const node = nodes[cursor]
    if (node) chain.push(node)
    cursor = parent[cursor] ?? -1
  }
  chain.reverse()
  return chain
}

export class NoveltyEngine {
  private transcript: TranscriptEntry[] = []
  private minConfidence: number
  private requireOverlapAfterTranscript: boolean
  private holdPartialEdgeLines: boolean

  constructor(options: NoveltyOptions = {}) {
    this.minConfidence = options.minConfidence ?? DEFAULT_MIN_CONFIDENCE
    this.requireOverlapAfterTranscript = options.requireOverlapAfterTranscript ?? false
    this.holdPartialEdgeLines = options.holdPartialEdgeLines ?? true
  }

  getTranscript(): readonly TranscriptEntry[] {
    return this.transcript.map((e) => ({ ...e }))
  }

  getTranscriptText(): string {
    return this.transcript.map((e) => e.rawText).join('\n')
  }

  reset(): void {
    this.transcript = []
  }

  commitExternalText(rawText: string, timestampMs: number, observationIds: string[] = []): void {
    const norm = normalizeOcrText(rawText)
    if (!norm) return
    this.transcript.push({
      transcriptIndex: this.transcript.length,
      rawText,
      normalizedText: norm,
      fingerprint: lineFingerprint(rawText),
      lastBbox: { x: 0, y: 0, width: 1, height: 0.05 },
      confidence: 1,
      observationIds,
      firstSeenAtMs: timestampMs,
      lastSeenAtMs: timestampMs,
      occurrences: 1,
      disappearedFrames: 0,
      lastColumnIndex: 0,
    })
  }

  processFrame(frame: OrderedFrame): NoveltyBatch {
    const decisions: NoveltyDecision[] = []
    const newSegments: NoveltyBatch['newSegments'] = []
    const heldSegments: NoveltyBatch['heldSegments'] = []
    let duplicatesPrevented = 0
    let charsDetected = 0
    let charsNew = 0
    let charsHeld = 0

    const lines = frame.lines
    const touchedTranscriptIndices = new Set<number>()

    if (!lines.length) {
      for (const entry of this.transcript) entry.disappearedFrames++
      return {
        frameSeq: frame.frameSeq,
        timestampMs: frame.timestampMs,
        sourceId: frame.sourceId,
        decisions,
        newSegments,
        heldSegments,
        duplicatesPrevented: 0,
        charsDetected: 0,
        charsNew: 0,
        charsHeld: 0,
      }
    }

    for (const line of lines) {
      charsDetected += Array.from(line.rawText).length
    }

    const emitNewLine = (
      line: OrderedLine,
      segmentText: string,
      classification: 'newly_appended' | 'scrolled_overlap',
      reason: string,
      matchedIndices: number[],
      appendToTranscript: boolean,
      updateTranscriptIdx?: number,
    ) => {
      decisions.push({
        lineId: line.id,
        rawText: line.rawText,
        segmentText,
        classification,
        matchedTranscriptIndices: matchedIndices,
        confidence: line.confidence,
        reason,
        observationIds: line.observationIds,
        holdForReview: false,
        readingOrderIndex: line.readingOrderIndex,
      })
      newSegments.push({
        text: segmentText,
        observationIds: line.observationIds,
        confidence: line.confidence,
        readingOrderPosition: line.readingOrderIndex,
        detectedAtMs: frame.timestampMs,
        classification,
      })
      charsNew += Array.from(segmentText).length

      const targetEntry =
        updateTranscriptIdx !== undefined ? this.transcript[updateTranscriptIdx] : undefined
      if (targetEntry && updateTranscriptIdx !== undefined) {
        targetEntry.rawText = line.rawText
        targetEntry.normalizedText = line.normalizedText
        targetEntry.fingerprint = line.fingerprint
        targetEntry.lastBbox = line.bbox
        targetEntry.lastSeenAtMs = frame.timestampMs
        targetEntry.occurrences++
        targetEntry.disappearedFrames = 0
        targetEntry.lastColumnIndex = line.columnIndex
        touchedTranscriptIndices.add(updateTranscriptIdx)
      } else if (appendToTranscript) {
        const idx = this.transcript.length
        this.transcript.push({
          transcriptIndex: idx,
          rawText: line.rawText,
          normalizedText: line.normalizedText,
          fingerprint: line.fingerprint,
          lastBbox: line.bbox,
          confidence: line.confidence,
          observationIds: [...line.observationIds],
          firstSeenAtMs: frame.timestampMs,
          lastSeenAtMs: frame.timestampMs,
          occurrences: 1,
          disappearedFrames: 0,
          lastColumnIndex: line.columnIndex,
        })
        touchedTranscriptIndices.add(idx)
      }
    }

    const emitHeld = (
      line: OrderedLine,
      classification: 'edited_in_place' | 'partial_visible' | 'ambiguous_low_confidence',
      reason: string,
      matchedIndices: number[] = [],
    ) => {
      decisions.push({
        lineId: line.id,
        rawText: line.rawText,
        segmentText: line.rawText,
        classification,
        matchedTranscriptIndices: matchedIndices,
        confidence: line.confidence,
        reason,
        observationIds: line.observationIds,
        holdForReview: true,
        readingOrderIndex: line.readingOrderIndex,
      })
      heldSegments.push({
        text: line.rawText,
        observationIds: line.observationIds,
        confidence: line.confidence,
        readingOrderPosition: line.readingOrderIndex,
        detectedAtMs: frame.timestampMs,
        classification,
        reason,
      })
      charsHeld += Array.from(line.rawText).length
    }

    const emitSeen = (line: OrderedLine, tIdx: number, reason: string) => {
      const entry = this.transcript[tIdx]
      if (entry) {
        entry.lastBbox = line.bbox
        entry.lastSeenAtMs = frame.timestampMs
        entry.occurrences++
        entry.disappearedFrames = 0
        touchedTranscriptIndices.add(tIdx)
      }
      decisions.push({
        lineId: line.id,
        rawText: line.rawText,
        segmentText: '',
        classification: 'already_seen',
        matchedTranscriptIndices: [tIdx],
        confidence: line.confidence,
        reason,
        observationIds: line.observationIds,
        holdForReview: false,
        readingOrderIndex: line.readingOrderIndex,
      })
      duplicatesPrevented++
    }

    const emitLineSeparator = (lineIdx: number): string => {
      if (this.transcript.length === 0 && newSegments.length === 0) return ''
      if (lineIdx > 0) {
        const prev = lines[lineIdx - 1]
        const cur = lines[lineIdx]
        if (
          prev &&
          cur &&
          (prev.paragraphIndex !== cur.paragraphIndex || prev.columnIndex !== cur.columnIndex)
        ) {
          return '\n\n'
        }
      }
      return '\n'
    }

    if (this.transcript.length === 0) {
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        if (!line) continue
        if (this.holdPartialEdgeLines && isClippedLowConfEdge(line, this.minConfidence)) {
          emitHeld(line, 'partial_visible', 'Clipped edge line with low confidence held for review.')
          continue
        }
        if (line.confidence < this.minConfidence) {
          emitHeld(
            line,
            'ambiguous_low_confidence',
            `OCR confidence ${Math.round(line.confidence * 100)}% below threshold (${Math.round(this.minConfidence * 100)}%).`,
          )
          continue
        }
        const prefix = emitLineSeparator(i)
        emitNewLine(
          line,
          prefix + line.rawText,
          'newly_appended',
          'Initial observation committed to rolling transcript.',
          [],
          true,
        )
      }
      return {
        frameSeq: frame.frameSeq,
        timestampMs: frame.timestampMs,
        sourceId: frame.sourceId,
        decisions,
        newSegments,
        heldSegments,
        duplicatesPrevented,
        charsDetected,
        charsNew,
        charsHeld,
      }
    }

    const initialTranscriptLen = this.transcript.length
    const anchors = alignToTranscript(lines, this.transcript)
    const firstAnchor = anchors[0]
    const lastAnchor = anchors[anchors.length - 1]

    if (anchors.length > 0 && firstAnchor && lastAnchor) {
      const anchorByLine = new Map<number, AnchorPair>()
      for (const a of anchors) anchorByLine.set(a.lIdx, a)

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        if (!line) continue
        const anchor = anchorByLine.get(i)

        if (anchor) {
          if (anchor.kind === 'exact' || anchor.kind === 'fuzzy') {
            emitSeen(
              line,
              anchor.tIdx,
              anchor.kind === 'exact'
                ? `Matches rolling transcript line #${anchor.tIdx}.`
                : `Matches rolling transcript line #${anchor.tIdx} within OCR tolerance.`,
            )
            continue
          }

          const isFrontier = anchor.tIdx === initialTranscriptLen - 1
          const tail = line.rawText.slice(anchor.overlapChars)
          const entry = this.transcript[anchor.tIdx]
          if (isFrontier && tail.length > 0 && entry) {
            if (line.confidence < this.minConfidence) {
              emitHeld(
                line,
                'ambiguous_low_confidence',
                `Trailing extension confidence ${Math.round(line.confidence * 100)}% too low.`,
                [anchor.tIdx],
              )
            } else {
              const mergedRaw =
                anchor.kind === 'extend' ? line.rawText : entry.rawText + tail
              emitNewLine(
                { ...line, rawText: mergedRaw },
                tail,
                anchor.kind === 'overlap' ? 'scrolled_overlap' : 'newly_appended',
                anchor.kind === 'overlap'
                  ? `Aligned scrolled prefix (${anchor.overlapChars} chars) with transcript #${anchor.tIdx}; appending new suffix.`
                  : `Appended ${tail.length} chars onto transcript #${anchor.tIdx}.`,
                [anchor.tIdx],
                false,
                anchor.tIdx,
              )
            }
          } else {
            emitSeen(
              line,
              anchor.tIdx,
              `Partial/scrolled segment matched historical transcript #${anchor.tIdx}.`,
            )
          }
          continue
        }

        if (i < firstAnchor.lIdx) {
          let matchedEarlierIdx = -1
          let bestSim = 0
          for (let tj = 0; tj < firstAnchor.tIdx; tj++) {
            const earlier = this.transcript[tj]
            if (!earlier) continue
            const sim = stringSimilarity(line.rawText, earlier.rawText)
            if (sim > bestSim) {
              bestSim = sim
              matchedEarlierIdx = tj
            }
          }
          if (bestSim >= 0.85 && matchedEarlierIdx >= 0) {
            emitSeen(line, matchedEarlierIdx, `Matched earlier transcript line #${matchedEarlierIdx}.`)
          } else if (bestSim >= 0.45 && matchedEarlierIdx >= 0) {
            emitHeld(
              line,
              'edited_in_place',
              `Line above scrolled anchor differs from transcript #${matchedEarlierIdx}.`,
              [matchedEarlierIdx],
            )
          } else {
            emitHeld(
              line,
              'partial_visible',
              'Unseen text appeared above previously anchored transcript; held to preserve reading order.',
            )
          }
          continue
        }

        if (i > firstAnchor.lIdx && i < lastAnchor.lIdx) {
          const prevAnchors = anchors.filter((a) => a.lIdx < i)
          const nextAnchors = anchors.filter((a) => a.lIdx > i)
          const prevT = prevAnchors[prevAnchors.length - 1]?.tIdx ?? 0
          const nextT = nextAnchors[0]?.tIdx ?? this.transcript.length - 1
          const betweenIndices: number[] = []
          for (let tj = prevT + 1; tj < nextT; tj++) betweenIndices.push(tj)

          const exactBetween = betweenIndices.find(
            (tj) => this.transcript[tj]?.fingerprint === line.fingerprint,
          )
          if (exactBetween !== undefined) {
            emitSeen(line, exactBetween, `Matches transcript line #${exactBetween}.`)
          } else {
            emitHeld(
              line,
              'edited_in_place',
              'Text between matched anchors changed or was inserted in place; held for review.',
              betweenIndices,
            )
          }
          continue
        }

        const atTranscriptFrontier = lastAnchor.tIdx === initialTranscriptLen - 1
        if (!atTranscriptFrontier) {
          const nextExpectedIdx = lastAnchor.tIdx + (i - lastAnchor.lIdx)
          const candidateEntry = this.transcript[nextExpectedIdx]
          const sim = candidateEntry ? stringSimilarity(line.rawText, candidateEntry.rawText) : 0
          if (sim >= 0.85 && candidateEntry) {
            emitSeen(line, nextExpectedIdx, `Matched transcript line #${nextExpectedIdx}.`)
          } else {
            emitHeld(
              line,
              'edited_in_place',
              candidateEntry
                ? `Text differs from existing transcript #${nextExpectedIdx}; held instead of duplicating.`
                : 'Unanchored deviation mid-transcript; held for review.',
              candidateEntry ? [nextExpectedIdx] : [],
            )
          }
          continue
        }

        if (this.holdPartialEdgeLines && isClippedLowConfEdge(line, this.minConfidence)) {
          emitHeld(line, 'partial_visible', 'Clipped edge line with low confidence held for review.')
          continue
        }
        if (line.confidence < this.minConfidence) {
          emitHeld(
            line,
            'ambiguous_low_confidence',
            `OCR confidence ${Math.round(line.confidence * 100)}% below threshold (${Math.round(this.minConfidence * 100)}%).`,
          )
          continue
        }

        const sep = emitLineSeparator(i)
        emitNewLine(
          line,
          sep + line.rawText,
          lastAnchor.tIdx > 0 || (firstAnchor.lIdx === 0 && firstAnchor.kind === 'overlap')
            ? 'scrolled_overlap'
            : 'newly_appended',
          `New line detected after transcript anchor #${lastAnchor.tIdx}.`,
          [lastAnchor.tIdx],
          true,
        )
      }
    } else {
      const tailWindow = this.transcript.slice(-4).map((e) => e.rawText).join(' ')
      const firstLine = lines[0]
      const firstLineOverlap = firstLine ? findSuffixPrefixOverlap(tailWindow, firstLine.rawText) : 0

      if (firstLine && firstLineOverlap > 0 && firstLineOverlap < firstLine.rawText.length) {
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]
          if (!line) continue
          if (line.confidence < this.minConfidence) {
            emitHeld(line, 'ambiguous_low_confidence', 'Low-confidence scrolled continuation held.')
            continue
          }
          const lastIdx = this.transcript.length - 1
          const lastEntry = this.transcript[lastIdx]
          if (i === 0 && lastEntry) {
            const tail = line.rawText.slice(firstLineOverlap)
            const merged = lastEntry.rawText + tail
            emitNewLine(
              { ...line, rawText: merged },
              tail,
              'scrolled_overlap',
              `Stream suffix overlap (${firstLineOverlap} chars); queuing new continuation.`,
              [lastIdx],
              false,
              lastIdx,
            )
          } else {
            const sep = emitLineSeparator(i)
            emitNewLine(line, sep + line.rawText, 'scrolled_overlap', 'New line after scrolled overlap.', [], true)
          }
        }
      } else {
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]
          if (!line) continue
          let bestIdx = -1
          let bestSim = 0
          for (let tj = 0; tj < this.transcript.length; tj++) {
            const entry = this.transcript[tj]
            if (!entry) continue
            const sim = stringSimilarity(line.rawText, entry.rawText)
            if (sim > bestSim) {
              bestSim = sim
              bestIdx = tj
            }
          }

          if (bestSim >= 0.88 && bestIdx >= 0) {
            emitSeen(line, bestIdx, `Matched historical transcript #${bestIdx}.`)
            continue
          }
          if (bestSim >= 0.45 && bestIdx >= 0) {
            emitHeld(
              line,
              'edited_in_place',
              `Line appears edited in place relative to transcript #${bestIdx} (${Math.round(bestSim * 100)}% similarity).`,
              [bestIdx],
            )
            continue
          }
          if (this.holdPartialEdgeLines && isClippedLowConfEdge(line, this.minConfidence)) {
            emitHeld(line, 'partial_visible', 'Clipped edge line held for review.')
            continue
          }
          if (line.confidence < this.minConfidence) {
            emitHeld(
              line,
              'ambiguous_low_confidence',
              `OCR confidence ${Math.round(line.confidence * 100)}% below threshold.`,
            )
            continue
          }
          if (this.requireOverlapAfterTranscript) {
            emitHeld(
              line,
              'partial_visible',
              'No textual overlap with rolling transcript; held for manual approval.',
            )
            continue
          }
          const sep = emitLineSeparator(i)
          emitNewLine(
            line,
            sep + line.rawText,
            'newly_appended',
            'High-confidence unseen text beyond previous window.',
            [],
            true,
          )
        }
      }
    }

    for (let tj = 0; tj < this.transcript.length; tj++) {
      const entry = this.transcript[tj]
      if (entry && !touchedTranscriptIndices.has(tj)) {
        entry.disappearedFrames++
      }
    }

    return {
      frameSeq: frame.frameSeq,
      timestampMs: frame.timestampMs,
      sourceId: frame.sourceId,
      decisions,
      newSegments,
      heldSegments,
      duplicatesPrevented,
      charsDetected,
      charsNew,
      charsHeld,
    }
  }
}
