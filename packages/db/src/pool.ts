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
 *
 * It also keeps as few connections open as work at the same time. Bun hands out the connections of a pool in turn, so all of
 * them stay open with a request every few seconds, and each one learns every query: PostgreSQL keeps the queries of a
 * connection ready, with their plans, up to 270 MB for each connection of platform-api. So this pool is made of pools with one
 * connection, and the first one that is free works. The ones that nobody needs end after `idleTimeout` and give their memory back.
 * Each one lives for another time (`lifetimeOf`), so that not all of them have to learn every query again at the same moment.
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

/**
 * What every connection of ours says when it opens. The server, the database or the login may have another setting: an administrator gives it the time zone of
 * the company, or a stricter order of transactions. A date that is compared with a moment would then begin at another hour, and bytes would come in a form that
 * Bun does not read.
 */
export const OWN_SETTINGS = {
  TimeZone: 'UTC', DateStyle: 'ISO, YMD', IntervalStyle: 'postgres', bytea_output: 'hex', extra_float_digits: 1, standard_conforming_strings: 'on',
  default_transaction_isolation: 'read committed',
} as const

export type PoolOptions = { max: number; idleTimeout: number; connectionTimeout: number; maxLifetime?: number; connection?: Record<string, string | number> }

/** `silent`: no answer came. `no_changes`: the server refuses every change. */
export type WhyReplaced = 'silent' | 'no_changes'

/**
 * How long a connection may live, in seconds: between half of `most` and all of it. In a crowd all of them open within seconds. If they also
 * ended together, an instance would be slow for two minutes after each half hour, while twenty new ones learn some 900 queries each (WLK-4).
 */
export const lifetimeOf = (most: number, random: () => number = Math.random): number => Math.ceil(most * (0.5 + random() / 2))

/** One connection, and how many work with it: more than one only where more work than the pool has connections. */
interface Lane {
  sql: SQL
  users: number
}

export class ReplaceablePool {
  private lanes: Lane[] = []
  private isClosed = false
  private since = performance.now()
  /** Pools that lead to the same server. */
  private beside: readonly ReplaceablePool[] = []

  constructor(
    private readonly url: string,
    private readonly options: PoolOptions,
    private readonly onReplaced?: (why: WhyReplaced) => void,
  ) {}

  /** The first connection that is free, or the one with the least to do. `giveBack` it when the work has ended. */
  take(): { sql: SQL; giveBack(): void } {
    if (this.isClosed) throw new DbUnavailableError('connection', 'The connections to the database are closed')
    let lane = this.lanes.find((one) => one.users === 0)
    if (!lane && this.lanes.length < this.options.max) {
      const { maxLifetime } = this.options
      lane = { sql: new SQL(this.url, { ...this.options, max: 1, ...(maxLifetime === undefined ? {} : { maxLifetime: lifetimeOf(maxLifetime) }) }), users: 0 }
      this.lanes.push(lane)
    }
    const taken = lane ?? this.lanes.reduce((least, one) => (one.users < least.users ? one : least))
    taken.users++
    let isBack = false
    return {
      sql: taken.sql,
      giveBack: () => {
        if (!isBack) taken.users--
        isBack = true
      },
    }
  }

  /** What one of them hears of its server is so for all of them: who only reads would never hear it. */
  static together(...pools: ReplaceablePool[]): void {
    for (const pool of pools) pool.beside = pools.filter((other) => other !== pool)
  }

  /** The connection of `sql` went silent: the next transactions get new ones, all of them. Once for all that went silent together. */
  replace(sql: SQL): void {
    if (this.has(sql)) this.renew('silent')
  }

  /** The server behind `sql` takes no changes: this pool and those beside it get new connections, but not again before `COPY_LOOK_MS`. */
  leave(sql: SQL): void {
    if (!this.has(sql)) return
    for (const pool of [this, ...this.beside]) if (performance.now() - pool.since >= COPY_LOOK_MS) pool.renew('no_changes')
  }

  async close(timeout: number): Promise<void> {
    this.isClosed = true
    await Promise.all(this.lanes.map((one) => one.sql.close({ timeout })))
  }

  private has(sql: SQL): boolean {
    return this.lanes.some((one) => one.sql === sql)
  }

  private renew(why: WhyReplaced): void {
    const before = this.lanes
    this.lanes = []
    this.since = performance.now()
    for (const one of before) void one.sql.close({ timeout: DRAIN_SECONDS }).catch(() => {})
    this.onReplaced?.(why)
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
  const { sql, giveBack } = pool.take()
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
    giveBack()
  }
}

/** The question of a readiness check. A copy answers it as well, and then the pools leave it. */
export async function askWhetherThere(pool: ReplaceablePool, limitMs: number, name: string): Promise<void> {
  await orSilent(pool, limitMs, name, async (sql, watch) => {
    const [row] = (await watch.ask(sql`select current_setting('transaction_read_only') = 'on' as refuses`)) as [{ refuses: boolean }]
    if (row.refuses) pool.leave(sql)
  })
}
