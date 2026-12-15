import { RotateCcw } from 'lucide-react'
import { SpeedControl } from '../components/SpeedControl.tsx'
import { defaults, passages, type Passage } from '../settings/config.ts'
import type { Preferences } from '../types/app.ts'

export function Settings({ passage, setPassage, ...speed }: Preferences) {
  return (
    <>
      <div className="page-head">
        <h1>Settings</h1>
      </div>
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
