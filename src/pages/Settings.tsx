import {
  AlertTriangle,
  Cpu,
  ExternalLink,
  Laptop,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
} from 'lucide-react'
import { SpeedControl } from '../components/SpeedControl.tsx'
import { usePermissionDiagnostics } from '../hooks/usePermissionDiagnostics.ts'
import type { Bridge } from '../modes/external/macos/bridge.ts'
import { defaults, passages, type Passage } from '../settings/config.ts'
import { formatPermissionState, type DiagnosticPermissionState } from '../settings/permissions.ts'
import type { Preferences } from '../types/app.ts'

interface Props extends Preferences {
  cgeventEnabled: boolean
  setCgeventEnabled(value: boolean): void
  bridge?: Bridge
}

function StatusBadge({
  state,
  labelOverride,
}: {
  state: DiagnosticPermissionState
  labelOverride?: string
}) {
  const label = labelOverride ?? formatPermissionState(state)
  const tone =
    state === 'granted'
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
      : state === 'not_granted'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
        : 'border-zinc-700 bg-zinc-900/80 text-zinc-400'
  const Icon =
    state === 'granted'
      ? ShieldCheck
      : state === 'not_granted'
        ? ShieldAlert
        : ShieldQuestion

  return (
    <span
      className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${tone}`}
    >
      <Icon size={13} className="shrink-0" />
      {label}
    </span>
  )
}

export function Settings({
  passage,
  setPassage,
  cgeventEnabled,
  setCgeventEnabled,
  bridge,
  ...speed
}: Props) {
  const {
    diagnostics,
    checking,
    error,
    refresh,
    requestAccessibility,
    requestPostEvent,
    requestScreenRecording,
    openSystemSettings,
  } = usePermissionDiagnostics(bridge)

  const hostAvailable = diagnostics.nativeHost === 'available'
  const hostState: DiagnosticPermissionState = hostAvailable ? 'granted' : 'unavailable'
  const targetState: DiagnosticPermissionState =
    diagnostics.targetConnection.status === 'connected'
      ? 'granted'
      : diagnostics.targetConnection.status === 'disconnected'
        ? 'not_granted'
        : 'unavailable'
  const targetLabel =
    diagnostics.targetConnection.status === 'connected'
      ? `Connected · ${diagnostics.targetConnection.targetName ?? diagnostics.targetConnection.targetId}`
      : diagnostics.targetConnection.status === 'disconnected'
        ? 'Not connected'
        : 'Unavailable / Unknown'

  return (
    <>
      <div className="page-head">
        <h1>Settings</h1>
      </div>

      <section className="panel detail mb-6" aria-labelledby="permission-diagnostics-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="permission-diagnostics-heading" className="flex items-center gap-2">
              {diagnostics.accessibility === 'granted' ? (
                <ShieldCheck size={19} className="text-emerald-400" />
              ) : (
                <ShieldAlert size={19} className="text-amber-300" />
              )}
              macOS Permission Diagnostics
            </h2>
            <p className="hint mt-1">
              Live native checks without cached grant state. Automatically refreshes when TypeX
              returns to the foreground.
              {diagnostics.checkedAt && (
                <> · Checked {new Date(diagnostics.checkedAt).toLocaleTimeString()}</>
              )}
            </p>
          </div>
          <button
            className="secondary"
            disabled={checking}
            onClick={() => void refresh()}
          >
            <RefreshCw size={15} className={checking ? 'animate-spin' : undefined} />
            {checking ? 'Checking…' : 'Refresh'}
          </button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3.5 flex items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-medium text-zinc-100">
                <Laptop size={15} className="text-zinc-400" />
                Native Host Availability
              </div>
              <p className="hint mt-1">
                {hostAvailable
                  ? 'TypeX macOS bridge responded to live diagnostics.'
                  : 'Open TypeX for macOS to run Accessibility, PostEvent, and capture checks.'}
              </p>
            </div>
            <StatusBadge
              state={hostState}
              labelOverride={hostAvailable ? 'Available' : 'Unavailable / Unknown'}
            />
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3.5 flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium text-zinc-100">Target Application Connection</div>
              <p className="hint mt-1">
                {diagnostics.targetConnection.status === 'connected'
                  ? `Active native target (${diagnostics.targetConnection.mode ?? 'external'} mode).`
                  : diagnostics.targetConnection.status === 'disconnected'
                    ? 'No external target app is currently connected.'
                    : 'Target connection cannot be queried without the macOS host.'}
              </p>
            </div>
            <StatusBadge state={targetState} labelOverride={targetLabel} />
          </div>
        </div>

        <div className="mt-4 space-y-3">
          <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="max-w-2xl">
                <div className="text-sm font-medium text-zinc-100">
                  Accessibility Permission (AXIsProcessTrusted)
                </div>
                <p className="hint mt-1">
                  Required to inspect focus, verify target editability, read back text, and drive
                  External, Bulk, and Human modes. If not granted, manually enable{' '}
                  <strong className="text-zinc-200">TypeX</strong> under{' '}
                  <strong className="text-zinc-200">Privacy &amp; Security → Accessibility</strong>{' '}
                  in System Settings. Granting Accessibility does not automatically grant PostEvent.
                </p>
              </div>
              <StatusBadge state={diagnostics.accessibility} />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className="secondary"
                disabled={checking || !hostAvailable}
                onClick={() => void requestAccessibility()}
              >
                Check / Request Accessibility
              </button>
              <button
                className="choice"
                disabled={!hostAvailable}
                onClick={() => void openSystemSettings('accessibility')}
              >
                <ExternalLink size={14} />
                Open System Settings
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="max-w-2xl">
                <div className="text-sm font-medium text-zinc-100">
                  PostEvent Permission (CGPreflightPostEventAccess)
                </div>
                <p className="hint mt-1">
                  Checked independently from Accessibility. Allows macOS to dispatch synthetic{' '}
                  <code className="font-mono text-zinc-200">CGEvent</code> key-down and key-up
                  events in CGEvent Keyboard Mode. Accessibility alone does not satisfy PostEvent.
                </p>
              </div>
              <StatusBadge state={diagnostics.postEvent} />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className="secondary"
                disabled={checking || !hostAvailable}
                onClick={() => void requestPostEvent()}
              >
                Check / Request PostEvent
              </button>
              <button
                className="choice"
                disabled={!hostAvailable}
                onClick={() => void openSystemSettings('postEvent')}
              >
                <ExternalLink size={14} />
                Open System Settings
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="max-w-2xl">
                <div className="text-sm font-medium text-zinc-100">
                  Screen Recording Permission (ScreenCaptureKit)
                </div>
                <p className="hint mt-1">
                  Used only by Live OCR to read screen regions locally in memory. Never uploaded to
                  external services.
                </p>
              </div>
              <StatusBadge state={diagnostics.screenRecording} />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className="secondary"
                disabled={checking || !hostAvailable}
                onClick={() => void requestScreenRecording()}
              >
                Check / Request Screen Recording
              </button>
              <button
                className="choice"
                disabled={!hostAvailable}
                onClick={() => void openSystemSettings('screenRecording')}
              >
                <ExternalLink size={14} />
                Open System Settings
              </button>
            </div>
          </div>
        </div>

        {error && (
          <p role="alert" className="mt-3 flex items-center gap-2 text-amber-300">
            <AlertTriangle size={16} />
            {error}
          </p>
        )}
      </section>

      <section className="panel detail">
        <h2>Benchmark passage</h2>
        <p className="mt-2 mb-5">Choose how much text to deliver during a native run.</p>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(passages) as Passage[]).map((key) => (
            <button
              className="choice"
              key={key}
              aria-pressed={passage === key}
              onClick={() => setPassage(key)}
            >
              {key} · {passages[key].length} chars
            </button>
          ))}
        </div>
      </section>
      <SpeedControl {...speed} />
      <section className="panel detail mt-6">
        <h2 className="flex items-center gap-2">
          <Cpu size={18} />
          Experimental features
        </h2>
        <label className="mt-4 flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={cgeventEnabled}
            onChange={(e) => setCgeventEnabled(e.target.checked)}
          />
          <div>
            <div className="font-medium text-sm text-zinc-100">
              Use Shared CGEvent Keyboard Transport (Experimental)
            </div>
            <p className="hint mt-1">
              Routes External Paced, External Bulk, Human Mode, and Live OCR through the shared
              macOS hardware CGEvent driver with prefix-verified AX recovery and fail-closed
              PostEvent / US-layout guards. Disabled by default until release qualification.
            </p>
          </div>
        </label>
      </section>
      <div className="flex flex-wrap items-center gap-5 mt-7">
        <button
          className="secondary"
          onClick={() => {
            speed.setSpeed(defaults.speed)
            setPassage(defaults.passage)
          }}
        >
          <RotateCcw size={16} />
          Reset defaults
        </button>
        <p className="hint">Both modes share the target speed. Settings and results reset on reload.</p>
      </div>
    </>
  )
}
