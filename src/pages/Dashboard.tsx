import { ArrowRight, Play, CalendarDays } from 'lucide-react'
import { ModeArt } from '../components/ModeArt.tsx'
import { SpeedControl } from '../components/SpeedControl.tsx'
import { PerformanceSummary } from '../components/PerformanceSummary.tsx'
import type { Mode, Page, Result, SpeedProps } from '../types/app.ts'

interface Props extends SpeedProps {
  mode: Mode
  setMode(mode: Mode): void
  navigate(page: Page, start?: boolean): void
  history: Result[]
}

export function Dashboard({ mode, setMode, navigate, history, ...speed }: Props) {
  return (
    <>
      <div className="page-head flex items-center justify-between">
        <h1>Dashboard</h1>
        <span className="date flex items-center gap-2">
          <CalendarDays size={15} />
          {new Date().toLocaleDateString('en-US', {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })}
        </span>
      </div>
      <div className="modes grid md:grid-cols-2">
        <section className="mode-card native panel">
          <ModeArt native />
          <div className="eyebrow">Mode 01</div>
          <h2>Native Benchmark</h2>
          <p>Measure scheduler timing and accuracy with an in-app DOM benchmark test.</p>
          <button className="primary" onClick={() => navigate('benchmark', true)}>
            <Play size={15} fill="currentColor" />
            Start benchmark
          </button>
        </section>
        <section className="mode-card external panel">
          <ModeArt native={false} />
          <div className="eyebrow">Mode 02</div>
          <h2>External Paced</h2>
          <p>Send paced verified input to connected apps via the shared input transport.</p>
          <button className="secondary" onClick={() => navigate('external')}>
            Open external <ArrowRight size={16} />
          </button>
        </section>
        <section className="mode-card bulk panel">
          <ModeArt native={false} />
          <div className="eyebrow">Mode 03</div>
          <h2>External Bulk</h2>
          <p>Deliver verified bulk text insertions with full-document integrity checks.</p>
          <button className="secondary" onClick={() => navigate('bulk')}>
            Open bulk <ArrowRight size={16} />
          </button>
        </section>
        <section className="mode-card human panel">
          <ModeArt native={false} />
          <div className="eyebrow">Mode 04</div>
          <h2>Human Mode</h2>
          <p>Simulate human-paced typing (20–150 WPM) with bursts, pauses, and verified corrections.</p>
          <button className="secondary" onClick={() => navigate('human')}>
            Open human <ArrowRight size={16} />
          </button>
        </section>
        <section className="mode-card ocr panel md:col-span-2">
          <ModeArt native={false} />
          <div className="eyebrow">Mode 05</div>
          <h2>Live OCR</h2>
          <p>Observe a screen region with ScreenCaptureKit &amp; Vision, deduplicate with rolling transcript alignment, and enter only novel text through the shared keyboard transport.</p>
          <button className="secondary" onClick={() => navigate('ocr')}>
            Open live OCR <ArrowRight size={16} />
          </button>
        </section>
      </div>
      <SpeedControl {...speed} />
      <PerformanceSummary
        history={history}
        mode={mode}
        setMode={setMode}
        open={() => navigate('performance')}
      />
    </>
  )
}
