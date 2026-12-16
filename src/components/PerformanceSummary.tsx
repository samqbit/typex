import { ArrowUpRight, Gauge, Crosshair, Layers, Trophy } from 'lucide-react'
import { summarize } from '../analytics/summary.ts'
import type { Result, Mode } from '../types/app.ts'
import { metric } from '../utils/format.ts'

interface Props {
  history: Result[]
  mode: Mode
  setMode?(mode: Mode): void
  open?(): void
}

export function PerformanceSummary({ history, mode, setMode, open }: Props) {
  const data = summarize(history, mode)
  const cards =
    mode === 'human'
      ? [
          { label: 'Avg. raw WPM', value: metric(data.rawWpm), Icon: Gauge },
          { label: 'Avg. net WPM', value: metric(data.netWpm ?? data.wpm), Icon: Gauge },
          { label: 'Avg. gross WPM', value: metric(data.grossWpm), Icon: Gauge },
          { label: 'Peak net WPM', value: metric(data.best), Icon: Trophy },
          {
            label: 'First-attempt acc.',
            value: metric(data.rawAccuracy),
            Icon: Crosshair,
            unit: data.rawAccuracy == null ? '' : '%',
          },
          {
            label: 'Final accuracy',
            value: metric(data.accuracy),
            Icon: Crosshair,
            unit: data.accuracy == null ? '' : '%',
          },
          {
            label: 'Intentional / Accid.',
            value: `${data.errorsIntroduced} / ${data.accidentalMismatches}`,
            Icon: Layers,
          },
          { label: 'Errors corrected', value: data.errorsCorrected, Icon: Layers },
          { label: 'Errors remaining', value: data.uncorrectedErrors, Icon: Layers },
          { label: 'Bursts / pauses', value: `${data.burstCount}B · ${data.shortPauseCount}S/${data.longPauseCount}L`, Icon: Layers },
          {
            label: 'Correction overhead',
            value: data.sessions.length ? (data.correctionOverheadMs / 1000).toFixed(2) : '—',
            Icon: Layers,
            unit: data.sessions.length ? 's' : '',
          },
          { label: 'Sessions', value: data.sessions.length, Icon: Layers },
        ]
      : [
          { label: 'Avg. WPM', value: metric(data.wpm), Icon: Gauge },
          { label: 'Peak WPM', value: metric(data.best), Icon: Trophy },
          {
            label: 'Accuracy',
            value: metric(data.accuracy),
            Icon: Crosshair,
            unit: data.accuracy == null ? '' : '%',
          },
          { label: 'Sessions', value: data.sessions.length, Icon: Layers },
        ]
  return (
    <section className={'summary ' + mode}>
      <div className="summary-head flex items-center">
        <h2>
          {setMode
            ? 'Performance'
            : mode === 'native'
              ? 'Benchmark performance'
              : mode === 'bulk'
                ? 'Bulk insertion performance'
                : mode === 'human'
                  ? 'Human Mode performance'
                  : mode === 'ocr'
                    ? 'Live OCR performance'
                    : 'External performance'}
        </h2>
        {setMode && (
          <div className="tabs flex">
            <button aria-pressed={mode === 'native'} onClick={() => setMode('native')}>
              Native
            </button>
            <button aria-pressed={mode === 'external'} onClick={() => setMode('external')}>
              External
            </button>
            <button aria-pressed={mode === 'bulk'} onClick={() => setMode('bulk')}>
              Bulk
            </button>
            <button aria-pressed={mode === 'human'} onClick={() => setMode('human')}>
              Human
            </button>
            <button aria-pressed={mode === 'ocr'} onClick={() => setMode('ocr')}>
              Live OCR
            </button>
          </div>
        )}
        {open && (
          <button className="link ml-auto flex items-center gap-1.5" onClick={open}>
            View details <ArrowUpRight size={16} />
          </button>
        )}
      </div>
      <div className="stats grid grid-cols-2 lg:grid-cols-4">
        {cards.map(({ label, value, Icon, unit }) => (
          <div className="panel stat" key={label}>
            <div className="flex items-center justify-between">
              <span>{label}</span>
              <Icon size={18} />
            </div>
            <strong>
              {value}
              {unit}
            </strong>
          </div>
        ))}
      </div>
    </section>
  )
}
