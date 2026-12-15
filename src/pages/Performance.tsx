import { lazy, Suspense } from 'react'
import { ChartNoAxesCombined } from 'lucide-react'
import { PerformanceSummary } from '../components/PerformanceSummary.tsx'
import { summarize } from '../analytics/summary.ts'
import { dateTime, metric } from '../utils/format.ts'
import type { Mode, Result } from '../types/app.ts'

const Trend = lazy(() => import('../analytics/Trend.tsx'))

export function Performance({
  history,
  mode,
  setMode,
}: {
  history: Result[]
  mode: Mode
  setMode(mode: Mode): void
}) {
  const { sessions } = summarize(history, mode)
  const chartColor =
    mode === 'native'
      ? '#63f6b0'
      : mode === 'bulk'
        ? '#38bdf8'
        : mode === 'human'
          ? '#f59e0b'
          : '#be9aff'
  return (
    <div className={'report ' + mode}>
      <PerformanceSummary history={history} mode={mode} setMode={setMode} />
      <section className="panel detail mt-6">
        <h2>
          {mode === 'bulk'
            ? 'Verified Bulk WPM'
            : mode === 'human'
              ? 'Human Mode WPM'
              : 'Measured WPM'}
        </h2>
        {sessions.length ? (
          <>
            <Suspense fallback={<p>Loading chart…</p>}>
              <Trend sessions={sessions} color={chartColor} />
            </Suspense>
            <div className="overflow-x-auto mt-6">
              {mode === 'bulk' ? (
                <table>
                  <thead>
                    <tr>
                      {[
                        'Run',
                        'Finished',
                        'Strategy',
                        'Insert WPM',
                        'Verified WPM',
                        'Verified rate',
                        'Insert ms',
                        'Verify ms',
                        'Verified chars',
                        'Total time',
                      ].map((label) => (
                        <th key={label}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sessions
                      .map((item, i) => (
                        <tr key={i}>
                          <td>#{i + 1}</td>
                          <td>{dateTime(item.finishedAt)}</td>
                          <td>{item.bulk?.strategy === 'chunked' ? 'Chunked (65,536)' : 'Single-shot'}</td>
                          <td>{metric(item.bulk?.insertionWpm ?? null)}</td>
                          <td>{metric(item.bulk?.verifiedWpm ?? item.wpm)}</td>
                          <td>
                            {item.bulk?.verifiedCps != null
                              ? Math.round(item.bulk.verifiedCps).toLocaleString('en-US') + ' chars/s'
                              : '—'}
                          </td>
                          <td>{item.bulk ? item.bulk.insertionMs.toFixed(2) : '—'}</td>
                          <td>{item.bulk ? item.bulk.verificationMs.toFixed(2) : '—'}</td>
                          <td>{item.delivered.toLocaleString('en-US')}</td>
                          <td>{item.elapsedMs.toFixed(2)} ms</td>
                        </tr>
                      ))
                      .reverse()}
                  </tbody>
                </table>
              ) : mode === 'human' ? (
                <table>
                  <thead>
                    <tr>
                      {[
                        'Run',
                        'Finished',
                        'Target WPM',
                        'Gross WPM',
                        'Net verified WPM',
                        'Corr. overhead',
                        'Consistency',
                        'Timing CV',
                        'Raw accuracy',
                        'Final accuracy',
                        'Errors introduced',
                        'Errors corrected',
                        'Errors remaining',
                        'Avg corr.',
                        'Pauses',
                        'Time',
                      ].map((label) => (
                        <th key={label}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sessions
                      .map((item, i) => (
                        <tr key={i}>
                          <td>#{i + 1}</td>
                          <td>{dateTime(item.finishedAt)}</td>
                          <td>{item.targetWpm}</td>
                          <td>{metric(item.human?.grossWpm ?? null)}</td>
                          <td>{metric(item.wpm)}</td>
                          <td>
                            {item.human
                              ? (item.human.correctionOverheadMs / 1000).toFixed(2) + 's'
                              : '—'}
                          </td>
                          <td>{item.human?.consistency ?? '—'}</td>
                          <td>{item.human?.timingCV != null ? item.human.timingCV.toFixed(3) : '—'}</td>
                          <td>{item.human?.rawAccuracy != null ? metric(item.human.rawAccuracy) + '%' : '—'}</td>
                          <td>{item.human?.finalAccuracy != null ? metric(item.human.finalAccuracy) + '%' : metric(item.accuracy) + '%'}</td>
                          <td>{item.human?.errorsIntroduced ?? '—'}</td>
                          <td>{item.human?.errorsCorrected ?? '—'}</td>
                          <td>{item.human?.uncorrectedErrors ?? '—'}</td>
                          <td>
                            {item.human?.correctionDelayMs != null
                              ? Math.round(item.human.correctionDelayMs) + ' ms'
                              : '—'}
                          </td>
                          <td>
                            {item.human ? (item.human.pauseDurationMs / 1000).toFixed(2) + 's' : '—'}
                          </td>
                          <td>{(item.elapsedMs / 1000).toFixed(2)}s</td>
                        </tr>
                      ))
                      .reverse()}
                  </tbody>
                </table>
              ) : (
                <table>
                  <thead>
                    <tr>
                      {[
                        'Run',
                        'Finished',
                        'Target WPM',
                        'Scheduled WPM',
                        'Actual WPM',
                        'Accuracy',
                        'Delivered',
                        'Delayed',
                        'Mean write (ms)',
                        'Time',
                      ].map((label) => (
                        <th key={label}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sessions
                      .map((item, i) => (
                        <tr key={i}>
                          <td>#{i + 1}</td>
                          <td>{dateTime(item.finishedAt)}</td>
                          <td>{item.targetWpm}</td>
                          <td>{metric(item.scheduledWpm)}</td>
                          <td>{metric(item.wpm)}</td>
                          <td>{metric(item.accuracy)}%</td>
                          <td>{item.delivered}</td>
                          <td>{item.delayed}</td>
                          <td>{item.meanLatencyMs?.toFixed(3) ?? '—'}</td>
                          <td>{(item.elapsedMs / 1000).toFixed(3)}s</td>
                        </tr>
                      ))
                      .reverse()}
                  </tbody>
                </table>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-4 py-12 text-center">
            <ChartNoAxesCombined size={32} />
            <p>No completed {mode} sessions yet.</p>
          </div>
        )}
        <p className="hint mt-4">
          Only completed runs in this window are included. Average WPM uses total correct characters and
          total elapsed time.
        </p>
      </section>
    </div>
  )
}
