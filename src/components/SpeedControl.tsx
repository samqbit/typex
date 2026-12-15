import { Minus, Plus, Gauge, Activity } from 'lucide-react'
import { MIN_WPM, validSpeed } from '../engine/scheduler.ts'
import { defaults } from '../settings/config.ts'
import type { SpeedProps } from '../types/app.ts'
import { useState } from 'react'

export function SpeedControl({ speed, setSpeed, disabled }: SpeedProps & { disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null)
  const invalid = draft !== null && !validSpeed(Number(draft))
  function apply(value: number) {
    setDraft(null)
    if (validSpeed(value)) setSpeed(value)
  }
  return (
    <fieldset className="speed panel" disabled={disabled}>
      <label htmlFor="speed">
        <Gauge size={21} />
        Target speed
      </label>
      <div className="stepper">
        <button
          aria-label="Decrease speed by 5"
          disabled={speed <= MIN_WPM}
          onClick={() => apply(Math.max(MIN_WPM, speed - 5))}
        >
          <Minus size={16} />
        </button>
        <input
          id="speed"
          type="number"
          min={MIN_WPM}
          step="any"
          value={draft ?? speed}
          aria-invalid={invalid}
          aria-describedby="speed-unit"
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const value = e.target.value
            setDraft(value)
            if (validSpeed(Number(value))) setSpeed(Number(value))
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
        <span id="speed-unit">WPM</span>
        <button aria-label="Increase speed by 5" onClick={() => apply(speed + 5)}>
          <Plus size={16} />
        </button>
        {invalid && <small role="alert">Minimum 20 WPM</small>}
      </div>
      <div className="presets flex gap-2">
        {[20, 40, 60, 80, 100, 120].map((preset) => (
          <button
            key={preset}
            aria-label={preset + ' WPM'}
            aria-pressed={speed === preset}
            onClick={() => apply(preset)}
          >
            {preset}
          </button>
        ))}
      </div>
      <div className="adaptive flex items-center gap-3">
        Engine mode{' '}
        <span>
          <Activity size={16} />
          {defaults.engine}
        </span>
      </div>
    </fieldset>
  )
}
