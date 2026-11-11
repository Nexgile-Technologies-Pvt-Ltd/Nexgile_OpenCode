/**
 * The sandbox state agent commands run with (issue #11), shared by the status bar (#24) and
 * Settings > App > Sandbox. Read on first use, when the window gets focus, and after the settings
 * change; the settings page publishes what it reads so the status bar follows at once.
 */

import * as React from 'react'
import type { SandboxStatus } from '../../shared/types'

let status: SandboxStatus | null = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

/** Shows `next` everywhere (e.g. the settings page just read it). */
export function publishSandboxStatus(next: SandboxStatus | null): void {
  status = next
  emit()
}

/** Reads the status from the main process; `recheck` detects the sandbox again. */
export function refreshSandboxStatus(options?: { recheck?: boolean }): Promise<void> {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined
  if (typeof api?.getSandboxStatus !== 'function') return Promise.resolve()
  if (loading && !options?.recheck) return loading
  const load = api.getSandboxStatus(options)
    .then((next) => { publishSandboxStatus(next) })
    .catch((error: unknown) => { console.warn('[sandbox-status] Failed to read the sandbox status:', error) })
    .finally(() => { if (loading === load) loading = null })
  loading = load
  return load
}

export function getSandboxStatusSnapshot(): SandboxStatus | null {
  return status
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The sandbox status, kept current while mounted (null until read, or where unsupported). */
export function useSandboxStatus(): SandboxStatus | null {
  const value = React.useSyncExternalStore(subscribe, getSandboxStatusSnapshot, getSandboxStatusSnapshot)
  React.useEffect(() => {
    void refreshSandboxStatus()
    const onFocus = () => { void refreshSandboxStatus() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])
  return value
}
