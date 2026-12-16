import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConsistencyLevel } from '../engine/consistency.ts'
import { DeliveryLedger } from '../engine/ocr/ledger.ts'
import { NoveltyEngine } from '../engine/ocr/novelty.ts'
import { reconstructReadingOrder } from '../engine/ocr/readingOrder.ts'
import { LiveOcrQueueRunner, type RunnerPhase, type RunnerSnapshot } from '../engine/ocr/runner.ts'
import type {
  LedgerSegment,
  LiveOcrTypingSettings,
  NoveltyBatch,
  OcrHostEvent,
  OcrSourceInfo,
  OrderedFrame,
} from '../engine/ocr/types.ts'
import { AdapterError, errors, type Control, type TargetApp } from '../modes/external/connection.ts'
import { desktopBridge } from '../modes/external/macos/bridge.ts'
import type { LiveOcrAvailability, LiveOcrHostAdapter } from '../modes/ocr/connection.ts'
import { MacLiveOcrAdapter } from '../modes/ocr/macos/adapter.ts'
import type { Result } from '../types/app.ts'

export type CaptureState = 'idle' | 'capturing' | 'paused' | 'error'
export type SourceKind = 'display' | 'window' | 'region'

export interface CustomRegionRect {
  x: number
  y: number
  width: number
  height: number
}

export function useLiveOcr(save: (result: Result) => void, useCgEventTransport = false) {
  const transport = useCgEventTransport ? 'cgevent' : 'accessibility'
  const adapterRef = useRef<LiveOcrHostAdapter | null>(null)
  if (!adapterRef.current) {
    adapterRef.current = new MacLiveOcrAdapter(desktopBridge(), transport)
  }

  const ledgerRef = useRef(new DeliveryLedger())
  const noveltyRef = useRef(new NoveltyEngine({ minConfidence: 0.55 }))
  const runnerRef = useRef<LiveOcrQueueRunner | null>(null)

  const [availability, setAvailability] = useState<LiveOcrAvailability>({
    permission: 'unavailable',
    screenPermission: 'unavailable',
    targets: [],
  })
  const [sources, setSources] = useState<OcrSourceInfo[]>([])
  const [sourceKind, setSourceKind] = useState<SourceKind>('display')
  const [selectedSourceId, setSelectedSourceId] = useState<string>('')
  const [selectedDisplayId, setSelectedDisplayId] = useState<number | undefined>(undefined)
  const [selectedWindowId, setSelectedWindowId] = useState<number | undefined>(undefined)
  const [regionRect, setRegionRect] = useState<CustomRegionRect | null>(null)
  const [activeSourceLabel, setActiveSourceLabel] = useState<string>('Not capturing')

  const [fps, setFps] = useState<number>(3)
  const [minConfidence, setMinConfidence] = useState<number>(0.55)
  const [includePreview, setIncludePreview] = useState<boolean>(true)
  const [requireOverlap, setRequireOverlap] = useState<boolean>(false)

  const [connected, setConnected] = useState<TargetApp | null>(null)
  const [captureState, setCaptureState] = useState<CaptureState>('idle')
  const [captureError, setCaptureError] = useState<string | undefined>(undefined)
  const [deliveryError, setDeliveryError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)

  const [typingSettings, setTypingSettings] = useState<LiveOcrTypingSettings>({
    typingMode: 'external',
    targetWpm: 120,
    consistency: 'medium' as ConsistencyLevel,
    accuracy: {
      targetAccuracy: 100,
      correctionEnabled: false,
      correctionProbability: 0.85,
      correctionDelayMs: 180,
    },
  })
  const settingsRef = useRef(typingSettings)
  settingsRef.current = typingSettings

  const [previewDataUrl, setPreviewDataUrl] = useState<string | undefined>(undefined)
  const [latestFrame, setLatestFrame] = useState<OrderedFrame | null>(null)
  const [latestBatch, setLatestBatch] = useState<NoveltyBatch | null>(null)
  const [ocrDurationMs, setOcrDurationMs] = useState<number | null>(null)
  const [skippedStaticFrames, setSkippedStaticFrames] = useState<number>(0)
  const [framesEvaluated, setFramesEvaluated] = useState<number>(0)
  const [confidenceHistory, setConfidenceHistory] = useState<number[]>([])

  const [segments, setSegments] = useState<readonly LedgerSegment[]>([])
  const [transcriptText, setTranscriptText] = useState<string>('')
  const [runnerSnapshot, setRunnerSnapshot] = useState<RunnerSnapshot>({
    phase: 'idle',
    currentSegmentId: null,
    currentSegmentText: '',
    currentSegmentProgress: 0,
    deliveredChars: 0,
    verifiedChars: 0,
    activeDeliveryMs: 0,
    actualWpm: null,
  })
  const [sessionLogged, setSessionLogged] = useState(false)

  const syncLedgerState = useCallback(() => {
    setSegments(ledgerRef.current.getSegments())
    setTranscriptText(noveltyRef.current.getTranscriptText())
  }, [])

  const rebuildRunner = useCallback(
    (supportsCorrection = true) => {
      const adapter = adapterRef.current
      if (!adapter) return
      runnerRef.current = new LiveOcrQueueRunner(
        ledgerRef.current,
        {
          authorizeSegment: (text) => adapter.authorizeSegment(text),
          commitSegment: () => adapter.commitSegment(),
          deliverPaced: (chunk, signal) => adapter.deliverPaced(chunk, signal),
          humanInsert: (text, signal) => adapter.humanInsert(text, signal),
          humanDeleteBack: (count, suffix, signal) => adapter.humanDeleteBack(count, suffix, signal),
          humanVerifyFinal: (tail, signal) => adapter.humanVerifyFinal(tail, signal),
          getClock: () => adapter.getClock(),
          pauseHost: () => adapter.pauseDelivery(),
        },
        () => settingsRef.current,
        (snap) => {
          setRunnerSnapshot(snap)
          syncLedgerState()
        },
        supportsCorrection,
      )
    },
    [syncLedgerState],
  )

  if (!runnerRef.current) {
    rebuildRunner(true)
  }

  const refresh = useCallback(async () => {
    const adapter = adapterRef.current
    if (!adapter) return
    try {
      const next = await adapter.initialize()
      setAvailability(next)
      setConnected((current) => {
        if (!current) return null
        const updated = next.targets.find((item) => item.id === current.id)
        return updated?.available ? updated : null
      })
      if (next.screenPermission === 'granted') {
        const listed = await adapter.listSources()
        setSources(listed)
        setSelectedSourceId((prev) => {
          if (prev && listed.some((s) => s.id === prev)) return prev
          const firstDisplay = listed.find((s) => s.kind === 'display')
          if (firstDisplay) {
            setSelectedDisplayId(firstDisplay.displayId)
            return firstDisplay.id
          }
          return ''
        })
      }
    } catch (cause) {
      setDeliveryError(cause instanceof Error ? cause.message : errors.transport)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const adapter = adapterRef.current
    if (!adapter) return
    const unlistenOcr = adapter.listenOcr((ev: OcrHostEvent) => {
      if (ev.kind === 'captureState') {
        if (!ev.capturing) setCaptureState('idle')
        else if (ev.paused) setCaptureState('paused')
        else setCaptureState('capturing')
        if (ev.sourceLabel) setActiveSourceLabel(ev.sourceLabel)
        return
      }
      if (ev.kind === 'captureError' || ev.kind === 'ocrError') {
        setCaptureState('error')
        setCaptureError(ev.message)
        if (ev.code === 'screenPermission') {
          void refresh()
        }
        return
      }
      if (ev.kind === 'ocrFrame') {
        setFramesEvaluated((n) => n + 1)
        setOcrDurationMs(ev.ocrDurationMs)
        setSkippedStaticFrames(ev.skippedStaticFrames)
        if (ev.previewDataUrl) setPreviewDataUrl(ev.previewDataUrl)

        const ordered = reconstructReadingOrder(ev.observations, {
          frameSeq: ev.frameSeq,
          timestampMs: ev.timestampMs,
          sourceId: ev.sourceId,
        })
        setLatestFrame(ordered)
        if (ordered.lines.length > 0) {
          setConfidenceHistory((prev) => [...prev.slice(-19), ordered.meanConfidence])
        }

        const batch = noveltyRef.current.processFrame(ordered)
        setLatestBatch(batch)
        ledgerRef.current.recordBatch(batch)
        syncLedgerState()

        if (batch.newSegments.length > 0) {
          runnerRef.current?.notifyNewQueued()
        }
      }
    })

    return () => {
      unlistenOcr()
      runnerRef.current?.stop()
      void adapter.dispose().catch(() => {})
    }
  }, [refresh, syncLedgerState])

  // Sync shared transport selection while idle
  useEffect(() => {
    const adapter = adapterRef.current
    if (!adapter || !adapter.setTransport || adapter.getTransport?.() === transport) return
    if (runnerSnapshot.phase !== 'idle') return
    void (async () => {
      if (connected) {
        await adapter.disconnectTarget().catch(() => {})
        setConnected(null)
      }
      adapter.setTransport?.(transport)
      await refresh()
    })()
  }, [connected, refresh, runnerSnapshot.phase, transport])

  // Recreate novelty engine config cleanly if user adjusts threshold without wiping transcript
  useEffect(() => {
    // Re-sync option dynamically by keeping a fresh engine only when user resets or toggles on startup
  }, [minConfidence, requireOverlap])

  const requestAxPermission = useCallback(async () => {
    const adapter = adapterRef.current
    if (!adapter) return
    try {
      const next = await adapter.requestAxPermission()
      setAvailability(next)
    } catch (cause) {
      setDeliveryError(cause instanceof Error ? cause.message : errors.transport)
    }
  }, [])

  const requestScreenPermission = useCallback(async () => {
    const adapter = adapterRef.current
    if (!adapter) return
    try {
      const next = await adapter.requestScreenPermission()
      setAvailability(next)
      if (next.screenPermission === 'granted') {
        await refresh()
      }
    } catch (cause) {
      setCaptureError(cause instanceof Error ? cause.message : errors.transport)
    }
  }, [refresh])

  const selectSource = useCallback(
    (source: OcrSourceInfo) => {
      setSelectedSourceId(source.id)
      if (source.kind === 'display') {
        setSourceKind('display')
        setSelectedDisplayId(source.displayId)
        setSelectedWindowId(undefined)
        setRegionRect(null)
      } else {
        setSourceKind('window')
        setSelectedWindowId(source.windowId)
        setRegionRect(null)
      }
    },
    [],
  )

  const pickRegion = useCallback(async () => {
    const adapter = adapterRef.current
    if (!adapter) return
    setCaptureError(undefined)
    try {
      const picked = await adapter.pickRegion()
      if (!picked.cancelled && picked.region && picked.displayId !== undefined) {
        setSourceKind('region')
        setSelectedDisplayId(picked.displayId)
        setSelectedSourceId(`display:${picked.displayId}`)
        setSelectedWindowId(undefined)
        setRegionRect(picked.region)
      }
    } catch (cause) {
      setCaptureError(cause instanceof Error ? cause.message : 'Unable to select region.')
    }
  }, [])

  const startCapture = useCallback(async () => {
    const adapter = adapterRef.current
    if (!adapter || busy) return
    setCaptureError(undefined)
    noveltyRef.current = new NoveltyEngine({
      minConfidence,
      requireOverlapAfterTranscript: requireOverlap,
    })
    // Re-commit any already-verified transcript lines if resuming a capture on same session
    for (const seg of ledgerRef.current.getSegments()) {
      if (seg.state === 'VERIFIED' || seg.state === 'QUEUED') {
        noveltyRef.current.commitExternalText(seg.rawText, seg.detectedAtMs, seg.observationIds)
      }
    }

    try {
      const res = await adapter.startCapture({
        sourceKind,
        displayId: selectedDisplayId,
        windowId: selectedWindowId,
        region: regionRect ?? undefined,
        fps,
        includePreview,
        minConfidence: 0, // filter confidence in TS Novelty Engine so low-conf items are held cleanly!
        excludeTypeX: true,
      })
      setCaptureState(res.capturing ? 'capturing' : 'idle')
      setActiveSourceLabel(res.sourceLabel)
    } catch (cause) {
      setCaptureState('error')
      setCaptureError(cause instanceof Error ? cause.message : 'Unable to start screen capture.')
    }
  }, [busy, fps, includePreview, minConfidence, regionRect, requireOverlap, selectedDisplayId, selectedWindowId, sourceKind])

  const pauseCapture = useCallback(async () => {
    await adapterRef.current?.pauseCapture()
    setCaptureState('paused')
  }, [])

  const resumeCapture = useCallback(async () => {
    await adapterRef.current?.resumeCapture()
    setCaptureState('capturing')
  }, [])

  const stopCapture = useCallback(async () => {
    await adapterRef.current?.stopCapture()
    setCaptureState('idle')
  }, [])

  const connectTarget = useCallback(
    async (id: string) => {
      const adapter = adapterRef.current
      if (!adapter || busy) return
      setBusy(true)
      setDeliveryError(undefined)
      try {
        if (connected) {
          runnerRef.current?.stop()
          await adapter.disconnectTarget()
          setConnected(null)
        }
        const target = await adapter.connectTarget(id)
        setConnected(target)
        rebuildRunner(target.supportsCorrection ?? true)
      } catch (cause) {
        setDeliveryError(cause instanceof Error ? cause.message : errors.unavailable)
        await refresh()
      } finally {
        setBusy(false)
      }
    },
    [busy, connected, rebuildRunner, refresh],
  )

  const disconnectTarget = useCallback(async () => {
    const adapter = adapterRef.current
    if (!adapter || busy) return
    setBusy(true)
    try {
      runnerRef.current?.stop()
      await adapter.disconnectTarget()
      setConnected(null)
    } finally {
      setBusy(false)
    }
  }, [busy])

  const armDelivery = useCallback(
    async (authorized: boolean) => {
      const adapter = adapterRef.current
      const runner = runnerRef.current
      if (!adapter || !runner || busy) return
      if (!authorized || !connected) {
        setDeliveryError(errors.unauthorized)
        return
      }
      if (runner.getPhase() !== 'idle' && runner.getPhase() !== 'stopped' && runner.getPhase() !== 'failed') {
        return
      }

      setBusy(true)
      setDeliveryError(undefined)
      setSessionLogged(false)

      const effectiveCorrection =
        (connected.supportsCorrection ?? true) && typingSettings.accuracy.correctionEnabled

      const handleControl = (event: Control) => {
        if (event === 'begin') {
          runner.begin()
          return
        }
        if (event === 'pause') {
          runner.pause()
          return
        }
        if (event === 'resume') {
          runner.resume()
          return
        }
        if (event === 'stop') {
          runner.stop('Stopped from RunPanel.')
          return
        }
        const msg = errors[event] ?? errors.focus
        setDeliveryError(msg)
        runner.fail(msg)
      }

      try {
        await adapter.armDelivery(
          authorized,
          typingSettings.typingMode,
          effectiveCorrection,
          handleControl,
        )
        runner.setArmed()
      } catch (cause) {
        adapter.cancelDelivery()
        setDeliveryError(
          cause instanceof AdapterError
            ? cause.message
            : cause instanceof Error
              ? cause.message
              : errors.transport,
        )
      } finally {
        setBusy(false)
      }
    },
    [busy, connected, typingSettings.accuracy.correctionEnabled, typingSettings.typingMode],
  )

  const stopDelivery = useCallback(() => {
    runnerRef.current?.stop('Stopped by user.')
    adapterRef.current?.cancelDelivery()
  }, [])

  const pauseDelivery = useCallback(() => {
    runnerRef.current?.pause()
  }, [])

  const resumeDelivery = useCallback(async () => {
    await adapterRef.current?.resumeDelivery()
  }, [])

  const reconcileSegment = useCallback(
    (id: string, action: 'requeue' | 'mark_verified' | 'dismiss') => {
      const seg = ledgerRef.current.reconcile(id, action)
      if (action === 'requeue' || action === 'mark_verified') {
        noveltyRef.current.commitExternalText(seg.rawText, seg.detectedAtMs, seg.observationIds)
      }
      if (action === 'requeue') {
        runnerRef.current?.clearBlockAndContinue()
        setDeliveryError(undefined)
        runnerRef.current?.notifyNewQueued()
      } else if (!ledgerRef.current.getHeldSegments().length) {
        runnerRef.current?.clearBlockAndContinue()
        setDeliveryError(undefined)
      }
      syncLedgerState()
    },
    [syncLedgerState],
  )

  const completeAndRecordSession = useCallback(() => {
    const counters = ledgerRef.current.getCounters()
    const snap = runnerRef.current?.snapshot()
    if (!snap || snap.verifiedChars <= 0) return
    const elapsedMs = Math.max(1, snap.activeDeliveryMs)
    const meanConf =
      confidenceHistory.length > 0
        ? confidenceHistory.reduce((s, c) => s + c, 0) / confidenceHistory.length
        : null

    save({
      mode: 'ocr',
      status: 'completed',
      elapsedMs,
      targetWpm: settingsRef.current.targetWpm,
      total: counters.charsQueued,
      scheduled: counters.charsQueued,
      scheduledWpm: snap.actualWpm,
      delivered: snap.verifiedChars,
      correct: snap.verifiedChars,
      incorrect: 0,
      accuracy: counters.charsQueued > 0 ? (counters.charsVerified / counters.charsQueued) * 100 : 100,
      wpm: snap.actualWpm,
      meanLatencyMs: ocrDurationMs,
      maxLatencyMs: null,
      meanLagMs: null,
      maxLagMs: null,
      delayed: 0,
      missed: 0,
      behind: counters.backlogChars,
      finishedAt: Date.now(),
      ocr: {
        typingMode: settingsRef.current.typingMode,
        charsDetected: counters.charsDetected,
        charsNew: counters.charsNew,
        charsQueued: counters.charsQueued,
        charsDelivered: snap.deliveredChars,
        charsVerified: counters.charsVerified,
        charsHeld: counters.charsHeld,
        duplicatesPrevented: counters.duplicatesPrevented,
        meanConfidence: meanConf,
      },
    })
    setSessionLogged(true)
  }, [confidenceHistory, ocrDurationMs, save])

  const clearTranscriptAndReset = useCallback(() => {
    runnerRef.current?.resetStats()
    adapterRef.current?.cancelDelivery()
    noveltyRef.current.reset()
    ledgerRef.current.reset()
    setLatestFrame(null)
    setLatestBatch(null)
    setConfidenceHistory([])
    setFramesEvaluated(0)
    setSkippedStaticFrames(0)
    setOcrDurationMs(null)
    setDeliveryError(undefined)
    setCaptureError(undefined)
    setSessionLogged(false)
    syncLedgerState()
  }, [syncLedgerState])

  const counters = ledgerRef.current.getCounters()
  const meanConfidence =
    confidenceHistory.length > 0
      ? confidenceHistory.reduce((s, c) => s + c, 0) / confidenceHistory.length
      : latestFrame?.meanConfidence ?? null

  return {
    transport,
    availability,
    sources,
    sourceKind,
    setSourceKind,
    selectedSourceId,
    selectedDisplayId,
    selectedWindowId,
    regionRect,
    setRegionRect,
    activeSourceLabel,
    fps,
    setFps,
    minConfidence,
    setMinConfidence,
    includePreview,
    setIncludePreview,
    requireOverlap,
    setRequireOverlap,
    connected,
    captureState,
    captureError,
    deliveryError,
    busy,
    typingSettings,
    setTypingSettings,
    previewDataUrl,
    latestFrame,
    latestBatch,
    ocrDurationMs,
    skippedStaticFrames,
    framesEvaluated,
    meanConfidence,
    segments,
    transcriptText,
    runnerSnapshot,
    runnerPhase: runnerSnapshot.phase as RunnerPhase,
    counters,
    sessionLogged,
    refresh,
    requestAxPermission,
    requestScreenPermission,
    selectSource,
    pickRegion,
    startCapture,
    pauseCapture,
    resumeCapture,
    stopCapture,
    connectTarget,
    disconnectTarget,
    armDelivery,
    stopDelivery,
    pauseDelivery,
    resumeDelivery,
    reconcileSegment,
    completeAndRecordSession,
    clearTranscriptAndReset,
  }
}
