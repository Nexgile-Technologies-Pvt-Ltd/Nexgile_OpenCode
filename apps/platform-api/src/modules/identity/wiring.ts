/**
 * What platform-api needs of the identity module outside its routes (PLT-03): the session authenticator and CSRF
 * verifier of every request, and the `auth_sessions_active` sampler of the api role.
 */
import type { Db } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { PlatformConfig } from '../../config.ts'
import type { Authenticator } from '../../http/middleware/authenticate.ts'
import type { CsrfVerifier } from '../../http/middleware/csrf.ts'
import type { Lifecycle } from '../../lifecycle.ts'
import type { Logger } from '../../observability/logger.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'
import { cookieNames } from './cookie.ts'
import { createSessionAuthenticator, sessionCsrfVerifier } from './sessions.ts'
import { IdentityStore } from './store.ts'

export interface SessionAuth {
  store: IdentityStore
  authenticator: Authenticator
  csrfVerifier: CsrfVerifier
}

/** The session cookie authenticator and the CSRF verifier, over the database of `db`. */
export function createSessionAuth(input: { config: PlatformConfig; db: Db; now: () => number; logger?: Logger; audit?: AuditSink }): SessionAuth {
  const store = new IdentityStore(input.db, input.config.identity, input.now, input.logger, input.audit)
  return {
    store,
    authenticator: createSessionAuthenticator({ store, names: cookieNames(input.config), limits: input.config.identity, now: input.now }),
    csrfVerifier: sessionCsrfVerifier,
  }
}

export const ACTIVE_SESSIONS_SAMPLE_MS = 60_000

/**
 * Set `auth_sessions_active` now and then every minute, until shutdown. A failed count keeps the last value and logs
 * a warning; it never stops the service.
 */
export function startActiveSessionSampler(input: {
  store: Pick<IdentityStore, 'countActiveSessions'>
  metrics: Pick<HttpMetrics, 'authSessionsActive'>
  lifecycle: Lifecycle
  logger: Logger
  intervalMs?: number
}): { sample(): Promise<void>; stop(): void } {
  // One count at a time: a call while one runs waits for that one.
  let running: Promise<void> | null = null
  const sample = (): Promise<void> =>
    (running ??= (async () => {
      try {
        input.metrics.authSessionsActive.set(await input.store.countActiveSessions())
      } catch (err) {
        input.logger.warn('Active sessions could not be counted', { event: 'auth_sessions_sample_failed', err })
      } finally {
        running = null
      }
    })())
  const timer = setInterval(() => void sample(), input.intervalMs ?? ACTIVE_SESSIONS_SAMPLE_MS)
  ;(timer as { unref?: () => void }).unref?.()
  void sample()
  const stop = () => clearInterval(timer)
  input.lifecycle.onShutdown('auth_sessions_active sampler', async () => stop())
  return { sample, stop }
}
