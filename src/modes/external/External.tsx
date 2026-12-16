import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  Cable,
  CheckCircle2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Unplug,
} from 'lucide-react'
import { PerformanceSummary } from '../../components/PerformanceSummary.tsx'
import { SpeedControl } from '../../components/SpeedControl.tsx'
import { timedSlots } from '../../engine/scheduler.ts'
import { passageWindow, type Measurement } from '../../engine/session.ts'
import { useExternal } from '../../hooks/useExternal.ts'
import { passages, type Passage } from '../../settings/config.ts'
import type { Preferences, Result } from '../../types/app.ts'
import { metric } from '../../utils/format.ts'

interface Props extends Preferences {
  save(result: Result): void
  history: Result[]
  open(): void
  useCgEventTransport?: boolean
}

const lengths = ['Full text', '15s', '30s', '60s', '120s', 'Custom'] as const
type Length = (typeof lengths)[number]

function statusSummary(phase: string, state: Measurement | null) {
  if (phase === 'armed') return 'Armed · focus target editor and click Begin in the floating RunPanel'
  if (!state) return 'Ready to arm'
  if (state.status === 'failed') return 'Incomplete'
  if (state.status === 'paused') return 'Paused · click Resume or Stop in the floating RunPanel'
  if (state.status === 'stopped') return 'Incomplete'
  if (state.status === 'completed') {
    if (state.wpm === null) return 'Rate unavailable'
    const gap = (1 - state.wpm / state.targetWpm) * 100
    if (gap > 0) return (gap < 0.01 ? '<0.01' : metric(gap)) + '% below target'
    return 'Target reached'
  }
  if (state.behind) return 'Catching up · ' + state.behind + ' pending'
  if (state.delivered === state.total) return 'Waiting for the end of the timed window'
  return state.delivered
    ? 'Delivering · ' + metric(state.meanLatencyMs) + ' ms avg. write'
    : 'Waiting for first input'
}

function ExternalDiagnostics({ state, confirmed }: { state: Measurement; confirmed?: number }) {
  const ms = (value: number | null) => (value === null ? '—' : value.toFixed(3) + ' ms')
  const values = [
    ['Scheduled', state.scheduled],
    ['Delivered', state.delivered],
    ['Confirmed (AX)', confirmed ?? state.delivered],
    ['Correct', state.correct],
    ['Incorrect', state.incorrect],
    ['Delayed', state.delayed],
    ['Missed', state.missed],
    ['Mean dispatch lag', ms(state.meanLagMs)],
    ['Max dispatch lag', ms(state.maxLagMs)],
    ['Mean write latency', ms(state.meanLatencyMs)],
    ['Max write latency', ms(state.maxLatencyMs)],
  ]
  return (
    <div className="diagnostics">
      <h2>{state.status === 'completed' ? 'Session results' : 'Partial results'}</h2>
      <dl className="grid grid-cols-2 sm:grid-cols-5 gap-4 my-4">
        {values.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="hint">
        External delivery uses macOS Accessibility insertion (kAXSelectedTextAttribute) with full
        readback verification after every batch.
      </p>
    </div>
  )
}

export function External({ history, open, save, passage, speed, setSpeed, useCgEventTransport = false }: Props) {
  const [length, setLength] = useState<Length>('Full text')
  const [seconds, setSeconds] = useState('45')
  const [source, setSource] = useState<Passage | 'Custom text'>(passage)
  const [custom, setCustom] = useState('')
  const [authorized, setAuthorized] = useState(false)

  const timed = length !== 'Full text'
  const duration = length === 'Custom' ? Number(seconds) : parseInt(length)
  const validDuration =
    !timed || (Number.isSafeInteger(duration * 1000) && Number.isInteger(duration) && duration >= 1)
  const target = source === 'Custom text' ? custom : passages[source] + (timed ? ' ' : '')
  const chars = useMemo(() => Array.from(target), [target])
  const durationMs = timed && validDuration ? duration * 1000 : undefined

  const {
    transport,
    availability,
    connected,
    phase,
    state,
    delivery,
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
  } = useExternal(target, speed, save, durationMs, useCgEventTransport)

  const active = phase !== 'idle'
  const total = state?.total ?? (timed && validDuration ? timedSlots(speed, duration * 1000) : chars.length)
  const valid = validDuration && chars.length > 0 && Number.isSafeInteger(total) && total <= 500_000
  const count = state?.delivered ?? 0
  const elapsed = state?.elapsedMs ?? 0
  const progress = timed && validDuration ? elapsed / (duration * 1000) : total > 0 ? count / total : 0
  const preview = (from: number, to: number) => passageWindow(chars, from, Math.min(total, to))

  const stats = [
    ['Target WPM', metric(state?.targetWpm ?? speed)],
    ['Raw WPM', metric(state?.rawWpm ?? state?.wpm ?? null)],
    ['Net WPM', metric(state?.netWpm ?? state?.wpm ?? null)],
    ['Accuracy', state?.accuracy == null ? '—' : metric(state.accuracy) + '%'],
    ['Active time', (elapsed / 1000).toFixed(active ? 2 : 3) + 's'],
  ]

  const isUnavailable = availability.permission === 'unavailable'
  const isDenied = availability.permission === 'denied'

  return (
    <div className="external">
      <div className="page-head flex flex-wrap items-center justify-between gap-3">
        <h1>External Automation</h1>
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
                    : 'Ready to connect'}
            </div>
            <h2 className="mt-3 flex gap-3 items-center">
              {connected ? <CheckCircle2 size={20} /> : <Cable size={20} />}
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
            (TypeX.app) to inspect Accessibility permissions and connect to external targets.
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
          Each target requires explicit authorization, foreground focus with the caret at the end of a
          plain-text editor, and readback verification.
        </p>
      </section>

      <section className="panel detail benchmark mt-6">
        <fieldset disabled={active} className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Passage"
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
          {lengths.map((option) => (
            <button
              className="choice"
              key={option}
              aria-pressed={option === length}
              onClick={() => {
                reset()
                setAuthorized(false)
                setLength(option)
              }}
            >
              {option}
            </button>
          ))}
          {length === 'Custom' && (
            <label>
              <input
                type="number"
                min="1"
                value={seconds}
                onChange={(e) => {
                  reset()
                  setAuthorized(false)
                  setSeconds(e.target.value)
                }}
              />{' '}
              seconds
            </label>
          )}
        </fieldset>

        {source === 'Custom text' && !active && !state && (
          <textarea
            aria-label="Custom text"
            rows={3}
            value={custom}
            placeholder="Enter your external automation text"
            onChange={(e) => {
              setAuthorized(false)
              setCustom(e.target.value)
            }}
          />
        )}

        {timed && (
          <p className="hint mt-2">
            Text repeats for the selected duration. Only whole character slots are scheduled and
            authorized up front.
          </p>
        )}

        {!valid && (
          <p role="alert">
            {!chars.length
              ? 'Enter text to begin.'
              : 'Use a positive whole number of seconds and at most 500,000 scheduled characters.'}
          </p>
        )}

        <dl className="readings grid grid-cols-2 sm:grid-cols-5 gap-4">
          {stats.map(([label, value]) => (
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
          <span className="hint">Adaptive · {statusSummary(phase, state)}</span>
        </div>

        <progress aria-label="External progress" value={valid ? Math.min(1, progress) : 0} max={1} />

        {valid && (
          <p className="target">
            <span>
              {count > 28 && '…'}
              {preview(Math.max(0, count - 28), count)}
            </span>
            {phase === 'running' && <i />}
            {preview(count, count + 68)}
          </p>
        )}

        {!active && (
          <label className="flex items-start gap-2.5 mt-2 cursor-pointer">
            <input
              type="checkbox"
              checked={authorized}
              disabled={!connected || !valid}
              onChange={(e) => setAuthorized(e.target.checked)}
            />
            <span>
              I authorize TypeX to insert {valid ? total : '—'} characters into{' '}
              <strong>{connected?.name ?? 'the selected application'}</strong> at the end of its
              focused text field.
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
              {state ? 'Arm again' : 'Arm session'}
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
                ? 'Use the floating RunPanel to Pause, Resume, or Stop without stealing focus.'
                : 'Only completed runs count toward external performance.'}
          </p>
        </div>

        {state && !active && (
          <ExternalDiagnostics state={state} confirmed={delivery?.confirmed} />
        )}
      </section>

      <SpeedControl
        speed={speed}
        setSpeed={(value) => {
          reset()
          setAuthorized(false)
          setSpeed(value)
        }}
        disabled={active}
      />
      <PerformanceSummary history={history} mode="external" open={open} />
    </div>
  )
}
