import { useCallback, useEffect, useRef, useState } from 'react'
import { startTyping, type TypingController } from '../engine/controller.ts'
import { timedSlots } from '../engine/scheduler.ts'
import { passageWindow, type Measurement } from '../engine/session.ts'
import {
  AdapterError,
  errors,
  type Availability,
  type Control,
  type DeliveryStatus,
  type ExternalAdapter,
  type TargetApp,
} from '../modes/external/connection.ts'
import { MacAdapter } from '../modes/external/macos/adapter.ts'
import { desktopBridge } from '../modes/external/macos/bridge.ts'
import type { Result } from '../types/app.ts'

export type ExternalPhase = 'idle' | 'armed' | 'running' | 'paused'

const MAX_TIMED_CHARS = 500_000

export function useExternal(
  target: string,
  speed: number,
  save: (result: Result) => void,
  durationMs?: number,
  useCgEventTransport = false,
) {
  const transport = useCgEventTransport ? 'cgevent' : 'accessibility'
  const adapterRef = useRef<ExternalAdapter | null>(null)
  if (!adapterRef.current) {
    adapterRef.current = new MacAdapter(desktopBridge(), transport)
  }
  const controllerRef = useRef<TypingController | null>(null)

  const [availability, setAvailability] = useState<Availability>({
    permission: 'unavailable',
    targets: [],
  })
  const [connected, setConnected] = useState<TargetApp | null>(null)
  const [phase, setPhase] = useState<ExternalPhase>('idle')
  const [state, setState] = useState<Measurement | null>(null)
  const [delivery, setDelivery] = useState<DeliveryStatus | null>(null)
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
      await refresh()
    })()
  }, [connected, phase, refresh, transport])

  useEffect(() => {
    void refresh()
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
    setDelivery(null)
    setError(undefined)
  }, [])

  const stop = useCallback(() => {
    controllerRef.current?.stop()
    controllerRef.current = null
    adapterRef.current?.cancel()
    setPhase('idle')
    if (adapterRef.current) {
      setDelivery(adapterRef.current.getDeliveryStatus())
    }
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
        setDelivery(adapter.getDeliveryStatus())
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : errors.unavailable)
        await refresh()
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
      setDelivery(null)
      await refresh()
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
      let authorizedText = target
      if (durationMs !== undefined) {
        const slots = timedSlots(speed, durationMs)
        if (!Number.isSafeInteger(slots) || slots < 1 || slots > MAX_TIMED_CHARS) {
          setError('Choose a duration and speed with at most 500,000 scheduled characters.')
          return
        }
        authorizedText = passageWindow(chars, 0, slots)
      }

      setBusy(true)
      setError(undefined)
      setState(null)
      setDelivery(null)
      let started = false
      let lastPaint = -Infinity

      const handleUpdate = (measurement: Measurement) => {
        if (measurement.status === 'running' && measurement.elapsedMs - lastPaint < 50) return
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
          setDelivery(adapter.getDeliveryStatus())
          if (measurement.status === 'completed') {
            save({ ...measurement, mode: 'external', finishedAt: Date.now() })
          }
        }
      }

      const handleControl = (event: Control) => {
        if (event === 'begin') {
          if (started) return
          started = true
          setPhase('running')
          try {
            controllerRef.current = startTyping(
              target,
              speed,
              {
                deliver: (chunk, signal) =>
                  adapter.deliverText(chunk, signal).then((receipt) => receipt.confirmed),
              },
              handleUpdate,
              adapter.getClock?.(),
              {
                durationMs,
                sequential: useCgEventTransport,
                adaptToLatency: useCgEventTransport,
                getExtraVerifiedChars: () => adapter.getTelemetry?.()?.recoveryCharsVerified ?? 0,
              },
            )
          } catch (cause) {
            adapter.cancel()
            setPhase('idle')
            setError(cause instanceof Error ? cause.message : 'Unable to start external typing.')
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
          setDelivery(adapter.getDeliveryStatus())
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
        setDelivery(adapter.getDeliveryStatus())
      }

      try {
        await adapter.arm(authorizedText, authorized, handleControl)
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
    [busy, connected, durationMs, phase, save, speed, target],
  )

  return {
    transport,
    availability,
    connected,
    phase,
    state,
    delivery,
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
