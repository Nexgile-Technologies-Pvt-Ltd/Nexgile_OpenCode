/**
 * The PostgreSQL rate-limit store (PLATFORM_RATE_LIMIT_STORE=postgres), shared by every instance. Fixed windows
 * aligned to `windowSeconds`: one upsert per hit. A fixed window can let up to twice the limit through around a
 * window boundary (the memory store of PLT-01 uses a sliding window); docs/cloud/database.md says so.
 * Implements platform-api's `RateLimitStore` (same shape, declared here so this package does not import the service).
 */
import type { Db } from './db.ts'
import { internals } from './internal.ts'

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  /** Epoch milliseconds when the window ends. */
  resetAt: number
}

/** The fixed window containing `nowMs`. */
export function fixedWindow(nowMs: number, windowSeconds: number): { startMs: number; resetAtMs: number } {
  if (!Number.isInteger(windowSeconds) || windowSeconds < 1) throw new RangeError('windowSeconds must be a whole number of at least 1')
  const windowMs = windowSeconds * 1000
  const startMs = Math.floor(nowMs / windowMs) * windowMs
  return { startMs, resetAtMs: startMs + windowMs }
}

export interface PostgresRateLimitStoreOptions {
  /** Clock for the window (tests). Instances must keep their clocks in sync (NTP), as for any shared window. */
  now?: () => number
}

export class PostgresRateLimitStore {
  private readonly now: () => number

  constructor(
    private readonly db: Db,
    options: PostgresRateLimitStoreOptions = {},
  ) {
    this.now = options.now ?? Date.now
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const { startMs, resetAtMs } = fixedWindow(this.now(), windowSeconds)
    const windowKey = `${key}|${windowSeconds}s`
    const rows = await internals(this.db).appOne(
      'rate_limit.hit',
      (tx) => tx.sql`
        insert into rate_limit_windows (key, window_start, hits) values (${windowKey}, ${new Date(startMs)}, 1)
        on conflict (key, window_start) do update set hits = rate_limit_windows.hits + 1
        returning hits`,
    )
    const hits = Number(rows[0]?.hits ?? 1)
    return { allowed: hits <= limit, remaining: Math.max(0, limit - hits), resetAt: resetAtMs }
  }

  /** What the next `hit` would get, without counting one (platform-api's `RateLimitStore.peek`). */
  async peek(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    const { startMs, resetAtMs } = fixedWindow(this.now(), windowSeconds)
    const windowKey = `${key}|${windowSeconds}s`
    const rows = await internals(this.db).appOne(
      'rate_limit.peek',
      (tx) => tx.sql`select hits from rate_limit_windows where key = ${windowKey} and window_start = ${new Date(startMs)}`,
    )
    const hits = Number(rows[0]?.hits ?? 0)
    return { allowed: hits + 1 <= limit, remaining: Math.max(0, limit - hits), resetAt: resetAtMs }
  }

  /**
   * Delete windows that ended before `before` (the `rate_limit.cleanup` job every 5 minutes). A window's length is
   * the `|<seconds>s` suffix of its key; a key without one counts as one day.
   */
  async deleteOld(before: Date): Promise<number> {
    const rows = await this.db.system(
      'retention.sweep',
      (tx) => tx.sql`
        delete from rate_limit_windows
        where window_start < ${before}
          and window_start + make_interval(secs => coalesce(substring(key from '[|]([0-9]{1,9})s$')::int, 86400)) < ${before}`,
      { name: 'rate_limit.cleanup' },
    )
    return rows.count ?? 0
  }
}
