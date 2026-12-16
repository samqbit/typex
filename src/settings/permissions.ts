import { desktopBridge, type Bridge, type Reply } from '../modes/external/macos/bridge.ts'

export type DiagnosticPermissionState = 'granted' | 'not_granted' | 'unavailable'
export type NativeHostState = 'available' | 'unavailable'
export type TargetConnectionState = 'connected' | 'disconnected' | 'unavailable'
export type PermissionSettingsSection = 'accessibility' | 'postEvent' | 'screenRecording'

export interface TargetConnectionDiagnostics {
  status: TargetConnectionState
  targetId?: string
  targetName?: string
  mode?: string
}

export interface NativePermissionDiagnostics {
  nativeHost: NativeHostState
  accessibility: DiagnosticPermissionState
  postEvent: DiagnosticPermissionState
  screenRecording: DiagnosticPermissionState
  targetConnection: TargetConnectionDiagnostics
  checkedAt: number | null
}

export function unavailableDiagnostics(checkedAt = Date.now()): NativePermissionDiagnostics {
  return {
    nativeHost: 'unavailable',
    accessibility: 'unavailable',
    postEvent: 'unavailable',
    screenRecording: 'unavailable',
    targetConnection: { status: 'unavailable' },
    checkedAt,
  }
}

export function formatPermissionState(state: DiagnosticPermissionState): string {
  switch (state) {
    case 'granted':
      return 'Granted'
    case 'not_granted':
      return 'Not granted'
    case 'unavailable':
      return 'Unavailable / Unknown'
  }
}

function toPermissionState(value: unknown): DiagnosticPermissionState {
  if (typeof value !== 'boolean') return 'unavailable'
  return value ? 'granted' : 'not_granted'
}

export async function inspectNativePermissions(
  bridge: Bridge | undefined = desktopBridge(),
): Promise<NativePermissionDiagnostics> {
  const checkedAt = Date.now()
  if (!bridge) {
    return unavailableDiagnostics(checkedAt)
  }

  const [cgRes, ocrRes] = await Promise.allSettled([
    bridge.call({ op: 'cgeventInspect' }),
    bridge.call({ op: 'ocrStatus' }),
  ])

  let cgReply: Reply | undefined = cgRes.status === 'fulfilled' ? cgRes.value : undefined
  const ocrReply: Reply | undefined = ocrRes.status === 'fulfilled' ? ocrRes.value : undefined

  // Backwards fallback if a host exposes only basic `inspect` without `cgeventInspect`
  if (!cgReply && !ocrReply) {
    try {
      const basic = await bridge.call({ op: 'inspect' })
      if (typeof basic.granted === 'boolean') {
        return {
          nativeHost: 'available',
          accessibility: toPermissionState(basic.granted),
          postEvent: 'unavailable',
          screenRecording: 'unavailable',
          targetConnection: basic.connectedTarget?.id
            ? {
                status: 'connected',
                targetId: basic.connectedTarget.id,
                targetName: basic.connectedTarget.name,
                mode: basic.connectedTarget.mode,
              }
            : { status: 'disconnected' },
          checkedAt,
        }
      }
    } catch {
      return unavailableDiagnostics(checkedAt)
    }
    return unavailableDiagnostics(checkedAt)
  }

  const grantedRaw = cgReply?.granted ?? ocrReply?.granted
  const connected = cgReply?.connectedTarget ?? ocrReply?.connectedTarget
  const targetConnection: TargetConnectionDiagnostics = connected?.id
    ? {
        status: 'connected',
        targetId: connected.id,
        targetName: connected.name,
        mode: connected.mode,
      }
    : { status: 'disconnected' }

  return {
    nativeHost: 'available',
    accessibility: toPermissionState(grantedRaw),
    postEvent: toPermissionState(cgReply?.postEventGranted),
    screenRecording: toPermissionState(ocrReply?.screenPermission),
    targetConnection,
    checkedAt,
  }
}

export async function requestAccessibilityPermission(
  bridge: Bridge | undefined = desktopBridge(),
): Promise<{ diagnostics: NativePermissionDiagnostics; error?: string }> {
  if (!bridge) {
    return {
      diagnostics: unavailableDiagnostics(),
      error: 'Native macOS host is unavailable. Open TypeX for macOS to check or grant Accessibility access.',
    }
  }
  try {
    await bridge.call({ op: 'requestPermission' })
    return { diagnostics: await inspectNativePermissions(bridge) }
  } catch (err) {
    return {
      diagnostics: await inspectNativePermissions(bridge).catch(() => unavailableDiagnostics()),
      error: err instanceof Error ? err.message : 'Failed to request Accessibility permission.',
    }
  }
}

export async function requestPostEventPermission(
  bridge: Bridge | undefined = desktopBridge(),
): Promise<{ diagnostics: NativePermissionDiagnostics; error?: string }> {
  if (!bridge) {
    return {
      diagnostics: unavailableDiagnostics(),
      error: 'Native macOS host is unavailable. Open TypeX for macOS to check or request PostEvent permission.',
    }
  }
  try {
    await bridge.call({ op: 'cgeventRequestPermission' })
    return { diagnostics: await inspectNativePermissions(bridge) }
  } catch (err) {
    return {
      diagnostics: await inspectNativePermissions(bridge).catch(() => unavailableDiagnostics()),
      error: err instanceof Error ? err.message : 'Failed to request PostEvent permission.',
    }
  }
}

export async function requestScreenRecordingPermission(
  bridge: Bridge | undefined = desktopBridge(),
): Promise<{ diagnostics: NativePermissionDiagnostics; error?: string }> {
  if (!bridge) {
    return {
      diagnostics: unavailableDiagnostics(),
      error: 'Native macOS host is unavailable. Open TypeX for macOS to check or request Screen Recording.',
    }
  }
  try {
    await bridge.call({ op: 'ocrRequestPermission' })
    return { diagnostics: await inspectNativePermissions(bridge) }
  } catch (err) {
    return {
      diagnostics: await inspectNativePermissions(bridge).catch(() => unavailableDiagnostics()),
      error: err instanceof Error ? err.message : 'Failed to request Screen Recording permission.',
    }
  }
}

export async function openPermissionSystemSettings(
  section: PermissionSettingsSection,
  bridge: Bridge | undefined = desktopBridge(),
): Promise<{ opened: boolean; error?: string }> {
  if (!bridge) {
    return {
      opened: false,
      error: 'Native macOS host is unavailable. Open System Settings directly from macOS when running outside TypeX.app.',
    }
  }
  try {
    const res = await bridge.call({ op: 'openSystemSettings', section })
    return { opened: res.opened !== false }
  } catch (err) {
    return {
      opened: false,
      error: err instanceof Error ? err.message : 'Unable to open System Settings.',
    }
  }
}
