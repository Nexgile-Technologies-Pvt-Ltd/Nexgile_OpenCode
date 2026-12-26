/**
 * The web versions of hidden methods (WEB-02 step 8). A hidden method that is still called fails
 * closed: a promise method rejects at once with `HostFeatureUnavailableError` (`code:
 * 'host_unavailable'`), a listener returns a no-op unsubscribe (its push never comes), and a
 * synchronous method (`SYNC_HIDDEN_METHODS`) returns `undefined`. Each
 * method logs one `[web-host]` line, however often it is called; listeners log nothing, since the
 * shared app subscribes to the desktop's menu and badge events at start.
 *
 * A hidden method whose channel came back (`isHiddenShown`) is sent to the runner as the channel
 * map builds it, with no change here.
 */
import { i18n } from '@nexgile/shared/i18n'
import type { Disposition } from './method-dispositions'
import type { HostLog } from './methods/types'

export const HOST_UNAVAILABLE = 'host_unavailable'

/** Prefix of every console line the web host writes about a method it does not offer. */
export const WEB_HOST_LOG_PREFIX = '[web-host]'

/**
 * The hidden methods that return no promise: `revealSessionPopup` (called from an animation frame) and HND-05's
 * `getActiveCloudWorkspace`, which the shared app reads while it renders (`useActiveCloudWorkspace`); answered
 * `undefined`, the shared app reads "no desktop cloud workspace", as before the method existed.
 */
export const SYNC_HIDDEN_METHODS: ReadonlySet<string> = new Set(['revealSessionPopup', 'getActiveCloudWorkspace', 'getActiveCloudMember'])

/** Hidden methods whose error says more than `web.host.unavailable`. */
export const HIDDEN_METHOD_MESSAGES: Readonly<Record<string, string>> = {
  updateKeybinding: 'web.host.shortcutsReadOnly',
  resetAllKeybindings: 'web.host.shortcutsReadOnly',
  openKeybindingsFile: 'web.host.shortcutsReadOnly',
}

export class HostFeatureUnavailableError extends Error {
  readonly code = HOST_UNAVAILABLE
  constructor(readonly method: string) {
    super(i18n.t(HIDDEN_METHOD_MESSAGES[method] ?? 'web.host.unavailable'))
    this.name = 'HostFeatureUnavailableError'
  }
}

export function isHostFeatureUnavailable(error: unknown): error is HostFeatureUnavailableError {
  return error instanceof HostFeatureUnavailableError || (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === HOST_UNAVAILABLE)
}

export interface HiddenMethodOptions {
  method: string
  disposition: Extract<Disposition, { kind: 'hidden' }>
  listener: boolean
  /** The channel map's version, used once the method is shown after all */
  forward?: (...args: unknown[]) => unknown
  isShown: () => boolean
  log: HostLog
  /** Methods already logged (one set per host) */
  logged: Set<string>
}

function describe(disposition: Extract<Disposition, { kind: 'hidden' }>): string {
  return disposition.until ? `${disposition.reason}, until ${disposition.until}` : disposition.reason
}

export function hiddenMethod(options: HiddenMethodOptions): (...args: unknown[]) => unknown {
  const { method, disposition, listener, forward, isShown, log, logged } = options
  const logOnce = (error: HostFeatureUnavailableError) => {
    if (logged.has(method)) return
    logged.add(method)
    log(`${WEB_HOST_LOG_PREFIX} ${method} is not available in the browser (${describe(disposition)})`, error)
  }
  if (listener) {
    return (...args: unknown[]) => (forward && isShown() ? forward(...args) : () => {})
  }
  if (SYNC_HIDDEN_METHODS.has(method)) {
    return (...args: unknown[]) => {
      if (forward && isShown()) return forward(...args)
      logOnce(new HostFeatureUnavailableError(method))
      return undefined
    }
  }
  return (...args: unknown[]) => {
    if (forward && isShown()) return forward(...args)
    const error = new HostFeatureUnavailableError(method)
    logOnce(error)
    return Promise.reject(error)
  }
}
