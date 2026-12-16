import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DEFAULT_CHUNK_SIZE,
  startBulkInsertion,
  type BulkController,
  type BulkMeasurement,
  type BulkStrategy,
} from '../engine/bulk.ts'
import type { BulkHostAdapter } from '../modes/bulk/connection.ts'
import { MacBulkAdapter } from '../modes/bulk/macos/adapter.ts'
import {
  AdapterError,
  errors,
  type Availability,
  type Control,
  type TargetApp,
} from '../modes/external/connection.ts'
import { desktopBridge } from '../modes/external/macos/bridge.ts'
import type { Result } from '../types/app.ts'

export type BulkPhase = 'idle' | 'armed' | 'running' | 'paused'

export function useBulk(
  target: string,
  strategy: BulkStrategy,
  save: (result: Result) => void,
  chunkSize = DEFAULT_CHUNK_SIZE,
  useCgEventTransport = false,
) {
  const transport = useCgEventTransport ? 'cgevent' : 'accessibility'
  const adapterRef = useRef<BulkHostAdapter | null>(null)
  if (!adapterRef.current) {
    adapterRef.current = new MacBulkAdapter(desktopBridge(), transport)
  }
  const controllerRef = useRef<BulkController | null>(null)

  const [availability, setAvailability] = useState<Availability>({
    permission: 'unavailable',
    targets: [],
  })
  const [connected, setConnected] = useState<TargetApp | null>(null)
  const [phase, setPhase] = useState<BulkPhase>('idle')
  const [state, setState] = useState<BulkMeasurement | null>(null)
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

      setBusy(true)
      setError(undefined)
      setState(null)
      let started = false

      const handleUpdate = (measurement: BulkMeasurement) => {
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
          if (
            measurement.status === 'completed' &&
            measurement.verified &&
            measurement.verifiedWpm !== null &&
            measurement.verifiedCps !== null &&
            measurement.insertionWpm !== null &&
            measurement.insertionCps !== null
          ) {
            save({
              mode: 'bulk',
              status: 'completed',
              elapsedMs: measurement.elapsedMs,
              targetWpm: Math.round(measurement.verifiedWpm),
              total: measurement.totalChars,
              scheduled: measurement.totalChars,
              scheduledWpm: measurement.insertionWpm,
              delivered: measurement.verifiedChars,
              correct: measurement.verifiedChars,
              incorrect: 0,
              accuracy: 100,
              wpm: measurement.verifiedWpm,
              meanLatencyMs: measurement.insertionMs / Math.max(1, measurement.chunksDone),
              maxLatencyMs: measurement.insertionMs,
              meanLagMs: 0,
              maxLagMs: 0,
              delayed: 0,
              missed: 0,
              behind: 0,
              finishedAt: Date.now(),
              bulk: {
                strategy: measurement.strategy,
                insertionMs: measurement.insertionMs,
                verificationMs: measurement.verificationMs,
                insertionCps: measurement.insertionCps,
                insertionWpm: measurement.insertionWpm,
                verifiedCps: measurement.verifiedCps,
                verifiedWpm: measurement.verifiedWpm,
                chunks: measurement.chunksDone,
                verifiedChars: measurement.verifiedChars,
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
          try {
            controllerRef.current = startBulkInsertion(
              target,
              strategy,
              adapter,
              handleUpdate,
              { chunkSize },
            )
          } catch (cause) {
            adapter.cancel()
            setPhase('idle')
            setError(cause instanceof Error ? cause.message : 'Unable to start bulk insertion.')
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
        await adapter.arm(target, authorized, handleControl)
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
    [busy, chunkSize, connected, phase, save, strategy, target],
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
