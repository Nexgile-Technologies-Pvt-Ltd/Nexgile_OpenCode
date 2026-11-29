/**
 * The one injection point for the app's host (FND-03).
 *
 * An entry installs its host once, before the app's root component loads (`mountApp` does it):
 * the desktop app with `createDesktopHost()` (host/desktop), tests with `createTestHost()`
 * (host/test), the web app with its own. The host cannot be swapped afterwards: a second install
 * throws, so no code can replace the API, logger or crash reporter once the app runs.
 *
 * `window.electronAPI` stays the name the screens use (about 1,400 call sites): installing a host
 * sets it to `host.api` when it is not already set. The desktop preload sets it read-only through
 * `contextBridge` before any renderer code runs, so on desktop it stays as it is (and the desktop
 * host's `api` is that same object).
 */
import type { AppHost, HostCapabilities } from './types'

export type { AppHost, CrashReporter, FilesPlatform, HostCapabilities, HostCapabilityFlag, HostKind, HostLogger } from './types'

let installed: AppHost | null = null

/** Installs the host. Throws "App host already installed" on a second call. */
export function installAppHost(host: AppHost): void {
  if (installed) throw new Error('App host already installed')
  installed = host
  exposeApi(host)
}

/** The installed host. Throws "App host not installed" before `installAppHost`. */
export function getAppHost(): AppHost {
  if (!installed) throw new Error('App host not installed')
  return installed
}

/** The installed host, or null before `installAppHost` (for code that may run before an entry mounts). */
export function peekAppHost(): AppHost | null {
  return installed
}

/**
 * What the host offers, for screens. The host never changes after it is installed, so this needs
 * no React state; it is a hook so screens read it where they render.
 */
export function useHostCapabilities(): HostCapabilities {
  return getAppHost().capabilities
}

/** Only for tests: forget the installed host so the next test can install its own. */
export function resetAppHostForTests(): void {
  installed = null
}

function exposeApi(host: AppHost): void {
  if (typeof window === 'undefined') return
  const target = window as unknown as Record<string, unknown>
  const descriptor = Object.getOwnPropertyDescriptor(target, 'electronAPI')
  if (!descriptor) {
    target.electronAPI = host.api
    return
  }
  const current = 'value' in descriptor ? descriptor.value : descriptor.get?.call(target)
  if (current === host.api) return
  if (current === undefined && (descriptor.writable || descriptor.set)) {
    target.electronAPI = host.api
    return
  }
  // Already set (the desktop preload's read-only property, or an entry that set its own first):
  // keep it. The screens use window.electronAPI, so it must be the host's API.
  host.logger.warn('[app-host] window.electronAPI was already set to another client API; keeping it')
}
