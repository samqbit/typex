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
  Zap,
} from 'lucide-react'
import { PerformanceSummary } from '../../components/PerformanceSummary.tsx'
import { DEFAULT_CHUNK_SIZE, type BulkMeasurement, type BulkStrategy } from '../../engine/bulk.ts'
import { useBulk } from '../../hooks/useBulk.ts'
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

const sizePresets = [
  ['Passage', 0],
  ['10,000 chars', 10_000],
  ['100,000 chars', 100_000],
  ['1,000,000 chars', 1_000_000],
] as const

type SizePreset = (typeof sizePresets)[number][0]

function buildPayload(sourceText: string, targetChars: number): string {
  if (targetChars <= 0) return sourceText
  const scalars = Array.from(sourceText)
  if (!scalars.length) return ''
  const repeated = sourceText.repeat(Math.ceil(targetChars / scalars.length))
  return Array.from(repeated).slice(0, targetChars).join('')
}

function verificationBadge(state: BulkMeasurement | null): string {
  if (!state) return 'Unverified (not started)'
  if (state.status === 'completed' && state.verified) {
    return 'Verified · exact UTF-8 document match'
  }
  if (state.status === 'failed') return 'Failed · verification did not succeed'
  if (state.status === 'stopped') return 'Stopped · unverified partial state'
  if (state.status === 'paused') return 'Paused between chunks'
  return 'In progress · awaiting final full-document verification'
}

function formatCps(value: number | null): string {
  if (value === null) return '—'
  return Math.round(value).toLocaleString('en-US') + ' chars/s'
}

export function Bulk({ passage, history, open, save, useCgEventTransport = false }: Props) {
  const [strategy, setStrategy] = useState<BulkStrategy>('single')
  const [source, setSource] = useState<Passage | 'Custom text'>(passage)
  const [custom, setCustom] = useState('')
  const [preset, setPreset] = useState<SizePreset>('10,000 chars')
  const [authorized, setAuthorized] = useState(false)

  const baseText =
    source === 'Custom text' ? custom : passages[source] + (preset === 'Passage' ? '' : ' ')
  const presetCount = sizePresets.find(([name]) => name === preset)?.[1] ?? 0
  const target = useMemo(() => buildPayload(baseText, presetCount), [baseText, presetCount])
  const totalChars = useMemo(() => Array.from(target).length, [target])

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
  } = useBulk(target, strategy, save, DEFAULT_CHUNK_SIZE, useCgEventTransport)

  const active = phase !== 'idle'
  const valid = totalChars > 0
  const isUnavailable = availability.permission === 'unavailable'
  const isDenied = availability.permission === 'denied'

  const progress =
    state && state.totalChars > 0
      ? state.status === 'completed'
        ? 1
        : state.insertedChars / state.totalChars
      : 0

  const readings = [
    ['Authorized chars', totalChars.toLocaleString('en-US')],
    ['Insert time', state && state.chunksDone > 0 ? state.insertionMs.toFixed(2) + ' ms' : '—'],
    ['Verify time', state?.verified ? state.verificationMs.toFixed(2) + ' ms' : '—'],
    ['Insert rate', formatCps(state?.insertionCps ?? null)],
    ['End-to-end WPM', state?.verifiedWpm == null ? '—' : metric(state.verifiedWpm)],
  ]

  return (
    <div className="bulk">
      <div className="page-head flex flex-wrap items-center justify-between gap-3">
        <h1>External Bulk</h1>
        <span className="hint">
          Transport: {transport === 'cgevent' ? 'CGEvent Keyboard (Verified)' : 'Accessibility Insertion'}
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
                    : 'Bulk Accessibility insertion'}
            </div>
            <h2 className="mt-3 flex gap-3 items-center">
              {connected ? <CheckCircle2 size={20} /> : <Zap size={20} />}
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
            (TypeX.app) to run verified bulk Accessibility text insertion.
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
          Bulk Accessibility text insertion via kAXSelectedTextAttribute (not physical keyboard
          typing). Existing text is preserved, clipboard is untouched, and full UTF-8 readback is
          verified.
        </p>
      </section>

      <section className="panel detail benchmark mt-6">
        <fieldset disabled={active} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              className="choice"
              aria-pressed={strategy === 'single'}
              onClick={() => {
                reset()
                setAuthorized(false)
                setStrategy('single')
              }}
            >
              Single-shot (Proto-A2)
            </button>
            <button
              className="choice"
              aria-pressed={strategy === 'chunked'}
              onClick={() => {
                reset()
                setAuthorized(false)
                setStrategy('chunked')
              }}
            >
              Chunked · 65,536 scalars (Proto-A1)
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Bulk passage"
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
            {sizePresets.map(([label]) => (
              <button
                className="choice"
                key={label}
                aria-pressed={preset === label}
                onClick={() => {
                  reset()
                  setAuthorized(false)
                  setPreset(label)
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>

        {source === 'Custom text' && !active && !state && (
          <textarea
            aria-label="Custom bulk text"
            rows={3}
            value={custom}
            placeholder="Enter text for bulk Accessibility insertion"
            onChange={(e) => {
              setAuthorized(false)
              setCustom(e.target.value)
            }}
          />
        )}

        {!valid && <p role="alert">Enter non-empty text to begin.</p>}

        <dl className="readings grid grid-cols-2 sm:grid-cols-5 gap-4">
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
          <span className="hint">{verificationBadge(state)}</span>
        </div>

        <progress aria-label="Bulk insertion progress" value={valid ? Math.min(1, progress) : 0} max={1} />

        {strategy === 'chunked' && (
          <p className="hint">
            Chunks: {state?.chunksDone ?? 0} /{' '}
            {state?.chunksTotal ?? (valid ? Math.ceil(totalChars / DEFAULT_CHUNK_SIZE) : 0)} (
            {(state?.insertedChars ?? 0).toLocaleString('en-US')} /{' '}
            {totalChars.toLocaleString('en-US')} scalars inserted)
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
              I authorize TypeX to perform bulk Accessibility text insertion of{' '}
              {totalChars.toLocaleString('en-US')} characters ({strategy}) into{' '}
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
              {state ? 'Arm again' : 'Arm bulk insertion'}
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
                ? 'Bulk Accessibility insertion active. Use RunPanel to Stop or Pause between chunks.'
                : 'Throughput metrics reflect verified characters only and stay separate from paced typing analytics.'}
          </p>
        </div>

        {state && !active && (
          <div className="diagnostics">
            <h2>{state.verified ? 'Verified bulk result' : 'Bulk failure diagnostics'}</h2>
            <dl className="grid grid-cols-2 sm:grid-cols-5 gap-4 my-4">
              <div>
                <dt>Strategy</dt>
                <dd>{state.strategy === 'single' ? 'Single-shot' : 'Chunked (65,536)'}</dd>
              </div>
              <div>
                <dt>Verified status</dt>
                <dd>{state.verified ? 'Exact UTF-8 match' : 'Unverified'}</dd>
              </div>
              <div>
                <dt>Verified chars</dt>
                <dd>{state.verifiedChars.toLocaleString('en-US')}</dd>
              </div>
              <div>
                <dt>Inserted chars</dt>
                <dd>{state.insertedChars.toLocaleString('en-US')}</dd>
              </div>
              <div>
                <dt>Chunks</dt>
                <dd>
                  {state.chunksDone} / {state.chunksTotal}
                </dd>
              </div>
              <div>
                <dt>Insert duration</dt>
                <dd>{state.insertionMs.toFixed(2)} ms</dd>
              </div>
              <div>
                <dt>Verify duration</dt>
                <dd>{state.verificationMs.toFixed(2)} ms</dd>
              </div>
              <div>
                <dt>End-to-end duration</dt>
                <dd>{state.elapsedMs.toFixed(2)} ms</dd>
              </div>
              <div>
                <dt>Insertion WPM</dt>
                <dd>{state.insertionWpm == null ? '—' : metric(state.insertionWpm)}</dd>
              </div>
              <div>
                <dt>Verified WPM</dt>
                <dd>{state.verifiedWpm == null ? '—' : metric(state.verifiedWpm)}</dd>
              </div>
              <div>
                <dt>Verified rate</dt>
                <dd>{formatCps(state.verifiedCps)}</dd>
              </div>
            </dl>
          </div>
        )}
      </section>

      <PerformanceSummary history={history} mode="bulk" open={open} />
    </div>
  )
}
