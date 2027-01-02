/**
 * Rate limits. Every route states its own rules (the binder refuses a route without one); a route may list several.
 * Responses carry `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`; a refusal is 429 `rate_limited`
 * with `Retry-After`. The store is behind `RateLimitStore`: `MemoryRateLimitStore` here, PostgreSQL in PLT-02.
 */
import { createHash } from 'node:crypto'
import type { AnyRouteDef } from '@nexgile/platform-client'
import type { MiddlewareHandler } from 'hono'
import type { AppEnv, Principal } from '../context.ts'
import { ApiError } from '../errors.ts'
import { INTERNAL_AGENT_CLIENT_ID } from '../../modules/oauth/internal-agent-client.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import { networkOf } from './client-ip.ts'

export type RateLimitKey = 'ip' | 'user' | 'caller' | 'org' | 'token' | 'runner' | 'global'

export const RATE_LIMIT_KEYS: readonly RateLimitKey[] = ['ip', 'user', 'caller', 'org', 'token', 'runner', 'global']

export interface RateLimitRule {
  /**
   * What is counted: per caller address, person, organisation, API token, runner, or one counter for everyone. `user` counts what a token of the
   * organisation asks for as requests of whoever made it, together with their own in the app; for `caller` such a token is somebody of its own.
   */
  key: RateLimitKey
  limit: number
  windowSeconds: number
  /**
   * Counts only these callers' requests; every caller's when absent. `session`: a person in the app. `agents`: the product's own agents, which
   * work for a person with the token of one answer. `apps`: everybody else.
   */
  callers?: 'session' | 'agents' | 'apps'
  /**
   * With `global`, on a route that anyone may call, such as a webhook or a step of a sign-in: so many requests of each address have room of their own, apart from what all share. Without it
   * a few computers that send nonsense use up what the messages of every customer share. All such room together is at most `OWN_ROOM_TIMES` the limit.
   */
  eachAddress?: number
}

const OWN_ROOM_TIMES = 10

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  /** When the caller may try again (refused) or the window frees up (allowed), in epoch milliseconds. */
  resetAt: number
}

export interface RateLimitStore {
  /** Every limit is multiplied by this (`scaledRateLimitStore`, PLATFORM_RATE_LIMIT_FACTOR); 1 when unset. */
  readonly factor?: number
  hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>
  /**
   * The result the next `hit` would get, without counting one (`allowed` false when no hit remains). Used for counters
   * that only failures increase, such as PLT-03's lockout after failed sign-in callbacks.
   */
  peek(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>
}

interface WindowEntry {
  windowStart: number
  windowMs: number
  current: number
  previous: number
}

export interface MemoryRateLimitStoreOptions {
  /** Most keys kept; when full, the key whose window is oldest is dropped first. */
  maxKeys?: number
  now?: () => number
  /** Clean-up interval; 0 turns the timer off (tests). */
  cleanupIntervalMs?: number
}

export const MEMORY_STORE_MAX_KEYS = 100_000

/**
 * Sliding window counter: the previous fixed window counts in proportion to how much of it still overlaps the
 * sliding window. One small entry per key, so memory stays bounded at `maxKeys` entries.
 */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly entries = new Map<string, WindowEntry>()
  private readonly maxKeys: number
  private readonly now: () => number
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(options: MemoryRateLimitStoreOptions = {}) {
    this.maxKeys = options.maxKeys ?? MEMORY_STORE_MAX_KEYS
    this.now = options.now ?? Date.now
    const interval = options.cleanupIntervalMs ?? 60_000
    if (interval > 0) {
      this.timer = setInterval(() => this.cleanup(), interval)
      ;(this.timer as { unref?: () => void }).unref?.()
    }
  }

  get size(): number {
    return this.entries.size
  }

  has(key: string): boolean {
    return this.entries.has(key)
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const now = this.now()
    const windowMs = windowSeconds * 1000
    const start = Math.floor(now / windowMs) * windowMs
    let entry = this.entries.get(key)
    if (!entry) {
      while (this.entries.size >= this.maxKeys) {
        const oldest = this.entries.keys().next().value
        if (oldest === undefined) break
        this.entries.delete(oldest)
      }
      entry = { windowStart: start, windowMs, current: 0, previous: 0 }
      this.entries.set(key, entry)
    } else if (entry.windowStart !== start || entry.windowMs !== windowMs) {
      entry.previous = entry.windowMs === windowMs && start - entry.windowStart === windowMs ? entry.current : 0
      entry.current = 0
      entry.windowStart = start
      entry.windowMs = windowMs
      // Keep the map ordered by window start, so eviction drops the oldest window first.
      this.entries.delete(key)
      this.entries.set(key, entry)
    }
    const elapsed = (now - start) / windowMs
    const estimate = entry.previous * (1 - elapsed) + entry.current
    if (estimate + 1 > limit) {
      return { allowed: false, remaining: 0, resetAt: Math.max(now + 1, this.retryAt(entry, limit)) }
    }
    entry.current += 1
    return { allowed: true, remaining: Math.max(0, Math.floor(limit - (estimate + 1))), resetAt: start + windowMs }
  }

  async peek(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const now = this.now()
    const windowMs = windowSeconds * 1000
    const start = Math.floor(now / windowMs) * windowMs
    const found = this.entries.get(key)
    if (!found || found.windowMs !== windowMs) return { allowed: true, remaining: limit, resetAt: start + windowMs }
    // The entry as `hit` would see it in the current window, without changing it.
    const entry: WindowEntry =
      found.windowStart === start
        ? found
        : { windowStart: start, windowMs, current: 0, previous: start - found.windowStart === windowMs ? found.current : 0 }
    const estimate = entry.previous * (1 - (now - start) / windowMs) + entry.current
    if (estimate + 1 > limit) return { allowed: false, remaining: 0, resetAt: Math.max(now + 1, this.retryAt(entry, limit)) }
    return { allowed: true, remaining: Math.max(0, Math.floor(limit - estimate)), resetAt: start + windowMs }
  }

  /** Earliest time the estimate drops low enough for one more request. */
  private retryAt(entry: WindowEntry, limit: number): number {
    const { windowStart: start, windowMs: w, current: c, previous: p } = entry
    // Still in this window: p * (1 - x) + c + 1 <= limit.
    if (p > 0 && c + 1 <= limit) {
      const x = 1 - (limit - c - 1) / p
      if (x < 1) return start + Math.ceil(w * Math.max(0, x))
    }
    // In the next window: c * (1 - x) + 1 <= limit.
    const x = c > 0 ? Math.max(0, 1 - (limit - 1) / c) : 0
    return start + w + Math.ceil(w * x)
  }

  /** Drop keys whose windows have both ended. */
  cleanup(): void {
    const now = this.now()
    for (const [key, entry] of this.entries) {
      if (now >= entry.windowStart + 2 * entry.windowMs) this.entries.delete(key)
    }
  }

  close(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}

/**
 * A store whose every limit is `factor` times the stated one (PLATFORM_RATE_LIMIT_FACTOR, development and test only),
 * for the middleware and for the handlers that count by hand alike. Factor 1 returns the store itself.
 */
export function scaledRateLimitStore(store: RateLimitStore, factor: number): RateLimitStore {
  if (factor === 1) return store
  if (!Number.isInteger(factor) || factor < 1) throw new Error(`rate limit factor must be a whole number of at least 1, not ${factor}`)
  return {
    factor,
    hit: (key, limit, windowSeconds) => store.hit(key, limit * factor, windowSeconds),
    peek: (key, limit, windowSeconds) => store.peek(key, limit * factor, windowSeconds),
  }
}

/**
 * Refused bearer tokens of one address (`addressKey`), at most `limit` in a minute. Somebody who guesses sends another token
 * each time, so each different one counts once for the address, whose bearer requests are all refused past the limit. A
 * program that goes on with one token that ran out guesses nothing: past the limit that token alone is refused, unread,
 * and everybody else behind the address works on.
 */
export function failedTokens(store: RateLimitStore, addressKey: string, limit: number, token: string) {
  const tokenKey = `${addressKey}|token:${createHash('sha256').update(token).digest('hex').slice(0, 32)}`
  return {
    /** The limit that refuses this request before its token is read, or null. */
    async blocked(): Promise<RateLimitResult | null> {
      for (const key of [addressKey, tokenKey]) {
        const result = await store.peek(key, limit, 60)
        if (!result.allowed) return result
      }
      return null
    },
    async count(): Promise<void> {
      await store.hit(tokenKey, limit, 60)
      if ((await store.hit(`${tokenKey}|once`, 1, 60)).allowed) await store.hit(addressKey, limit, 60)
    },
  }
}

/** The value a rule counts by. Callers without the right identity fall back to their address. */
export function rateLimitSubject(rule: RateLimitRule, principal: Principal, clientIp: string): string {
  const p = principal as Principal & { userId?: string; orgId?: string; tokenId?: string; tokenKind?: string; runnerInstanceId?: string }
  switch (rule.key) {
    case 'ip':
      return `ip:${networkOf(clientIp)}`
    case 'user':
      return p.userId ? `user:${p.userId}` : `ip:${networkOf(clientIp)}`
    case 'caller':
      return p.tokenKind === 'service' ? `token:${p.tokenId}` : p.userId ? `user:${p.userId}` : `ip:${networkOf(clientIp)}`
    case 'org':
      return p.orgId ? `org:${p.orgId}` : p.userId ? `user:${p.userId}` : `ip:${networkOf(clientIp)}`
    case 'token':
      return p.tokenId ? `token:${p.tokenId}` : `ip:${networkOf(clientIp)}`
    case 'runner':
      return p.runnerInstanceId ? `runner:${p.runnerInstanceId}` : `ip:${networkOf(clientIp)}`
    case 'global':
      return 'global'
  }
}

function isCaller(callers: NonNullable<RateLimitRule['callers']>, principal: Principal): boolean {
  if (callers === 'session') return principal.kind === 'user'
  const own = principal.kind === 'oauth' && principal.clientId === INTERNAL_AGENT_CLIENT_ID
  return callers === 'agents' ? own : !own
}

interface Counted {
  rule: RateLimitRule
  result: RateLimitResult
}

/** The room that an address still has for itself (`eachAddress`); null: what comes now counts for all together. */
export async function ownRoom(
  store: Pick<RateLimitStore, 'hit'>,
  route: string,
  { limit, windowSeconds, eachAddress }: Pick<RateLimitRule, 'limit' | 'windowSeconds' | 'eachAddress'>,
  clientIp: string,
): Promise<RateLimitResult | null> {
  if (eachAddress === undefined) return null
  const key = `rl|${route}|address|${windowSeconds}`
  const own = await store.hit(`${key}|${networkOf(clientIp, 3)}`, eachAddress, windowSeconds)
  return own.allowed && (await store.hit(key, limit * OWN_ROOM_TIMES, windowSeconds)).allowed ? own : null
}

/** Those that many share come last: what is refused for a person's or an address's own rule takes nothing from the others (`countRequest`). */
export const sharedLast = (rules: readonly RateLimitRule[]): RateLimitRule[] => [...rules].sort((a, b) => sharedBy(a) - sharedBy(b))
const sharedBy = ({ key }: RateLimitRule): number => (key === 'global' ? 2 : key === 'org' ? 1 : 0)

/**
 * Counts a request for every rule of a route, in the order of `sharedLast`. The rule that has the least left; a rule that has nothing left throws 429
 * `rate_limited`. A request that is refused counts for nobody else: one computer that goes on asking would else use up what all share.
 */
export async function countRequest(
  route: Pick<AnyRouteDef, 'id'>,
  rules: readonly RateLimitRule[],
  { store, refusals, principal, clientIp, log }: { store: RateLimitStore; refusals: Counter; principal: Principal; clientIp: string; log: Logger },
): Promise<Counted | null> {
  let tightest: Counted | null = null
  let refused: Counted | null = null
  for (const rule of rules) {
    if (rule.callers && !isCaller(rule.callers, principal)) continue
    if (refused && sharedBy(rule) > 0) break
    // a rule for some callers counts apart from one for every caller with the same key and window
    const key = `rl|${route.id}|${rule.key}${rule.callers ? `.${rule.callers}` : ''}|${rule.windowSeconds}|${rateLimitSubject(rule, principal, clientIp)}`
    const own = await ownRoom(store, route.id, rule, clientIp)
    const result = own ?? (await store.hit(key, rule.limit, rule.windowSeconds))
    if (!result.allowed) {
      if (!refused || result.resetAt > refused.result.resetAt) refused = { rule, result }
    } else if (!tightest || result.remaining < tightest.result.remaining) {
      tightest = { rule: own ? { ...rule, limit: rule.eachAddress! } : rule, result }
    }
  }
  if (!refused) return tightest
  const retryAfter = Math.max(1, Math.ceil((refused.result.resetAt - Date.now()) / 1000))
  refusals.inc({ route: route.id })
  log.warn('Rate limit reached', { event: 'rate_limited', route: route.id, reason: refused.rule.key, retry_after_s: retryAfter })
  throw new ApiError('rate_limited', undefined, {
    headers: {
      'Retry-After': String(retryAfter),
      'RateLimit-Limit': String(refused.rule.limit * (store.factor ?? 1)),
      'RateLimit-Remaining': '0',
      'RateLimit-Reset': String(retryAfter),
    },
    details: { retryAfterSeconds: retryAfter },
  })
}

export function rateLimitMiddleware(
  route: AnyRouteDef,
  rules: readonly RateLimitRule[],
  store: RateLimitStore,
  refusals: Counter,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (rules.length === 0) return next()
    const tightest = await countRequest(route, rules, { store, refusals, principal: c.get('principal'), clientIp: c.get('clientIp'), log: c.get('log') })
    const now = Date.now()
    await next()
    if (tightest) {
      try {
        c.res.headers.set('RateLimit-Limit', String(tightest.rule.limit * (store.factor ?? 1)))
        c.res.headers.set('RateLimit-Remaining', String(tightest.result.remaining))
        c.res.headers.set('RateLimit-Reset', String(Math.max(0, Math.ceil((tightest.result.resetAt - now) / 1000))))
      } catch {
        // Immutable headers: the security-headers middleware copies the response; rate headers are best effort.
      }
    }
  }
}
