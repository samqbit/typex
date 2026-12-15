import { useCallback, useEffect, useRef, useState } from 'react'
import { startTyping, type TypingController } from '../engine/controller.ts'
import type { Measurement } from '../engine/session.ts'
import { textareaAdapter } from '../modes/benchmark/textareaAdapter.ts'
import type { Result } from '../types/app.ts'

export function useBenchmark(
  autoStart: boolean,
  target: string,
  speed: number,
  save: (result: Result) => void,
  durationMs?: number,
) {
  const field = useRef<HTMLTextAreaElement>(null)
  const controller = useRef<TypingController | null>(null)
  const [state, setState] = useState<Measurement | null>(null)
  const [error, setError] = useState<string>()
  const reset = useCallback(() => {
    controller.current?.stop()
    controller.current = null
    if (field.current) field.current.value = ''
    setState(null)
    setError(undefined)
  }, [])
  const start = useCallback(() => {
    if (!field.current) return
    reset()
    let lastPaint = -Infinity
    try {
      controller.current = startTyping(
        target,
        speed,
        textareaAdapter(field.current),
        (measurement) => {
          if (measurement.status === 'running' && measurement.elapsedMs - lastPaint < 50) return
          lastPaint = measurement.status === 'running' ? measurement.elapsedMs : -Infinity
          setState(measurement)
          if (measurement.status === 'completed') {
            save({ ...measurement, mode: 'native', finishedAt: Date.now() })
          }
        },
        undefined,
        durationMs,
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to start benchmark.')
    }
  }, [target, speed, save, durationMs, reset])

  const launch = useRef(autoStart ? start : null)
  useEffect(() => {
    launch.current?.()
    return () => controller.current?.stop()
  }, [])

  return {
    field,
    state,
    start,
    reset,
    error,
    stop: () => controller.current?.stop(),
    pause: () => controller.current?.pause(),
    resume: () => controller.current?.resume(),
  }
}
