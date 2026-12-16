import { useState } from 'react'
import {
  AlertTriangle,
  Cable,
  CheckCircle2,
  Crop,
  Eye,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ScanText,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  Unplug,
} from 'lucide-react'
import { PerformanceSummary } from '../../components/PerformanceSummary.tsx'
import type { ConsistencyLevel } from '../../engine/consistency.ts'
import { MAX_HUMAN_WPM, MIN_HUMAN_WPM } from '../../engine/human.ts'
import type { LiveOcrTypingMode } from '../../engine/ocr/types.ts'
import { useLiveOcr } from '../../hooks/useLiveOcr.ts'
import type { Result } from '../../types/app.ts'
import { metric } from '../../utils/format.ts'

interface Props {
  save(result: Result): void
  history: Result[]
  open(): void
  useCgEventTransport?: boolean
}

export function LiveOcr({ history, open, save, useCgEventTransport = false }: Props) {
  const [authorized, setAuthorized] = useState(false)
  const ocr = useLiveOcr(save, useCgEventTransport)

  const {
    transport,
    availability,
    sources,
    sourceKind,
    selectedSourceId,
    regionRect,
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
    runnerPhase,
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
  } = ocr

  const isUnavailable = availability.permission === 'unavailable'
  const axDenied = availability.permission === 'denied'
  const screenDenied = availability.screenPermission === 'denied'
  const capturing = captureState === 'capturing'
  const capturePaused = captureState === 'paused'
  const deliveryActive = runnerPhase === 'armed' || runnerPhase === 'running' || runnerPhase === 'paused'
  const heldSegments = segments.filter((s) => s.state === 'UNCERTAIN' || s.state === 'FAILED')
  const verifiedSegments = segments.filter((s) => s.state === 'VERIFIED')
  const queuedSegments = segments.filter((s) => s.state === 'QUEUED' || s.state === 'DELIVERING')

  const isHuman = typingSettings.typingMode === 'human'
  const minWpm = isHuman ? MIN_HUMAN_WPM : 20
  const maxWpm = isHuman ? MAX_HUMAN_WPM : 1500
  const effectiveCorrectionDisabled =
    isHuman && connected?.supportsCorrection === false

  const metricsGrid = [
    ['Detected chars', counters.charsDetected.toLocaleString('en-US')],
    ['Classified new', counters.charsNew.toLocaleString('en-US')],
    ['Queued chars', counters.charsQueued.toLocaleString('en-US')],
    ['Delivered chars', runnerSnapshot.deliveredChars.toLocaleString('en-US')],
    ['Verified chars', counters.charsVerified.toLocaleString('en-US')],
    ['Held for review', counters.charsHeld.toLocaleString('en-US')],
    ['Dup. prevented', counters.duplicatesPrevented.toLocaleString('en-US')],
    ['Queue / backlog', `${counters.queueDepth} (${counters.backlogChars} chars)`],
    ['Actual WPM', metric(runnerSnapshot.actualWpm)],
    ['Mean OCR conf.', meanConfidence == null ? '—' : Math.round(meanConfidence * 100) + '%'],
  ]

  function setTypingMode(next: LiveOcrTypingMode) {
    setTypingSettings((prev) => ({
      ...prev,
      typingMode: next,
      targetWpm:
        next === 'human'
          ? Math.min(MAX_HUMAN_WPM, Math.max(MIN_HUMAN_WPM, prev.targetWpm))
          : prev.targetWpm,
    }))
  }

  return (
    <div className="ocr">
      <div className="page-head flex flex-wrap items-center justify-between gap-3">
        <h1>Live OCR</h1>
        <div className="flex items-center gap-3">
          <span className="hint">
            Transport: {transport === 'cgevent' ? 'CGEvent Keyboard' : 'Accessibility Insertion'}
          </span>
          {capturing && (
            <span
              role="status"
              className="flex items-center gap-2 rounded-full border border-teal-500/60 bg-teal-950/60 px-3 py-1 text-xs font-medium text-teal-200"
          >
            <Eye size={14} />
            Screen capture active · {activeSourceLabel}
          </span>
        )}
        {capturePaused && (
          <span
            role="status"
            className="flex items-center gap-2 rounded-full border border-amber-500/50 bg-amber-950/40 px-3 py-1 text-xs font-medium text-amber-200"
          >
            <Pause size={14} />
            Capture paused · queue &amp; transcript preserved
          </span>
        )}
        </div>
      </div>

      {/* Permissions & Host Check */}
      <section className="panel detail">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="eyebrow">Step 1 · Permissions &amp; Target App</div>
            <p className="mt-1">
              Screen Recording reads only your chosen screen region locally via Vision OCR.
              Accessibility inserts verified new text into the connected editor. No screenshots or text leave your Mac.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="secondary" onClick={() => void refresh()} disabled={busy}>
              <RefreshCw size={15} />
              Refresh
            </button>
            {screenDenied && (
              <button className="primary" onClick={() => void requestScreenPermission()} disabled={busy}>
                <Monitor size={15} />
                Grant Screen Recording
              </button>
            )}
            {axDenied && (
              <button className="primary" onClick={() => void requestAxPermission()} disabled={busy}>
                <ShieldCheck size={15} />
                Grant Accessibility
              </button>
            )}
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 text-sm">
          <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 flex items-center justify-between">
            <span>Screen Recording permission</span>
            <strong className={availability.screenPermission === 'granted' ? 'text-teal-300' : 'text-amber-300'}>
              {isUnavailable
                ? 'macOS app required'
                : availability.screenPermission === 'granted'
                  ? 'Granted'
                  : 'Required'}
            </strong>
          </div>
          <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3 flex items-center justify-between">
            <span>Accessibility permission</span>
            <strong className={availability.permission === 'granted' ? 'text-teal-300' : 'text-amber-300'}>
              {isUnavailable
                ? 'macOS app required'
                : availability.permission === 'granted'
                  ? 'Granted'
                  : 'Required'}
            </strong>
          </div>
        </div>

        {isUnavailable && (
          <div className="alert mt-4 flex items-center gap-3">
            <ShieldAlert size={18} />
            <span>
              Launch the native TypeX desktop app (`build/TypeX.app`) for ScreenCaptureKit, Vision OCR,
              and Accessibility target delivery.
            </span>
          </div>
        )}

        {/* Target application selector */}
        <div className="mt-5">
          <div className="text-xs font-mono uppercase tracking-wider text-zinc-400 mb-2">
            Destination Editor
          </div>
          <div className="flex flex-wrap gap-2">
            {availability.targets.map((item) => {
              const isSelected = connected?.id === item.id
              return (
                <button
                  key={item.id}
                  className={isSelected ? 'primary' : 'choice'}
                  disabled={!item.available || busy || deliveryActive}
                  onClick={() => void connectTarget(item.id)}
                >
                  <Cable size={15} />
                  {item.name}
                  {!item.available && ' (closed)'}
                </button>
              )
            })}
            {connected && (
              <button
                className="secondary"
                disabled={busy || deliveryActive}
                onClick={() => void disconnectTarget()}
              >
                <Unplug size={15} />
                Disconnect {connected.name}
              </button>
            )}
          </div>
          {connected && (
            <p className="hint mt-2">
              Connected target: <strong>{connected.name}</strong>
              {connected.supportsCorrection === false
                ? ' · Browser textarea detected (range deletion disabled for safety)'
                : ' · Full readback & correction verification ready'}
            </p>
          )}
        </div>
      </section>

      {/* Step 2 · Screen / Window / Region Selection & Preview */}
      <section className="panel detail mt-5 grid gap-5 lg:grid-cols-2">
        <div>
          <div className="eyebrow">Step 2 · Capture Source &amp; Vision OCR</div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="secondary"
              disabled={isUnavailable || screenDenied || capturing || capturePaused}
              onClick={() => void pickRegion()}
            >
              <Crop size={15} />
              Pick screen region
            </button>
            {!capturing && !capturePaused ? (
              <button
                className="primary"
                disabled={isUnavailable || screenDenied || (!selectedSourceId && !regionRect)}
                onClick={() => void startCapture()}
              >
                <Play size={15} fill="currentColor" />
                Start capture
              </button>
            ) : capturePaused ? (
              <button className="primary" onClick={() => void resumeCapture()}>
                <Play size={15} fill="currentColor" />
                Resume capture
              </button>
            ) : (
              <button className="secondary" onClick={() => void pauseCapture()}>
                <Pause size={15} />
                Pause capture
              </button>
            )}
            {(capturing || capturePaused) && (
              <button className="secondary" onClick={() => void stopCapture()}>
                <Square size={14} fill="currentColor" />
                Stop capture
              </button>
            )}
          </div>

          <label className="block mt-4 text-xs font-mono uppercase tracking-wider text-zinc-400">
            Display or Window Source (TypeX windows excluded)
            <select
              className="mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
              value={selectedSourceId}
              disabled={capturing || capturePaused}
              onChange={(e) => {
                const found = sources.find((s) => s.id === e.target.value)
                if (found) selectSource(found)
              }}
            >
              {sources.length === 0 && <option value="">No capture sources loaded</option>}
              {sources.map((src) => (
                <option key={src.id} value={src.id}>
                  [{src.kind === 'display' ? 'Display' : 'Window'}] {src.name}
                </option>
              ))}
            </select>
          </label>

          {sourceKind === 'region' && regionRect && (
            <div className="mt-2 rounded border border-teal-800/70 bg-teal-950/40 px-3 py-2 text-xs font-mono text-teal-200">
              Selected region: x={regionRect.x}, y={regionRect.y}, {regionRect.width}×{regionRect.height} px
            </div>
          )}

          <div className="mt-4 grid gap-3 sm:grid-cols-2 text-xs">
            <label className="block">
              <div className="flex justify-between text-zinc-300 mb-1">
                <span>Eval rate</span>
                <span className="font-mono">{fps} Hz</span>
              </div>
              <input
                type="range"
                min={2}
                max={5}
                step={1}
                value={fps}
                disabled={capturing || capturePaused}
                onChange={(e) => setFps(Number(e.target.value))}
                className="w-full"
              />
            </label>
            <label className="block">
              <div className="flex justify-between text-zinc-300 mb-1">
                <span>Min confidence</span>
                <span className="font-mono">{Math.round(minConfidence * 100)}%</span>
              </div>
              <input
                type="range"
                min={35}
                max={90}
                step={5}
                value={Math.round(minConfidence * 100)}
                onChange={(e) => setMinConfidence(Number(e.target.value) / 100)}
                className="w-full"
              />
            </label>
          </div>

          <div className="mt-3 flex flex-wrap gap-4 text-xs text-zinc-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includePreview}
                onChange={(e) => setIncludePreview(e.target.checked)}
              />
              Show local capture preview
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={requireOverlap}
                onChange={(e) => setRequireOverlap(e.target.checked)}
              />
              Hold unanchored page jumps for review
            </label>
          </div>

          {captureError && (
            <div className="alert mt-3 flex items-center gap-2">
              <AlertTriangle size={16} />
              <span>{captureError}</span>
            </div>
          )}
        </div>

        {/* Capture Preview + Telemetry */}
        <div>
          <div className="flex items-center justify-between text-xs font-mono uppercase tracking-wider text-zinc-400 mb-2">
            <span>Capture Preview (In-Memory Only)</span>
            <span>
              {framesEvaluated} OCR evals · {skippedStaticFrames} static skipped
              {ocrDurationMs != null ? ` · ${ocrDurationMs.toFixed(1)} ms` : ''}
            </span>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/90 min-h-[190px] flex items-center justify-center overflow-hidden p-2">
            {previewDataUrl ? (
              <img
                src={previewDataUrl}
                alt="Live OCR capture region preview"
                className="max-h-[240px] w-auto rounded object-contain"
              />
            ) : (
              <span className="text-xs text-zinc-500">
                {capturing ? 'Waiting for frame change or preview disabled…' : 'Start capture to preview region'}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Step 3 · Typing Engine Configuration & RunPanel Controls */}
      <section className="panel detail mt-5">
        <div className="eyebrow">Step 3 · Typing Engine &amp; Delivery Authorization</div>

        <div className="mt-4 grid gap-4 md:grid-cols-3">
          <div>
            <div className="text-xs text-zinc-400 mb-1.5">Execution Engine</div>
            <div className="flex gap-2">
              <button
                className={typingSettings.typingMode === 'external' ? 'primary' : 'choice'}
                disabled={deliveryActive}
                onClick={() => setTypingMode('external')}
              >
                External Paced
              </button>
              <button
                className={typingSettings.typingMode === 'human' ? 'primary' : 'choice'}
                disabled={deliveryActive}
                onClick={() => setTypingMode('human')}
              >
                Human Mode
              </button>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs text-zinc-400 mb-1.5">
              <span>Target WPM {isHuman ? '(20–150 capped)' : '(Paced)'}</span>
              <span className="font-mono text-zinc-200">{typingSettings.targetWpm} WPM</span>
            </div>
            <input
              type="range"
              min={minWpm}
              max={maxWpm}
              step={isHuman ? 5 : 10}
              value={typingSettings.targetWpm}
              onChange={(e) =>
                setTypingSettings((prev) => ({ ...prev, targetWpm: Number(e.target.value) }))
              }
              className="w-full"
            />
          </div>

          {isHuman && (
            <div className="flex flex-col gap-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-400">Consistency</span>
                <div className="flex gap-1">
                  {(['high', 'medium', 'low'] as ConsistencyLevel[]).map((level) => (
                    <button
                      key={level}
                      className={typingSettings.consistency === level ? 'primary !min-h-7 !px-2.5 !text-xs' : 'choice !min-h-7 !px-2.5 !text-xs'}
                      disabled={deliveryActive}
                      onClick={() => setTypingSettings((prev) => ({ ...prev, consistency: level }))}
                    >
                      {level}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-zinc-400">Target Accuracy</span>
                <select
                  className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs"
                  value={typingSettings.accuracy.targetAccuracy}
                  disabled={deliveryActive}
                  onChange={(e) => {
                    const targetAccuracy = Number(e.target.value)
                    setTypingSettings((prev) => ({
                      ...prev,
                      accuracy: {
                        ...prev.accuracy,
                        targetAccuracy,
                        correctionEnabled:
                          targetAccuracy < 100 && connected?.supportsCorrection !== false,
                      },
                    }))
                  }}
                >
                  {[100, 99, 97, 95, 90].map((v) => (
                    <option key={v} value={v}>
                      {v}%
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>

        {effectiveCorrectionDisabled && (
          <p className="hint mt-2 text-amber-300">
            Notice: Connected browser target forces caret-to-end; automatic backspace corrections are disabled for safety.
          </p>
        )}

        <label className="mt-4 flex items-center gap-2.5 text-sm text-zinc-200 cursor-pointer">
          <input
            type="checkbox"
            checked={authorized}
            disabled={deliveryActive}
            onChange={(e) => setAuthorized(e.target.checked)}
          />
          Authorize Live OCR to deliver only newly detected, verified segments into {connected?.name ?? 'the connected target'} after I click Begin in the floating RunPanel.
        </label>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            className="primary"
            disabled={!connected || !authorized || deliveryActive || busy || isUnavailable}
            onClick={() => void armDelivery(authorized)}
          >
            <ScanText size={15} />
            Arm Live OCR Delivery
          </button>

          {runnerPhase === 'running' && (
            <button className="secondary" onClick={pauseDelivery}>
              <Pause size={15} />
              Pause Typing
            </button>
          )}
          {runnerPhase === 'paused' && (
            <button className="primary" onClick={() => void resumeDelivery()}>
              <Play size={15} />
              Resume (or click RunPanel)
            </button>
          )}
          {deliveryActive && (
            <button className="secondary" onClick={stopDelivery}>
              <Square size={14} fill="currentColor" />
              Stop Delivery
            </button>
          )}
          <button
            className="secondary"
            disabled={runnerSnapshot.verifiedChars === 0 || sessionLogged}
            onClick={completeAndRecordSession}
          >
            <CheckCircle2 size={15} />
            {sessionLogged ? 'Recorded to Performance' : 'Record Session'}
          </button>
          <button className="secondary ml-auto" onClick={clearTranscriptAndReset}>
            <RotateCcw size={15} />
            Clear Transcript &amp; Reset
          </button>
        </div>

        {/* Status & Current Delivery Progress */}
        <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono text-zinc-300">
              Delivery state: <strong className="text-teal-300 uppercase">{runnerPhase}</strong>
              {runnerPhase === 'armed' && ' · Focus destination editor and click Begin in floating RunPanel'}
              {runnerSnapshot.currentSegmentText &&
                ` · Typing segment (${Math.round(runnerSnapshot.currentSegmentProgress * 100)}%)`}
            </span>
            <span className="font-mono text-zinc-400">
              Active typing time: {(runnerSnapshot.activeDeliveryMs / 1000).toFixed(2)}s
            </span>
          </div>
          <div className="mt-2 h-2 w-full rounded bg-zinc-900 overflow-hidden">
            <div
              className="h-full bg-teal-400 transition-all"
              style={{
                width: `${Math.min(100, Math.round(runnerSnapshot.currentSegmentProgress * 100))}%`,
              }}
            />
          </div>
          {deliveryError && (
            <div className="alert mt-3 flex items-center gap-2">
              <AlertTriangle size={16} />
              <span>{deliveryError}</span>
            </div>
          )}
        </div>
      </section>

      {/* Metrics Grid */}
      <section className="panel detail mt-5">
        <h2>Live OCR Counters &amp; Deduplication</h2>
        <dl className="grid grid-cols-2 sm:grid-cols-5 gap-4 mt-4">
          {metricsGrid.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Held / Uncertain / Failed Review Queue (Never hidden!) */}
      {heldSegments.length > 0 && (
        <section className="panel detail mt-5 border border-amber-600/50">
          <div className="flex items-center gap-2 text-amber-300">
            <AlertTriangle size={18} />
            <h2>Held / Uncertain Segments Requiring Review ({heldSegments.length})</h2>
          </div>
          <p className="hint mt-1">
            TypeX held these observations instead of risking duplicate or corrupted edits (e.g., low OCR confidence,
            in-place edits, or partial delivery before focus loss). Review your destination editor before reconciling.
          </p>
          <div className="mt-3 space-y-2">
            {heldSegments.map((seg) => (
              <div
                key={seg.id}
                className="rounded-lg border border-amber-500/40 bg-amber-950/20 p-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="text-xs font-mono text-amber-300">
                    [{seg.state}] {seg.classification} · conf {Math.round(seg.confidence * 100)}%
                  </div>
                  <pre className="mt-1 text-xs font-mono text-zinc-100 whitespace-pre-wrap break-words">
                    {seg.rawText}
                  </pre>
                  {seg.reason && <div className="text-xs text-zinc-400 mt-1">{seg.reason}</div>}
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  <button
                    className="primary !min-h-8 !px-3 !text-xs"
                    onClick={() => reconcileSegment(seg.id, 'requeue')}
                  >
                    Approve &amp; Queue
                  </button>
                  <button
                    className="secondary !min-h-8 !px-3 !text-xs"
                    onClick={() => reconcileSegment(seg.id, 'mark_verified')}
                  >
                    Mark Already Typed
                  </button>
                  <button
                    className="secondary !min-h-8 !px-3 !text-xs"
                    onClick={() => reconcileSegment(seg.id, 'dismiss')}
                  >
                    <Trash2 size={13} />
                    Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Three Text Previews: Current OCR, Newly Classified, Rolling Processed Transcript */}
      <section className="mt-5 grid gap-5 lg:grid-cols-3">
        <div className="panel detail">
          <div className="eyebrow">OCR Frame Text</div>
          <p className="hint mt-1">
            {latestFrame
              ? `Frame #${latestFrame.frameSeq} · ${latestFrame.lines.length} lines · ${latestFrame.columnsDetected} col(s)`
              : 'No frame recognized yet'}
          </p>
          <pre className="mt-3 max-h-60 overflow-auto rounded-lg bg-zinc-950/80 p-3 text-xs font-mono text-zinc-200 whitespace-pre-wrap">
            {latestFrame?.fullText || '—'}
          </pre>
        </div>

        <div className="panel detail">
          <div className="eyebrow">Newly Detected Queue ({queuedSegments.length} pending)</div>
          <p className="hint mt-1">
            Latest frame new text:{' '}
            {latestBatch ? `${latestBatch.charsNew} new, ${latestBatch.duplicatesPrevented} dup skipped` : '—'}
          </p>
          <div className="mt-3 max-h-60 overflow-auto space-y-1.5">
            {queuedSegments.length === 0 ? (
              <div className="rounded-lg bg-zinc-950/80 p-3 text-xs font-mono text-zinc-500">Queue empty</div>
            ) : (
              queuedSegments.map((seg) => (
                <div key={seg.id} className="rounded border border-zinc-800 bg-zinc-950/80 p-2 text-xs font-mono">
                  <span className="text-teal-300">[{seg.state}]</span> {seg.rawText}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="panel detail">
          <div className="eyebrow">Previously Processed ({verifiedSegments.length} verified)</div>
          <p className="hint mt-1">Rolling source transcript protected against duplicate re-typing.</p>
          <pre className="mt-3 max-h-60 overflow-auto rounded-lg bg-zinc-950/80 p-3 text-xs font-mono text-zinc-300 whitespace-pre-wrap">
            {transcriptText || '—'}
          </pre>
        </div>
      </section>

      <PerformanceSummary history={history} mode="ocr" open={open} />
    </div>
  )
}
