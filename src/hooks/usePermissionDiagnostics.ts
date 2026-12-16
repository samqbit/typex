import { useCallback, useEffect, useMemo, useState } from 'react'
import { desktopBridge, type Bridge } from '../modes/external/macos/bridge.ts'
import {
  inspectNativePermissions,
  openPermissionSystemSettings,
  requestAccessibilityPermission,
  requestPostEventPermission,
  requestScreenRecordingPermission,
  unavailableDiagnostics,
  type NativePermissionDiagnostics,
  type PermissionSettingsSection,
} from '../settings/permissions.ts'

export function usePermissionDiagnostics(bridgeOverride?: Bridge) {
  const bridge = useMemo(() => bridgeOverride ?? desktopBridge(), [bridgeOverride])
  const [diagnostics, setDiagnostics] = useState<NativePermissionDiagnostics>(() =>
    unavailableDiagnostics(Date.now()),
  )
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | undefined>()

  const refresh = useCallback(async () => {
    setChecking(true)
    try {
      const live = await inspectNativePermissions(bridge)
      setDiagnostics(live)
      setError(undefined)
      return live
    } catch (cause) {
      const fallback = unavailableDiagnostics()
      setDiagnostics(fallback)
      setError(cause instanceof Error ? cause.message : 'Unable to inspect native permissions.')
      return fallback
    } finally {
      setChecking(false)
    }
  }, [bridge])

  useEffect(() => {
    let active = true
    void inspectNativePermissions(bridge).then((live) => {
      if (active) setDiagnostics(live)
    })

    const handleForeground = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void refresh()
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleForeground)
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleForeground)
    }
    const unlistenActive = bridge?.listenAppActive?.(() => {
      void refresh()
    })

    return () => {
      active = false
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleForeground)
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleForeground)
      }
      unlistenActive?.()
    }
  }, [bridge, refresh])

  const requestAccessibility = useCallback(async () => {
    setChecking(true)
    const res = await requestAccessibilityPermission(bridge)
    setDiagnostics(res.diagnostics)
    setError(res.error)
    setChecking(false)
  }, [bridge])

  const requestPostEvent = useCallback(async () => {
    setChecking(true)
    const res = await requestPostEventPermission(bridge)
    setDiagnostics(res.diagnostics)
    setError(res.error)
    setChecking(false)
  }, [bridge])

  const requestScreenRecording = useCallback(async () => {
    setChecking(true)
    const res = await requestScreenRecordingPermission(bridge)
    setDiagnostics(res.diagnostics)
    setError(res.error)
    setChecking(false)
  }, [bridge])

  const openSystemSettings = useCallback(
    async (section: PermissionSettingsSection) => {
      const res = await openPermissionSystemSettings(section, bridge)
      if (res.error) setError(res.error)
      else setError(undefined)
    },
    [bridge],
  )

  return {
    diagnostics,
    checking,
    error,
    refresh,
    requestAccessibility,
    requestPostEvent,
    requestScreenRecording,
    openSystemSettings,
  }
}
