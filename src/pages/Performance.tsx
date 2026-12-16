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
          : mode === 'ocr'
            ? '#2dd4bf'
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
              : mode === 'ocr'
                ? 'Live OCR Delivery WPM'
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
                        'Raw WPM',
                        'Net WPM',
                        'Gross WPM',
                        'Corr. overhead',
                        'Consistency',
                        'Timing CV',
                        'Bursts / pauses',
                        'First-Att. Acc.',
                        'Final Acc.',
                        'Intentional / Accid.',
                        'Corrected / Left',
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
                          <td>{metric(item.human?.rawWpm ?? null)}</td>
                          <td>{metric(item.human?.netWpm ?? item.wpm)}</td>
                          <td>{metric(item.human?.grossWpm ?? null)}</td>
                          <td>
                            {item.human
                              ? (item.human.correctionOverheadMs / 1000).toFixed(2) + 's'
                              : '—'}
                          </td>
                          <td>{item.human?.consistency ?? '—'}</td>
                          <td>{item.human?.timingCV != null ? item.human.timingCV.toFixed(3) : '—'}</td>
                          <td>
                            {item.human
                              ? `${item.human.burstCount ?? 0}B · ${item.human.shortPauseCount ?? 0}S/${item.human.longPauseCount ?? 0}L`
                              : '—'}
                          </td>
                          <td>
                            {item.human?.firstAttemptAccuracy != null
                              ? metric(item.human.firstAttemptAccuracy) + '%'
                              : item.human?.rawAccuracy != null
                                ? metric(item.human.rawAccuracy) + '%'
                                : '—'}
                          </td>
                          <td>{item.human?.finalAccuracy != null ? metric(item.human.finalAccuracy) + '%' : metric(item.accuracy) + '%'}</td>
                          <td>{`${item.human?.intentionalMistakes ?? item.human?.errorsIntroduced ?? 0} / ${item.human?.accidentalMismatches ?? 0}`}</td>
                          <td>{`${item.human?.errorsCorrected ?? 0} / ${item.human?.uncorrectedErrors ?? 0}`}</td>
                          <td>{(item.elapsedMs / 1000).toFixed(2)}s</td>
                        </tr>
                      ))
                      .reverse()}
                  </tbody>
                </table>
              ) : mode === 'ocr' ? (
                <table>
                  <thead>
                    <tr>
                      {[
                        'Run',
                        'Finished',
                        'Delivery engine',
                        'Target WPM',
                        'Actual WPM',
                        'Detected',
                        'New',
                        'Verified',
                        'Dup. prevented',
                        'Held',
                        'OCR conf.',
                        'Active time',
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
                          <td>{item.ocr?.typingMode === 'human' ? 'Human Mode' : 'External Paced'}</td>
                          <td>{item.targetWpm}</td>
                          <td>{metric(item.wpm)}</td>
                          <td>{item.ocr?.charsDetected ?? item.total}</td>
                          <td>{item.ocr?.charsNew ?? item.total}</td>
                          <td>{item.ocr?.charsVerified ?? item.delivered}</td>
                          <td>{item.ocr?.duplicatesPrevented ?? 0}</td>
                          <td>{item.ocr?.charsHeld ?? 0}</td>
                          <td>
                            {item.ocr?.meanConfidence != null
                              ? Math.round(item.ocr.meanConfidence * 100) + '%'
                              : '—'}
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
