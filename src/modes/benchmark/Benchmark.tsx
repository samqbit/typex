import { useMemo, useState } from 'react'
import { Pause, Play, Square, RotateCw, RotateCcw } from 'lucide-react'
import { SpeedControl } from '../../components/SpeedControl.tsx'
import { PerformanceSummary } from '../../components/PerformanceSummary.tsx'
import { useBenchmark } from '../../hooks/useBenchmark.ts'
import { passages, type Passage } from '../../settings/config.ts'
import { timedSlots } from '../../engine/scheduler.ts'
import { passageWindow, type Measurement } from '../../engine/session.ts'
import type { Result, Preferences } from '../../types/app.ts'
import { metric } from '../../utils/format.ts'

interface Props extends Preferences {
  autoStart: boolean
  save(result: Result): void
  history: Result[]
  open(): void
}

const lengths = ['Full text', '15s', '30s', '60s', '120s', 'Custom'] as const
type Length = (typeof lengths)[number]

function deliveryStatus(state: Measurement | null) {
  if (!state) return 'Ready to type'
  if (state.status === 'failed') return 'Incomplete'
  if (state.status === 'paused') return 'Delivery paused'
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

function Diagnostics({ state }: { state: Measurement }) {
  const ms = (value: number | null) => (value === null ? '—' : value.toFixed(3) + ' ms')
  const values = [
    ['Scheduled', state.scheduled],
    ['Delivered', state.delivered],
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
        Delayed characters were dispatched at least one interval late. Write latency measures each batch
        through text readback.
      </p>
    </div>
  )
}

export function Benchmark({ autoStart, speed, setSpeed, passage, history, open, save }: Props) {
  const [length, setLength] = useState<Length>('Full text')
  const [seconds, setSeconds] = useState('45')
  const [source, setSource] = useState<Passage | 'Custom text'>(passage)
  const [custom, setCustom] = useState('')
  const timed = length !== 'Full text'
  const duration = length === 'Custom' ? Number(seconds) : parseInt(length)
  const validDuration =
    !timed || (Number.isSafeInteger(duration * 1000) && Number.isInteger(duration) && duration >= 1)
  const target = source === 'Custom text' ? custom : passages[source] + (timed ? ' ' : '')
  const chars = useMemo(() => Array.from(target), [target])
  const { state, start, stop, pause, resume, reset, field, error } = useBenchmark(
    autoStart,
    target,
    speed,
    save,
    timed ? duration * 1000 : undefined,
  )
  const running = state?.status === 'running'
  const active = running || state?.status === 'paused'
  const count = state?.delivered ?? 0
  const elapsed = state?.elapsedMs ?? 0
  const total = state?.total ?? (timed ? timedSlots(speed, duration * 1000) : chars.length)
  const progress = timed ? elapsed / (duration * 1000) : count / total
  const valid = validDuration && chars.length > 0 && Number.isSafeInteger(total)
  const preview = (from: number, to: number) => passageWindow(chars, from, Math.min(total, to))
  const stats = [
    ['Target WPM', metric(state?.targetWpm ?? speed)],
    ['Scheduled WPM', metric(state?.scheduledWpm ?? null)],
    ['Actual WPM', metric(state?.wpm ?? null)],
    ['Accuracy', state?.accuracy == null ? '—' : metric(state.accuracy) + '%'],
    ['Active time', (elapsed / 1000).toFixed(active ? 2 : 3) + 's'],
  ]

  return (
    <div className="native">
      <div className="page-head">
        <h1>Native Benchmark</h1>
      </div>
      <section className="panel detail benchmark">
        <fieldset disabled={active} className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Passage"
            value={source}
            onChange={(e) => {
              reset()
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
            placeholder="Enter your benchmark text"
            onChange={(e) => setCustom(e.target.value)}
          />
        )}
        {timed && (
          <p className="hint mt-2">
            Text repeats for the selected duration. Only whole character slots are scheduled.
          </p>
        )}
        {!valid && (
          <p role="alert">
            {!chars.length
              ? 'Enter text to begin.'
              : 'Use a positive whole number of seconds and a representable character count.'}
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
            {state?.status ?? 'Ready'}
          </span>
          <span className="hint">Adaptive · {deliveryStatus(state)}</span>
        </div>
        <progress aria-label="Session progress" value={valid ? Math.min(1, progress) : 0} max={1} />
        {valid && (
          <p className="target">
            <span>
              {count > 28 && '…'}
              {preview(Math.max(0, count - 28), count)}
            </span>
            {running && <i />}
            {preview(count, count + 68)}
          </p>
        )}
        <label htmlFor="output" className="flex justify-between gap-2 flex-wrap">
          Delivered text
          <span>
            {count} / {valid ? total : '—'} characters
          </span>
        </label>
        <textarea
          id="output"
          ref={field}
          readOnly
          rows={2}
          placeholder="Confirmed input will appear here."
        />
        {(state?.error || error) && <p role="alert">{state?.error ?? error}</p>}
        <div className="flex flex-wrap gap-3 items-center">
          {active ? (
            <>
              <button className="primary" onClick={running ? pause : resume}>
                {running ? <Pause size={15} /> : <Play size={15} />} {running ? 'Pause' : 'Resume'}
              </button>
              <button className="secondary" onClick={stop}>
                <Square size={14} fill="currentColor" /> Stop
              </button>
            </>
          ) : (
            <button className="primary" disabled={!valid} onClick={start}>
              {state ? <RotateCw size={16} /> : <Play size={15} fill="currentColor" />}
              {state ? 'Run again' : 'Start benchmark'}
            </button>
          )}
          {state && (
            <button className="secondary" onClick={reset}>
              <RotateCcw size={15} />
              Reset
            </button>
          )}
          <p className="hint">
            {active
              ? 'Leaving this page stops the run.'
              : 'Only completed runs count toward performance.'}
          </p>
        </div>
        {state && !active && <Diagnostics state={state} />}
      </section>
      <SpeedControl
        speed={speed}
        setSpeed={(value) => {
          reset()
          setSpeed(value)
        }}
        disabled={active}
      />
      <PerformanceSummary history={history} mode="native" open={open} />
    </div>
  )
}
