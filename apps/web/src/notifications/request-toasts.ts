import { useSyncExternalStore } from 'react'

// Sonner doesn't replay messages sent before the lazy shell toaster subscribes.
// Until it mounts (or if it fails to load), the page keeps its inline notice.
type Toast = typeof import('@/lib/host-toast').toast
let host: Toast | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function connectRequestToasts(toast: Toast) {
  host = toast
  listeners.forEach(listener => listener())
  return () => {
    host = null
    listeners.forEach(listener => listener())
  }
}

/** For a message that belongs to no page, as soon as there is a toaster. */
export function withRequestToasts(show: (toast: Toast) => void): void {
  if (host) return show(host)
  const stop = subscribe(() => {
    if (!host) return
    stop()
    show(host)
  })
}

export function useRequestToasts() {
  return useSyncExternalStore(subscribe, () => host, () => null)
}

// Match the app's translated problem keys, never server messages or translated text.
const TRANSIENT = new Set([
  'web.common.unexpected',
  'web.common.unexpectedWithId',
  'web.common.rateLimited',
  'cloud.common.offline',
  'cloud.capacity.full',
  'specs.project.errors.unexpected',
  'specs.project.errors.unexpectedWithId',
  'specs.project.errors.unavailable',
  'specs.project.errors.offline',
  'specs.project.errors.rateLimited',
  'cloud.errors.unavailable',
])

export function isTransientError(key: string): boolean {
  return TRANSIENT.has(key)
}
