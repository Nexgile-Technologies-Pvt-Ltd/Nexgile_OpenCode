/**
 * PLT-09's public keys for client tokens (RUN-01 step 5, "Failure modes").
 *
 * jose's `createRemoteJWKSet` drops its keys when a refetch fails after `cacheMaxAge`, so the runner
 * keeps its own copy instead and verifies with `createLocalJWKSet`:
 * - the keys are refetched when they are 5 minutes old (PLT-09 lets the JWKS be cached that long);
 * - when the JWKS route fails, the last good key set stays in use for 10 minutes from its fetch;
 * - a token whose `kid` is unknown causes one refetch, at most one per 30 seconds (jose's
 *   `cooldownDuration`), so a flood of unknown `kid` values cannot flood the platform;
 * - readiness fails (`jwks`) when there are no usable keys and the last 3 fetches failed; a failing
 *   or missing key set is retried every 15 seconds, so readiness comes back within a minute.
 */
import { createLocalJWKSet, type JSONWebKeySet } from 'jose'
import { logEvent } from './log.ts'

export interface JwksCacheOptions {
  url: string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  now?: () => number
  /** Refetch when the keys are this old (default 5 minutes). */
  cacheMaxAgeMs?: number
  /** Keep using the last good keys this long after their fetch when refetches fail (default 10 minutes). */
  keepStaleMs?: number
  /** At most one refetch for an unknown `kid` per this many ms (default 30 seconds). */
  cooldownMs?: number
  /** Per-fetch timeout (default 5 seconds). */
  timeoutMs?: number
  /** Retry interval while there are no keys or the last fetch failed (default 15 seconds). */
  retryMs?: number
}

export type LocalKeySet = ReturnType<typeof createLocalJWKSet>

/** Consecutive failed fetches, with no usable keys, after which readiness fails. */
export const JWKS_FAILURES_BEFORE_NOT_READY = 3

export class JwksCache {
  private keys: LocalKeySet | null = null
  private kidCount = 0
  private fetchedAt = 0
  private lastAttemptAt = Number.NEGATIVE_INFINITY
  private failures = 0
  private inflight: Promise<boolean> | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private readonly opts: Required<Omit<JwksCacheOptions, 'fetch' | 'now'>>
  private readonly doFetch: (url: string, init: RequestInit) => Promise<Response>
  private readonly now: () => number
  /** Number of HTTP fetches started (tests). */
  fetchCount = 0

  constructor(options: JwksCacheOptions) {
    this.opts = {
      url: options.url,
      cacheMaxAgeMs: options.cacheMaxAgeMs ?? 5 * 60_000,
      keepStaleMs: options.keepStaleMs ?? 10 * 60_000,
      cooldownMs: options.cooldownMs ?? 30_000,
      timeoutMs: options.timeoutMs ?? 5_000,
      retryMs: options.retryMs ?? 15_000,
    }
    this.doFetch = options.fetch ?? ((url, init) => fetch(url, init))
    this.now = options.now ?? Date.now
  }

  /** Fetches now and keeps the key set fresh in the background. */
  start(): void {
    void this.refresh('start')
    if (this.timer) return
    this.timer = setInterval(() => {
      if (this.needsRefresh()) void this.refresh(this.keys ? (this.failures > 0 ? 'retry' : 'max_age') : 'retry')
    }, this.opts.retryMs)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** The keys to verify with, or null when there are none usable (reason `jwks_unavailable`). */
  async keySet(): Promise<LocalKeySet | null> {
    if (this.inflight) await this.inflight
    if (!this.keys || this.age() >= this.opts.cacheMaxAgeMs) {
      // Refetch on demand, at most once per cooldown (the background timer retries too), so a
      // failing JWKS route is not called once per handshake.
      if (this.now() - this.lastAttemptAt >= this.opts.cooldownMs) await this.refresh(this.keys ? 'max_age' : 'missing')
    }
    return this.usable() ? this.keys : null
  }

  /** A token named a `kid` that is not in the key set: refetch once, unless one ran within the cooldown. */
  async refetchForUnknownKid(): Promise<LocalKeySet | null> {
    if (this.inflight) {
      await this.inflight
      return this.usable() ? this.keys : null
    }
    if (this.now() - this.lastAttemptAt < this.opts.cooldownMs) return null
    const ok = await this.refresh('unknown_kid')
    return ok && this.usable() ? this.keys : null
  }

  /** False when there are no usable keys and the last 3 fetches failed (readiness check `jwks`). */
  healthy(): boolean {
    return this.usable() || this.failures < JWKS_FAILURES_BEFORE_NOT_READY
  }

  get consecutiveFailures(): number {
    return this.failures
  }

  private usable(): boolean {
    return this.keys !== null && this.age() < this.opts.keepStaleMs
  }

  private age(): number {
    return this.now() - this.fetchedAt
  }

  private needsRefresh(): boolean {
    return !this.keys || this.failures > 0 || this.age() >= this.opts.cacheMaxAgeMs
  }

  /** One fetch at a time; true when it brought a key set. */
  refresh(reason: string): Promise<boolean> {
    if (this.inflight) return this.inflight
    this.inflight = this.fetchOnce(reason).finally(() => { this.inflight = null })
    return this.inflight
  }

  private async fetchOnce(reason: string): Promise<boolean> {
    this.lastAttemptAt = this.now()
    this.fetchCount++
    const started = performance.now()
    try {
      const response = await this.doFetch(this.opts.url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      })
      if (!response.ok) throw new Error(`status ${response.status}`)
      const body = await response.json() as JSONWebKeySet
      if (!body || !Array.isArray(body.keys) || body.keys.length === 0) throw new Error('no keys in the answer')
      const keys = body.keys.filter(k => k && typeof k === 'object' && k.kty === 'OKP' && (k as { crv?: string }).crv === 'Ed25519')
      if (keys.length === 0) throw new Error('no Ed25519 keys in the answer')
      this.keys = createLocalJWKSet({ keys })
      this.kidCount = keys.length
      this.fetchedAt = this.now()
      this.failures = 0
      logEvent('runner.jwks_fetch', { result: 'ok', reason, kidCount: this.kidCount, ms: Math.round(performance.now() - started) })
      return true
    } catch (error) {
      this.failures++
      const message = error instanceof Error ? (error.name === 'TimeoutError' ? 'timeout' : error.message) : String(error)
      logEvent('runner.jwks_fetch', { result: 'failed', reason, error: message.slice(0, 200), consecutiveFailures: this.failures, cachedKeysUsable: this.usable() }, 'warn')
      return false
    }
  }
}
