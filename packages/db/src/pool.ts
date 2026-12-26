/**
 * A pool on Bun's `SQL` that does not wait for ever on a connection that is dead without a word.
 *
 * A server that goes down, or restarts, closes its connections, and Bun then fails their queries. A server that
 * vanishes does not: its machine is gone, the standby took over, or a firewall forgot the connection. No packet comes
 * back, Bun waits without limit (its `idleTimeout` does not count while a query runs), and Linux gives up only after
 * about 15 minutes. Until then each transaction keeps its place in the pool, and soon every request of the instance
 * waits for a free one, although PostgreSQL answers again and `/readyz` says so.
 *
 * PostgreSQL itself ends a statement at `statement_timeout`, so an answer that is later than that will not come. Bun
 * cannot give up one connection of a pool (closing its transaction waits for the ROLLBACK), only the pool. So the
 * whole pool is replaced: new transactions get a new one at once, and those that still run on a connection that
 * answers have `DRAIN_SECONDS` to end.
 */
import { SQL } from 'bun'
import { DbUnavailableError } from './errors.ts'

/** How long a transaction on the old pool may still run. */
export const DRAIN_SECONDS = 15
/** What a statement may take on the way, beyond the server's own `statement_timeout`. */
export const ANSWER_GRACE_MS = 5_000
/** After a busy event loop the timer runs before the answer that is already there was read: it looks once more. */
const SECOND_LOOK_MS = 100

export type PoolOptions = { max: number; idleTimeout: number; connectionTimeout: number; maxLifetime?: number }

export class ReplaceablePool {
  private current: SQL

  constructor(
    private readonly url: string,
    private readonly options: PoolOptions,
    private readonly onReplaced?: () => void,
  ) {
    this.current = new SQL(url, options)
  }

  get sql(): SQL {
    return this.current
  }

  /** A connection of `sql` went silent: the next transaction gets a new pool. Once for each pool. */
  replace(sql: SQL): void {
    if (sql !== this.current) return
    this.current = new SQL(this.url, this.options)
    void sql.close({ timeout: DRAIN_SECONDS }).catch(() => {})
    this.onReplaced?.()
  }

  close(timeout: number): Promise<void> {
    return this.current.close({ timeout })
  }
}

/** Counts what a transaction asked and what was answered, and calls `onSilent` when nothing came back for `limitMs`. */
export class SilenceWatch {
  private open = 0
  private turn = 0
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly limitMs: number,
    private readonly onSilent: () => void,
  ) {}

  asked(): void {
    this.open++
    if (this.open === 1) this.arm()
  }

  answered(): void {
    this.open = Math.max(0, this.open - 1)
    if (this.open > 0) this.arm()
    else this.stop()
  }

  /** One question, from its first word to its answer. */
  async ask<T>(query: PromiseLike<T>): Promise<T> {
    this.asked()
    try {
      return await query
    } finally {
      this.answered()
    }
  }

  stop(): void {
    this.turn++
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private arm(): void {
    this.stop()
    const turn = this.turn
    this.timer = setTimeout(() => {
      this.timer = setTimeout(() => {
        if (turn === this.turn) this.onSilent()
      }, SECOND_LOOK_MS)
      this.timer.unref?.()
    }, this.limitMs)
    this.timer.unref?.()
  }
}

/** Runs `work` on the pool; when the database is silent for `limitMs` it fails with `DbUnavailableError` and the pool is replaced. */
export async function orSilent<T>(pool: ReplaceablePool, limitMs: number, name: string, work: (sql: SQL, watch: SilenceWatch) => Promise<T>): Promise<T> {
  const sql = pool.sql
  let giveUp: (err: Error) => void
  const silent = new Promise<never>((_, reject) => { giveUp = reject })
  const watch = new SilenceWatch(limitMs, () => {
    pool.replace(sql)
    giveUp(new DbUnavailableError('connection', `The database did not answer within ${limitMs} ms`, name))
  })
  try {
    // `Promise.race` listens to both, so the one that fails later is no unhandled rejection
    return await Promise.race([work(sql, watch), silent])
  } finally {
    watch.stop()
  }
}
