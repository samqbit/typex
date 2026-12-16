import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  Cable,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Unplug,
  UserCheck,
} from 'lucide-react'
import { PerformanceSummary } from '../../components/PerformanceSummary.tsx'
import { ACCURACY_PRESETS, MAX_ACCURACY, MIN_ACCURACY, validAccuracy } from '../../engine/accuracy.ts'
import type { ConsistencyLevel } from '../../engine/consistency.ts'
import { MAX_HUMAN_WPM, MIN_HUMAN_WPM, type HumanMeasurement } from '../../engine/human.ts'
import { useHuman } from '../../hooks/useHuman.ts'
import { passages, type Passage } from '../../settings/config.ts'
import type { Result } from '../../types/app.ts'
import { metric } from '../../utils/format.ts'

interface Props {
  passage: Passage
  save(result: Result): void
  history: Result[]
  open(): void
  useCgEventTransport?: boolean
}

const consistencyOptions: ReadonlyArray<{ id: ConsistencyLevel; label: string }> = [
  { id: 'uniform', label: 'Uniform' },
  { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium' },
  { id: 'low', label: 'Low' },
]

function statusSummary(phase: string, state: HumanMeasurement | null): string {
  if (phase === 'armed') return 'Armed · focus target editor and click Begin in the floating RunPanel'
  if (!state) return 'Ready to arm'
  if (state.status === 'failed') return 'Incomplete'
  if (state.status === 'paused') return 'Paused · click Resume or Stop in the floating RunPanel'
  if (state.status === 'stopped') return 'Stopped before completion'
  if (state.status === 'completed') {
    return state.verified ? 'Completed · exact document verified' : 'Completed (unverified)'
  }
  return `Typing · ${state.deliveredChars} / ${state.expectedChars} chars`
}

export function Human({ passage, history, open, save, useCgEventTransport = false }: Props) {
  const [speed, setSpeed] = useState(65)
  const [accuracyPreset, setAccuracyPreset] = useState<number | 'custom'>(97)
  const [customAccuracy, setCustomAccuracy] = useState('92')
  const [consistency, setConsistency] = useState<ConsistencyLevel>('medium')
  const [correctionEnabled, setCorrectionEnabled] = useState(true)
  const [correctionProbPct, setCorrectionProbPct] = useState(85)
  const [correctionDelayMs, setCorrectionDelayMs] = useState(180)
  const [showAdvanced, setShowAdvanced] = useState(false)

  const [source, setSource] = useState<Passage | 'Custom text'>(passage)
  const [customText, setCustomText] = useState('')
  const [authorized, setAuthorized] = useState(false)

  const targetAccuracy = accuracyPreset === 'custom' ? Number(customAccuracy) : accuracyPreset
  const accuracyValid = validAccuracy(targetAccuracy)
  const target = source === 'Custom text' ? customText : passages[source]
  const totalChars = useMemo(() => Array.from(target).length, [target])

  const humanConfig = useMemo(
    () => ({
      targetWpm: speed,
      consistency,
      accuracy: {
        targetAccuracy: accuracyValid ? targetAccuracy : 100,
        correctionEnabled,
        correctionProbability: Math.max(0, Math.min(1, correctionProbPct / 100)),
        correctionDelayMs: Math.max(0, correctionDelayMs),
      },
    }),
    [accuracyValid, consistency, correctionDelayMs, correctionEnabled, correctionProbPct, speed, targetAccuracy],
  )

  const {
    transport,
    availability,
    connected,
    phase,
    state,
    error,
    busy,
    refreshAttemptedWhileDenied,
    refresh,
    requestPermission,
    connect,
    disconnect,
    arm,
    stop,
    reset,
  } = useHuman(target, humanConfig, save, useCgEventTransport)

  const active = phase !== 'idle'
  const valid = totalChars > 0 && accuracyValid && speed >= MIN_HUMAN_WPM && speed <= MAX_HUMAN_WPM
  const isUnavailable = availability.permission === 'unavailable'
  const isDenied = availability.permission === 'denied'
  const progress = state && state.expectedChars > 0 ? Math.min(1, state.deliveredChars / state.expectedChars) : 0

  const readings = [
    ['Raw WPM', metric(state?.rawWpm ?? null)],
    ['Net WPM', metric(state?.netWpm ?? state?.actualWpm ?? null)],
    ['Gross WPM', metric(state?.grossWpm ?? null)],
    ['First-Attempt Acc.', state?.firstAttemptAccuracy == null ? '—' : metric(state.firstAttemptAccuracy) + '%'],
    ['Final Acc.', state?.finalAccuracy == null ? '—' : metric(state.finalAccuracy) + '%'],
    ['Timing CV', state?.timingCV == null ? '—' : state.timingCV.toFixed(3)],
  ]

  return (
    <div className="human">
      <div className="page-head flex flex-wrap items-center justify-between gap-3">
        <h1>Human Mode</h1>
        <span className="hint">
          Transport: {transport === 'cgevent' ? 'CGEvent Keyboard' : 'Accessibility Insertion'}
        </span>
      </div>

      <section className="panel detail">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="eyebrow">
              {isUnavailable
                ? 'Host unavailable'
                : isDenied
                  ? 'Permission required'
                  : connected
                    ? 'Connected · ' + connected.name
                    : '20–150 WPM Simulation'}
            </div>
            <h2 className="mt-3 flex gap-3 items-center">
              {connected ? <CheckCircle2 size={20} /> : <UserCheck size={20} />}
              {isUnavailable
                ? 'Open TypeX for macOS'
                : isDenied
                  ? 'Accessibility access required'
                  : connected
                    ? connected.name
                    : 'Select a target application'}
            </h2>
          </div>
          <button className="secondary" disabled={active || busy} onClick={() => void refresh()}>
            <RefreshCw size={15} />
            Refresh
          </button>
        </div>

        {isUnavailable && (
          <p className="my-4">
            This browser session has no native desktop bridge. Launch the built macOS application
            (TypeX.app) to run Human Mode with Accessibility insertion and range-verified
            corrections.
          </p>
        )}

        {isDenied && (
          <div className="my-4 flex flex-col gap-3">
            <p className="flex items-center gap-2">
              <ShieldAlert size={17} />
              Grant Accessibility permission to <strong>TypeX</strong> in System Settings → Privacy
              &amp; Security → Accessibility, then click Refresh.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                className="secondary"
                disabled={active || busy}
                onClick={() => void requestPermission()}
              >
                Open Accessibility Settings
              </button>
            </div>
            <p className="hint">
              {refreshAttemptedWhileDenied
                ? 'Still denied after Refresh: if TypeX is already toggled on in Accessibility (or was just rebuilt with ad-hoc signing), remove and re-add TypeX in System Settings, then quit and reopen TypeX.'
                : 'If macOS does not apply the permission immediately after toggling it on, quit and reopen TypeX.'}
            </p>
          </div>
        )}

        {!isUnavailable && (
          <div className="flex flex-wrap gap-2 mt-4">
            {availability.targets.map((item) => {
              const isSelected = connected?.id === item.id
              return (
                <button
                  key={item.id}
                  className={isSelected ? 'primary' : 'choice'}
                  disabled={active || busy || isDenied || !item.available}
                  onClick={() => (isSelected ? void disconnect() : void connect(item.id))}
                >
                  {isSelected ? <Unplug size={15} /> : <Cable size={15} />}
                  {item.name} · {item.available ? (isSelected ? 'Connected' : 'Available') : 'Not running'}
                </button>
              )
            })}
          </div>
        )}

        <p className="hint flex items-center gap-2 mt-4">
          <ShieldCheck size={17} />
          Uses verified Accessibility insertion and range-checked corrections strictly within the
          authorized region.
        </p>
      </section>

      <section className="panel detail benchmark mt-6">
        <fieldset disabled={active} className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <label htmlFor="human-speed" className="font-medium">
              Target speed: <strong>{speed} WPM</strong> (20–150 WPM)
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                id="human-speed"
                type="range"
                min={MIN_HUMAN_WPM}
                max={MAX_HUMAN_WPM}
                value={speed}
                onChange={(e) => {
                  reset()
                  setSpeed(Number(e.target.value))
                }}
              />
              <input
                type="number"
                aria-label="Human speed WPM"
                min={MIN_HUMAN_WPM}
                max={MAX_HUMAN_WPM}
                value={speed}
                onChange={(e) => {
                  const val = Number(e.target.value)
                  if (Number.isFinite(val) && val >= MIN_HUMAN_WPM && val <= MAX_HUMAN_WPM) {
                    reset()
                    setSpeed(val)
                  }
                }}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="hint mr-1">Speed presets:</span>
            {[20, 50, 65, 100, 125, 150].map((presetWpm) => (
              <button
                key={presetWpm}
                className="choice"
                aria-pressed={speed === presetWpm}
                onClick={() => {
                  reset()
                  setSpeed(presetWpm)
                }}
              >
                {presetWpm} WPM
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="hint mr-1">Accuracy:</span>
            {ACCURACY_PRESETS.map((pct) => (
              <button
                key={pct}
                className="choice"
                aria-pressed={accuracyPreset === pct}
                onClick={() => {
                  reset()
                  setAccuracyPreset(pct)
                }}
              >
                {pct}%
              </button>
            ))}
            <button
              className="choice"
              aria-pressed={accuracyPreset === 'custom'}
              onClick={() => {
                reset()
                setAccuracyPreset('custom')
              }}
            >
              Custom
            </button>
            {accuracyPreset === 'custom' && (
              <label className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={MIN_ACCURACY}
                  max={MAX_ACCURACY}
                  step="0.5"
                  aria-label="Custom accuracy percentage"
                  value={customAccuracy}
                  onChange={(e) => {
                    reset()
                    setCustomAccuracy(e.target.value)
                  }}
                />
                %
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="hint mr-1">Consistency:</span>
            {consistencyOptions.map((opt) => (
              <button
                key={opt.id}
                className="choice"
                aria-pressed={consistency === opt.id}
                onClick={() => {
                  reset()
                  setConsistency(opt.id)
                }}
              >
                {opt.label}
              </button>
            ))}
            <button
              type="button"
              className="secondary ml-auto"
              onClick={() => setShowAdvanced((v) => !v)}
            >
              {showAdvanced ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              Advanced
            </button>
          </div>

          {connected?.supportsCorrection === false && (
            <p className="hint" role="note">
              Automatic backspace corrections are disabled for {connected.name}: browser editors
              such as Tensor Typing force the caret to the end and reject AX range deletion.
              Target accuracy is still respected using un-corrected typo pacing.
            </p>
          )}

          {showAdvanced && (
            <div className="panel p-4 flex flex-col gap-3">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={connected?.supportsCorrection === false}
                  checked={connected?.supportsCorrection === false ? false : correctionEnabled}
                  onChange={(e) => {
                    reset()
                    setCorrectionEnabled(e.target.checked)
                  }}
                />
                <span>
                  Enable error corrections (AX range-verified backspace + retype)
                  {connected?.supportsCorrection === false ? ' — unsupported on browser targets' : ''}
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2">
                  <span>Correction probability:</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    disabled={!correctionEnabled}
                    value={correctionProbPct}
                    onChange={(e) => {
                      reset()
                      setCorrectionProbPct(Number(e.target.value))
                    }}
                  />
                  <span>{correctionProbPct}%</span>
                </label>
                <label className="flex items-center gap-2">
                  <span>Correction delay:</span>
                  <input
                    type="number"
                    min={20}
                    max={2000}
                    step={10}
                    disabled={!correctionEnabled}
                    value={correctionDelayMs}
                    onChange={(e) => {
                      reset()
                      setCorrectionDelayMs(Math.max(0, Number(e.target.value) || 0))
                    }}
                  />
                  <span>ms</span>
                </label>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Human passage"
              value={source}
              onChange={(e) => {
                reset()
                setAuthorized(false)
                setSource(e.target.value as typeof source)
              }}
            >
              {[...Object.keys(passages), 'Custom text'].map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
            <span className="hint">{totalChars} chars</span>
          </div>
        </fieldset>

        {source === 'Custom text' && !active && !state && (
          <textarea
            aria-label="Custom human text"
            rows={3}
            value={customText}
            placeholder="Enter passage for Human Mode"
            onChange={(e) => {
              setAuthorized(false)
              setCustomText(e.target.value)
            }}
          />
        )}

        {!valid && (
          <p role="alert">
            {!totalChars
              ? 'Enter text to begin.'
              : !accuracyValid
                ? `Accuracy must be between ${MIN_ACCURACY}% and ${MAX_ACCURACY}%.`
                : `Speed must be between ${MIN_HUMAN_WPM} and ${MAX_HUMAN_WPM} WPM.`}
          </p>
        )}

        <dl className="readings grid grid-cols-2 sm:grid-cols-6 gap-4">
          {readings.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="eyebrow" role="status">
            {phase !== 'idle' ? phase : (state?.status ?? 'Ready')}
          </span>
          <span className="hint">{statusSummary(phase, state)}</span>
        </div>

        <progress aria-label="Human Mode progress" value={progress} max={1} />

        {!active && (
          <label className="flex items-start gap-2.5 mt-2 cursor-pointer">
            <input
              type="checkbox"
              checked={authorized}
              disabled={!connected || !valid}
              onChange={(e) => setAuthorized(e.target.checked)}
            />
            <span>
              I authorize TypeX to run Human Mode ({speed} WPM, {consistency} consistency,{' '}
              {targetAccuracy}% target accuracy) on <strong>{connected?.name ?? 'target'}</strong>.
            </span>
          </label>
        )}

        {(state?.error || error) && (
          <p role="alert" className="flex items-center gap-2">
            <AlertTriangle size={16} />
            {state?.error ?? error}
          </p>
        )}

        <div className="flex flex-wrap gap-3 items-center mt-2">
          {active ? (
            <button className="secondary" onClick={stop}>
              <Square size={14} fill="currentColor" /> Stop
            </button>
          ) : (
            <button
              className="primary"
              disabled={!connected || !valid || !authorized || busy}
              onClick={() => void arm(authorized)}
            >
              <Play size={15} fill="currentColor" />
              {state ? 'Arm again' : 'Arm Human Mode'}
            </button>
          )}
          {state && !active && (
            <button className="secondary" onClick={reset}>
              <RotateCcw size={15} />
              Reset
            </button>
          )}
          <p className="hint">
            {phase === 'armed'
              ? 'Switch to ' + (connected?.name ?? 'target') + ' and click Begin in the floating RunPanel.'
              : phase === 'running' || phase === 'paused'
                ? 'Use the floating RunPanel to Pause, Resume, or Stop.'
                : 'Metrics stay isolated from Native Benchmark, External Paced, and External Bulk.'}
          </p>
        </div>

        {state && (
          <div className="diagnostics">
            <h2>{state.status === 'completed' ? 'Human session metrics' : 'Live & partial metrics'}</h2>
            <dl className="grid grid-cols-2 sm:grid-cols-5 gap-4 my-4">
              <div>
                <dt>Intentional mistakes</dt>
                <dd>{state.intentionalMistakes}</dd>
              </div>
              <div>
                <dt>Accidental mismatches</dt>
                <dd>{state.accidentalMismatches}</dd>
              </div>
              <div>
                <dt>Errors corrected</dt>
                <dd>{state.errorsCorrected}</dd>
              </div>
              <div>
                <dt>Errors remaining</dt>
                <dd>{state.uncorrectedErrors}</dd>
              </div>
              <div>
                <dt>Bursts / pauses</dt>
                <dd>{state.burstCount}B · {state.shortPauseCount}S / {state.longPauseCount}L</dd>
              </div>
              <div>
                <dt>Avg correction delay</dt>
                <dd>{state.correctionDelayMs == null ? '—' : Math.round(state.correctionDelayMs) + ' ms'}</dd>
              </div>
              <div>
                <dt>Timing CV</dt>
                <dd>{state.timingCV == null ? '—' : state.timingCV.toFixed(3)}</dd>
              </div>
              <div>
                <dt>Gross typing time</dt>
                <dd>{(state.grossTypingMs / 1000).toFixed(2)}s</dd>
              </div>
              <div>
                <dt>Active / recovery</dt>
                <dd>
                  {(state.activeTypingMs / 1000).toFixed(2)}s / {(state.recoveryDurationMs / 1000).toFixed(2)}s
                </dd>
              </div>
              <div>
                <dt>Correction overhead</dt>
                <dd>
                  {(state.correctionOverheadMs / 1000).toFixed(2)}s
                  {state.correctionOverheadPct != null ? ` (${state.correctionOverheadPct.toFixed(1)}%)` : ''}
                </dd>
              </div>
              <div>
                <dt>Mean AX write</dt>
                <dd>
                  {state.meanInsertLatencyMs == null
                    ? '—'
                    : state.meanInsertLatencyMs.toFixed(2) + ' ms'}
                </dd>
              </div>
              <div>
                <dt>Pause duration</dt>
                <dd>{(state.pauseDurationMs / 1000).toFixed(2)}s</dd>
              </div>
              <div>
                <dt>Active time</dt>
                <dd>{(state.elapsedMs / 1000).toFixed(2)}s</dd>
              </div>
              <div>
                <dt>Expected / attempted</dt>
                <dd>{state.expectedChars} / {state.attemptedChars}</dd>
              </div>
              <div>
                <dt>Verified chars</dt>
                <dd>{state.verified ? state.verifiedChars : '—'}</dd>
              </div>
            </dl>
            {state.verificationSaturated && state.recommendedMaxWpm != null && (
              <p className="hint text-amber-300 mt-2" role="status">
                Requested {state.targetWpm} WPM exceeds safe verified target speed (~{metric(state.recommendedMaxWpm)} WPM). Dispatch automatically paced to preserve exact AX verification.
              </p>
            )}
            {state.timeline.length > 0 && (
              <div className="mt-3">
                <p className="hint mb-2">Session timeline ({state.timeline.length} recent events)</p>
                <ul className="text-xs font-mono space-y-1 max-h-36 overflow-y-auto">
                  {state.timeline.slice(-12).map((ev, idx) => (
                    <li key={idx}>
                      [{(ev.atMs / 1000).toFixed(2)}s] {ev.kind}: {ev.detail}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      <PerformanceSummary history={history} mode="human" open={open} />
    </div>
  )
}
