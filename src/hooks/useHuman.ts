import { useCallback, useEffect, useRef, useState } from 'react'
import {
  startHumanTyping,
  type HumanConfig,
  type HumanController,
  type HumanMeasurement,
} from '../engine/human.ts'
import {
  AdapterError,
  errors,
  type Availability,
  type Control,
  type TargetApp,
} from '../modes/external/connection.ts'
import { desktopBridge } from '../modes/external/macos/bridge.ts'
import type { HumanHostAdapter } from '../modes/human/connection.ts'
import { MacHumanAdapter } from '../modes/human/macos/adapter.ts'
import type { Result } from '../types/app.ts'

export type HumanPhase = 'idle' | 'armed' | 'running' | 'paused'

export function useHuman(
  target: string,
  config: HumanConfig,
  save: (result: Result) => void,
  useCgEventTransport = false,
) {
  const transport = useCgEventTransport ? 'cgevent' : 'accessibility'
  const adapterRef = useRef<HumanHostAdapter | null>(null)
  if (!adapterRef.current) {
    adapterRef.current = new MacHumanAdapter(desktopBridge(), transport)
  }
  const controllerRef = useRef<HumanController | null>(null)

  const [availability, setAvailability] = useState<Availability>({
    permission: 'unavailable',
    targets: [],
  })
  const [connected, setConnected] = useState<TargetApp | null>(null)
  const [phase, setPhase] = useState<HumanPhase>('idle')
  const [state, setState] = useState<HumanMeasurement | null>(null)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [refreshAttemptedWhileDenied, setRefreshAttemptedWhileDenied] = useState(false)

  const refresh = useCallback(async (userTriggered = false) => {
    const adapter = adapterRef.current
    if (!adapter) return
    try {
      const next = await adapter.initialize()
      setAvailability(next)
      setRefreshAttemptedWhileDenied(userTriggered && next.permission === 'denied')
      setConnected((current) => {
        if (!current) return null
        const updated = next.targets.find((item) => item.id === current.id)
        return updated?.available ? updated : null
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : errors.transport)
    }
  }, [])

  const requestPermission = useCallback(async () => {
    const adapter = adapterRef.current
    if (!adapter) return
    try {
      const next = adapter.requestPermission
        ? await adapter.requestPermission()
        : await adapter.initialize()
      setAvailability(next)
      setRefreshAttemptedWhileDenied(next.permission === 'denied')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : errors.transport)
    }
  }, [])

  useEffect(() => {
    const adapter = adapterRef.current
    if (!adapter || !adapter.setTransport || adapter.getTransport?.() === transport) return
    if (phase !== 'idle') return
    void (async () => {
      if (connected) {
        await adapter.disconnect().catch(() => {})
        setConnected(null)
      }
      adapter.setTransport?.(transport)
      await refresh(false)
    })()
  }, [connected, phase, refresh, transport])

  useEffect(() => {
    void refresh(false)
    return () => {
      controllerRef.current?.stop()
      controllerRef.current = null
      void adapterRef.current?.dispose().catch(() => {})
    }
  }, [refresh])

  const reset = useCallback(() => {
    controllerRef.current?.stop()
    controllerRef.current = null
    adapterRef.current?.cancel()
    setPhase('idle')
    setState(null)
    setError(undefined)
  }, [])

  const stop = useCallback(() => {
    controllerRef.current?.stop()
    controllerRef.current = null
    adapterRef.current?.cancel()
    setPhase('idle')
  }, [])

  const connect = useCallback(
    async (id: string) => {
      const adapter = adapterRef.current
      if (!adapter || busy) return
      setBusy(true)
      setError(undefined)
      try {
        if (connected) {
          controllerRef.current?.stop()
          controllerRef.current = null
          await adapter.disconnect()
          setConnected(null)
        }
        const targetApp = await adapter.connect(id)
        setConnected(targetApp)
        setState(null)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : errors.unavailable)
        await refresh(false)
      } finally {
        setBusy(false)
      }
    },
    [busy, connected, refresh],
  )

  const disconnect = useCallback(async () => {
    const adapter = adapterRef.current
    if (!adapter || busy) return
    setBusy(true)
    try {
      controllerRef.current?.stop()
      controllerRef.current = null
      await adapter.disconnect()
      setConnected(null)
      setPhase('idle')
      await refresh(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : errors.transport)
    } finally {
      setBusy(false)
    }
  }, [busy, refresh])

  const arm = useCallback(
    async (authorized: boolean) => {
      const adapter = adapterRef.current
      if (!adapter || busy || phase !== 'idle') return
      if (!authorized || !connected) {
        setError(errors.unauthorized)
        return
      }
      const chars = Array.from(target)
      if (!chars.length) {
        setError('Enter text to begin.')
        return
      }

      const effectiveConfig: HumanConfig =
        connected.supportsCorrection === false && config.accuracy.correctionEnabled
          ? { ...config, accuracy: { ...config.accuracy, correctionEnabled: false } }
          : config

      setBusy(true)
      setError(undefined)
      setState(null)
      let started = false
      let lastPaint = -Infinity

      const handleUpdate = (measurement: HumanMeasurement) => {
        if (measurement.status === 'running' && measurement.elapsedMs - lastPaint < 60) return
        lastPaint = measurement.status === 'running' ? measurement.elapsedMs : -Infinity
        setState(measurement)

        if (measurement.status === 'paused') {
          setPhase('paused')
          void adapter.pause().catch((cause) => {
            setError(cause instanceof Error ? cause.message : errors.transport)
          })
          return
        }

        if (
          measurement.status === 'completed' ||
          measurement.status === 'stopped' ||
          measurement.status === 'failed'
        ) {
          controllerRef.current = null
          setPhase('idle')
          adapter.cancel()
          if (measurement.status === 'completed' && measurement.verified) {
            save({
              mode: 'human',
              status: 'completed',
              elapsedMs: measurement.elapsedMs,
              targetWpm: measurement.targetWpm,
              total: measurement.expectedChars,
              scheduled: measurement.expectedChars,
              scheduledWpm: measurement.targetWpm,
              delivered: measurement.verifiedChars,
              correct: measurement.finalCorrect,
              incorrect: Math.max(0, measurement.finalDenominator - measurement.finalCorrect),
              accuracy: measurement.finalAccuracy,
              wpm: measurement.actualWpm,
              meanLatencyMs: measurement.meanInsertLatencyMs,
              maxLatencyMs: measurement.maxInsertLatencyMs,
              meanLagMs: null,
              maxLagMs: null,
              delayed: 0,
              missed: 0,
              behind: 0,
              finishedAt: Date.now(),
              human: {
                consistency: config.consistency,
                expectedChars: measurement.expectedChars,
                attemptedChars: measurement.attemptedChars,
                verifiedEnteredChars: measurement.verifiedEnteredChars,
                verifiedChars: measurement.verifiedChars,
                rawWpm: measurement.rawWpm,
                netWpm: measurement.netWpm,
                grossWpm: measurement.grossWpm,
                grossTypingMs: measurement.grossTypingMs,
                activeTypingMs: measurement.activeTypingMs,
                recoveryDurationMs: measurement.recoveryDurationMs,
                correctionOverheadMs: measurement.correctionOverheadMs,
                correctionOverheadPct: measurement.correctionOverheadPct,
                recommendedMaxWpm: measurement.recommendedMaxWpm,
                verificationSaturated: measurement.verificationSaturated,
                errorsIntroduced: measurement.errorsIntroduced,
                intentionalMistakes: measurement.intentionalMistakes,
                accidentalMismatches: measurement.accidentalMismatches,
                errorsCorrected: measurement.errorsCorrected,
                uncorrectedErrors: measurement.uncorrectedErrors,
                rawCorrect: measurement.rawCorrect,
                rawDenominator: measurement.rawDenominator,
                finalCorrect: measurement.finalCorrect,
                finalDenominator: measurement.finalDenominator,
                rawAccuracy: measurement.rawAccuracy,
                firstAttemptAccuracy: measurement.firstAttemptAccuracy,
                finalAccuracy: measurement.finalAccuracy,
                correctionDelayMs: measurement.correctionDelayMs,
                timingCV: measurement.timingCV,
                pauseDurationMs: measurement.pauseDurationMs,
                burstCount: measurement.burstCount,
                shortPauseCount: measurement.shortPauseCount,
                longPauseCount: measurement.longPauseCount,
              },
            })
          }
        }
      }

      const handleControl = (event: Control) => {
        if (event === 'begin') {
          if (started) return
          started = true
          setPhase('running')
          const clock = adapter.getClock?.()
          const sleep = clock
            ? (ms: number, signal: AbortSignal) => {
                if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
                return new Promise<void>((resolve, reject) => {
                  const cancelTimer = clock.schedule(() => {
                    signal.removeEventListener('abort', onAbort)
                    resolve()
                  }, ms)
                  function onAbort() {
                    cancelTimer()
                    reject(new DOMException('Aborted', 'AbortError'))
                  }
                  signal.addEventListener('abort', onAbort, { once: true })
                })
              }
            : undefined

          try {
            controllerRef.current = startHumanTyping(
              target,
              effectiveConfig,
              adapter,
              handleUpdate,
              { sleep },
            )
          } catch (cause) {
            adapter.cancel()
            setPhase('idle')
            setError(cause instanceof Error ? cause.message : 'Unable to start Human Mode.')
          }
          return
        }

        if (event === 'pause') {
          controllerRef.current?.pause()
          return
        }

        if (event === 'resume') {
          setPhase('running')
          controllerRef.current?.resume()
          return
        }

        if (event === 'stop') {
          setPhase('idle')
          if (controllerRef.current) {
            controllerRef.current.stop()
            controllerRef.current = null
          } else {
            adapter.cancel()
          }
          return
        }

        setPhase('idle')
        setError(errors[event])
        if (controllerRef.current) {
          controllerRef.current.stop()
          controllerRef.current = null
        } else {
          adapter.cancel()
        }
      }

      try {
        await adapter.arm(target, authorized, effectiveConfig.accuracy.correctionEnabled, handleControl)
        setPhase('armed')
      } catch (cause) {
        adapter.cancel()
        setPhase('idle')
        setError(
          cause instanceof AdapterError
            ? cause.message
            : cause instanceof Error
              ? cause.message
              : errors.transport,
        )
      } finally {
        setBusy(false)
      }
    },
    [busy, config, connected, phase, save, target],
  )

  return {
    transport,
    availability,
    connected,
    phase,
    state,
    error,
    busy,
    refreshAttemptedWhileDenied,
    refresh: () => refresh(true),
    requestPermission,
    connect,
    disconnect,
    arm,
    stop,
    reset,
  }
}
