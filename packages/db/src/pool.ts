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
 *
 * A server whose place another one has taken comes back as its copy: it answers, and refuses every change. The name of
 * the database leads to the new server a little later, but a connection that was made in between stays where it is, and
 * so would the instance, until the connection is `maxLifetime` old. So a refused change replaces the pool too.
 */
import { SQL } from 'bun'
import { DbUnavailableError, takesNoChanges } from './errors.ts'

/** How long a transaction on the old pool may still run. */
export const DRAIN_SECONDS = 15
/** What a statement may take on the way, beyond the server's own `statement_timeout`. */
export const ANSWER_GRACE_MS = 5_000
/** After a busy event loop the timer runs before the answer that is already there was read: it looks once more. */
const SECOND_LOOK_MS = 100
/** While the server takes no changes, new connections are made this often: until the name leads elsewhere, they lead to the same one. */
export const COPY_LOOK_MS = 5_000

export type PoolOptions = { max: number; idleTimeout: number; connectionTimeout: number; maxLifetime?: number }

/** `silent`: no answer came. `no_changes`: the server refuses every change. */
export type WhyReplaced = 'silent' | 'no_changes'

export class ReplaceablePool {
  private current: SQL
  private since = performance.now()
  /** Pools that lead to the same server. */
  private beside: readonly ReplaceablePool[] = []

  constructor(
    private readonly url: string,
    private readonly options: PoolOptions,
    private readonly onReplaced?: (why: WhyReplaced) => void,
  ) {
    this.current = new SQL(url, options)
  }

  get sql(): SQL {
    return this.current
  }

  /** What one of them hears of its server is so for all of them: who only reads would never hear it. */
  static together(...pools: ReplaceablePool[]): void {
    for (const pool of pools) pool.beside = pools.filter((other) => other !== pool)
  }

  /** A connection of `sql` went silent: the next transaction gets a new pool. Once for each pool. */
  replace(sql: SQL, why: WhyReplaced = 'silent'): void {
    if (sql !== this.current) return
    this.current = new SQL(this.url, this.options)
    this.since = performance.now()
    void sql.close({ timeout: DRAIN_SECONDS }).catch(() => {})
    this.onReplaced?.(why)
  }

  /** The server behind `sql` takes no changes: this pool and those beside it get new connections, but not again before `COPY_LOOK_MS`. */
  leave(sql: SQL): void {
    if (sql !== this.current) return
    for (const pool of [this, ...this.beside]) if (performance.now() - pool.since >= COPY_LOOK_MS) pool.replace(pool.current, 'no_changes')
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
  } catch (err) {
    if (takesNoChanges(err)) pool.leave(sql)
    throw err
  } finally {
    watch.stop()
  }
}

/** The question of a readiness check. A copy answers it as well, and then the pools leave it. */
export async function askWhetherThere(pool: ReplaceablePool, limitMs: number, name: string): Promise<void> {
  await orSilent(pool, limitMs, name, async (sql, watch) => {
    const [row] = (await watch.ask(sql`select current_setting('transaction_read_only') = 'on' as refuses`)) as [{ refuses: boolean }]
    if (row.refuses) pool.leave(sql)
  })
}
