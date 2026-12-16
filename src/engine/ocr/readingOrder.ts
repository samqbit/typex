import type {
  NormalizedRect,
  OrderedFrame,
  OrderedLine,
  OrderedParagraph,
  RawOcrObservation,
} from './types.ts'

export function normalizeOcrText(text: string): string {
  return text.replace(/[ \t]+/g, ' ').trim()
}

export function lineFingerprint(text: string): string {
  return normalizeOcrText(text)
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

function unionRect(rects: readonly NormalizedRect[]): NormalizedRect {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const r of rects) {
    minX = Math.min(minX, r.x)
    minY = Math.min(minY, r.y)
    maxX = Math.max(maxX, r.x + r.width)
    maxY = Math.max(maxY, r.y + r.height)
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  }
}

function countDistinctVerticalBands(items: readonly RawOcrObservation[]): number {
  const sorted = [...items].sort((a, b) => a.bbox.y - b.bbox.y)
  const first = sorted[0]
  if (!first) return 0
  let bands = 1
  let bandBottom = first.bbox.y + first.bbox.height
  let bandH = Math.max(0.01, first.bbox.height)
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]
    if (!cur) continue
    const curCenter = cur.bbox.y + cur.bbox.height / 2
    if (curCenter > bandBottom + bandH * 0.25) {
      bands++
      bandBottom = cur.bbox.y + cur.bbox.height
      bandH = Math.max(0.01, cur.bbox.height)
    } else {
      bandBottom = Math.max(bandBottom, cur.bbox.y + cur.bbox.height)
    }
  }
  return bands
}

/**
 * Recursively partitions observations into left-to-right column blocks only
 * when a persistent vertical whitespace gutter separates multi-line content on both sides.
 */
function partitionColumns(items: RawOcrObservation[]): RawOcrObservation[][] {
  if (items.length < 4) return [items]

  const byLeft = [...items].sort((a, b) => a.bbox.x - b.bbox.x)
  const first = byLeft[0]
  if (!first) return [items]
  let runningMaxRight = first.bbox.x + first.bbox.width

  let bestGapWidth = 0
  let bestSplitX = -1

  for (let i = 1; i < byLeft.length; i++) {
    const cur = byLeft[i]
    if (!cur) continue
    const curLeft = cur.bbox.x
    const gap = curLeft - runningMaxRight
    if (gap >= 0.045 && gap > bestGapWidth) {
      const splitX = runningMaxRight + gap / 2
      const leftSide = byLeft.filter((obs) => obs.bbox.x + obs.bbox.width <= splitX)
      const rightSide = byLeft.filter((obs) => obs.bbox.x >= splitX)
      if (
        leftSide.length >= 2 &&
        rightSide.length >= 2 &&
        countDistinctVerticalBands(leftSide) >= 2 &&
        countDistinctVerticalBands(rightSide) >= 2
      ) {
        bestGapWidth = gap
        bestSplitX = splitX
      }
    }
    runningMaxRight = Math.max(runningMaxRight, cur.bbox.x + cur.bbox.width)
  }

  if (bestSplitX < 0) return [items]
  const left = items.filter((obs) => obs.bbox.x + obs.bbox.width <= bestSplitX)
  const right = items.filter((obs) => obs.bbox.x >= bestSplitX)
  if (!left.length || !right.length) return [items]
  return [...partitionColumns(left), ...partitionColumns(right)]
}

function sameHorizontalLine(a: RawOcrObservation, b: RawOcrObservation): boolean {
  const ay0 = a.bbox.y
  const ay1 = a.bbox.y + a.bbox.height
  const by0 = b.bbox.y
  const by1 = b.bbox.y + b.bbox.height
  const aCenter = (ay0 + ay1) / 2
  const bCenter = (by0 + by1) / 2
  const maxH = Math.max(0.008, a.bbox.height, b.bbox.height)
  if (Math.abs(aCenter - bCenter) > maxH * 0.58) return false
  const overlap = Math.min(ay1, by1) - Math.max(ay0, by0)
  const minH = Math.max(0.004, Math.min(a.bbox.height, b.bbox.height))
  return overlap >= minH * 0.2
}

function joinLineSegments(segments: RawOcrObservation[]): string {
  const sorted = [...segments].sort((a, b) => a.bbox.x - b.bbox.x)
  let combined = ''
  let prev: RawOcrObservation | null = null
  for (const item of sorted) {
    const piece = item.rawText ?? item.text
    if (!piece) continue
    if (!combined) {
      combined = piece
    } else if (prev) {
      const endsWithSpace = /\s$/.test(combined)
      const startsWithSpace = /^\s/.test(piece)
      const gap = item.bbox.x - (prev.bbox.x + prev.bbox.width)
      const lineH = Math.max(0.008, prev.bbox.height, item.bbox.height)
      if (!endsWithSpace && !startsWithSpace && gap > -lineH * 0.15) {
        combined += ' '
      }
      combined += piece
    }
    prev = item
  }
  return combined
}

function median(values: number[], fallback: number): number {
  if (!values.length) return fallback
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const midVal = sorted[mid] ?? fallback
  const prevVal = sorted[mid - 1] ?? midVal
  return sorted.length % 2 ? midVal : (prevVal + midVal) / 2
}

export function reconstructReadingOrder(
  rawObservations: readonly RawOcrObservation[],
  meta?: { frameSeq?: number; timestampMs?: number; sourceId?: string },
): OrderedFrame {
  const valid = rawObservations.filter((obs) => (obs.rawText ?? obs.text).trim().length > 0)
  const frameSeq = meta?.frameSeq ?? valid[0]?.frameSeq ?? 0
  const timestampMs = meta?.timestampMs ?? valid[0]?.timestampMs ?? 0
  const sourceId = meta?.sourceId ?? valid[0]?.sourceId ?? 'unknown'

  if (!valid.length) {
    return {
      frameSeq,
      timestampMs,
      sourceId,
      lines: [],
      paragraphs: [],
      columnsDetected: 0,
      fullText: '',
      meanConfidence: 1,
    }
  }

  const columns = partitionColumns(valid)
  const allLines: OrderedLine[] = []
  const allParagraphs: OrderedParagraph[] = []
  let globalLineIndex = 0
  let globalParagraphIndex = 0

  for (let colIdx = 0; colIdx < columns.length; colIdx++) {
    const columnSlice = columns[colIdx]
    if (!columnSlice) continue
    const colItems = [...columnSlice].sort(
      (a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x,
    )

    const rawGroups: RawOcrObservation[][] = []
    for (const obs of colItems) {
      const existing = rawGroups.find((group) =>
        group.some((member) => sameHorizontalLine(member, obs)),
      )
      if (existing) {
        existing.push(obs)
      } else {
        rawGroups.push([obs])
      }
    }

    rawGroups.sort((a, b) => {
      const ay = a.reduce((s, o) => s + o.bbox.y + o.bbox.height / 2, 0) / a.length
      const by = b.reduce((s, o) => s + o.bbox.y + o.bbox.height / 2, 0) / b.length
      return ay - by
    })

    const columnHeights = rawGroups.map((group) => unionRect(group.map((g) => g.bbox)).height)
    const medHeight = Math.max(0.01, median(columnHeights, 0.024))

    const gaps: number[] = []
    const lineBounds = rawGroups.map((group) => unionRect(group.map((g) => g.bbox)))
    for (let i = 1; i < lineBounds.length; i++) {
      const curBound = lineBounds[i]
      const prevBound = lineBounds[i - 1]
      if (!curBound || !prevBound) continue
      const gap = curBound.y - (prevBound.y + prevBound.height)
      if (gap >= -medHeight * 0.25) gaps.push(gap)
    }
    const positiveGaps = [...gaps.filter((g) => g > 0)].sort((a, b) => a - b)
    const normalGap = positiveGaps.length
      ? (positiveGaps[Math.floor((positiveGaps.length - 1) * 0.25)] ?? medHeight * 0.35)
      : medHeight * 0.35
    const paraGapThreshold = Math.max(medHeight * 0.9, normalGap * 1.8)

    let currentParaLines: OrderedLine[] = []
    let prevBounds: NormalizedRect | null = null
    const flushParagraph = () => {
      if (!currentParaLines.length) return
      const pConf =
        currentParaLines.reduce((sum, l) => sum + l.confidence, 0) / currentParaLines.length
      allParagraphs.push({
        paragraphIndex: globalParagraphIndex,
        columnIndex: colIdx,
        text: currentParaLines.map((l) => l.rawText).join('\n'),
        bbox: unionRect(currentParaLines.map((l) => l.bbox)),
        confidence: pConf,
        lines: currentParaLines,
      })
      globalParagraphIndex++
      currentParaLines = []
    }

    for (let i = 0; i < rawGroups.length; i++) {
      const group = rawGroups[i]
      const bounds = lineBounds[i]
      if (!group || !bounds) continue
      if (prevBounds) {
        const vGap = bounds.y - (prevBounds.y + prevBounds.height)
        if (vGap > paraGapThreshold) {
          flushParagraph()
        }
      }
      const rawText = joinLineSegments(group)
      const normalizedText = normalizeOcrText(rawText)
      const conf = group.reduce((s, o) => s + o.confidence, 0) / group.length
      const line: OrderedLine = {
        id: `line-${frameSeq}-${globalLineIndex}`,
        readingOrderIndex: globalLineIndex,
        columnIndex: colIdx,
        paragraphIndex: globalParagraphIndex,
        rawText,
        normalizedText,
        fingerprint: lineFingerprint(rawText),
        bbox: bounds,
        confidence: conf,
        observationIds: group.map((g) => g.id),
        sourceId,
        timestampMs,
      }
      allLines.push(line)
      currentParaLines.push(line)
      prevBounds = bounds
      globalLineIndex++
    }
    flushParagraph()
  }

  const meanConfidence =
    allLines.reduce((s, l) => s + l.confidence, 0) / Math.max(1, allLines.length)
  const fullText = allParagraphs.map((p) => p.text).join('\n\n')

  return {
    frameSeq,
    timestampMs,
    sourceId,
    lines: allLines,
    paragraphs: allParagraphs,
    columnsDetected: columns.length,
    fullText,
    meanConfidence,
  }
}
