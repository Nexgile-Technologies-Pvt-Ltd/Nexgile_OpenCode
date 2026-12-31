/**
 * Which plans PostgreSQL uses for the statements of a transaction (`plan_cache_mode`).
 *
 * By itself PostgreSQL plans a statement anew for the values of its first five runs on a connection. With row policies that takes longer
 * than the answer, and the 900 statements behind the pages of Specs on 20 connections that live for half an hour are never past it: with
 * forty people at work the database planned for longer than it answered (WLK-4). So a transaction of Specs keeps the first plan of each.
 *
 * A kept plan can be a bad one: made while a table had a few rows, it reads that table through for each row of another, and it stays when
 * thousands were written, until autovacuum has counted them (a minute, when nothing holds it up). One such answer took 12 s in place of 0.04 s. So
 * when a statement takes that long, each one is planned for what is there now, for as long as autovacuum may need: PostgreSQL throws away
 * a kept plan when a table of it was counted again.
 *
 * And some are bad ones for good: a plan that is made for nobody's values counts on one row where a project has thousands, and then
 * reads all of its documents for each of its designs (1.7 s in place of 0.02 s, for a question that every page of a project asks). So when a
 * statement answers late twice, its next run is planned for its values. If that is much faster, this statement alone is planned anew from there on.
 * The first run on a connection says nothing: it also plans, and reads what PostgreSQL knows of the tables, which takes 0.2 s after a start.
 */
const KEEPS_PLANS = /^(?:(?:authz|route)\.)?specs\./

/** A third of what a statement may take. No statement of the large product took that long, also with forty people at once (WLK-4). */
const FAR_TOO_LONG_MS = 5_000
/** Three rounds of autovacuum. */
const ANEW_MS = 3 * 60_000
/** Not again sooner: where a database is slow for another reason, planning would make it slower. */
const REST_MS = 15 * 60_000

/** Planning takes a tenth of it: a statement that answers sooner has nothing to win. */
const LATE_MS = 100
/** So many times as fast, planning and all: then the plan was the reason, and not a database that is busy. */
const FASTER = 3
/** Then the kept plan is tried again: the project that was large may be gone. */
const ANEW_ONE_MS = 60 * 60_000

/** Connections whose statements are remembered: more than the pools of a process have. The oldest one is forgotten first. */
const CONNECTIONS = 200

/** A statement whose kept plan answered late: `once`, or twice (`tried`: its next run says whether planning helps; `anew`: it does; `left`: it does not). */
type Late = { is: 'once'; keptMs: number } | { is: 'tried'; keptMs: number } | { is: 'anew' | 'left'; until: number }

/** A run of a statement that ended: how long it took by itself, whether it was planned for its values, and the connection it ran on. */
export interface StatementRun {
  ms: number
  wasAnew: boolean
  connection: number | undefined
}

export type PlanMode = 'auto' | 'force_generic_plan' | 'force_custom_plan'

export class KeptPlans {
  #anewUntil = Number.NEGATIVE_INFINITY
  /** By the text of the statement in the code, which is one object for all of its runs. */
  readonly #late = new WeakMap<object, Late>()
  /** What each connection has run. */
  readonly #connections = new Map<number, WeakSet<object>>()

  constructor(private readonly now: () => number = () => performance.now()) {}

  keeps(name: string): boolean {
    return KEEPS_PLANS.test(name)
  }

  modeOf(name: string): PlanMode {
    if (!this.keeps(name)) return 'auto'
    return this.now() < this.#anewUntil ? 'force_custom_plan' : 'force_generic_plan'
  }

  /** Told how long a statement with a kept plan took. True: from here on they are planned anew, in this transaction too. */
  took(ms: number): boolean {
    if (ms < FAR_TOO_LONG_MS || this.now() < this.#anewUntil + REST_MS) return false
    this.#anewUntil = this.now() + ANEW_MS
    return true
  }

  /** Whether this statement is planned for its values, where the others keep their plans. */
  isAnew(statement: object): boolean {
    const late = this.#late.get(statement)
    return late !== undefined && (late.is === 'tried' || (late.is === 'anew' && this.now() < late.until))
  }

  /** Told of each run that ended well. A time: how long it had taken with its kept plan, and it is planned anew from here on. */
  answered(statement: object, { ms, wasAnew, connection }: StatementRun): number | null {
    if (connection === undefined || this.#isFirst(statement, connection)) return null
    const late = this.#late.get(statement)
    if (wasAnew) {
      if (late?.is !== 'tried') return null
      const helps = ms * FASTER <= late.keptMs
      this.#late.set(statement, helps ? { is: 'anew', until: this.now() + ANEW_ONE_MS } : { is: 'left', until: this.now() + REST_MS })
      return helps ? late.keptMs : null
    }
    // others that began with the kept plan end after it was said
    if (late !== undefined && (late.is === 'tried' || (late.is !== 'once' && this.now() < late.until))) return null
    if (ms < LATE_MS) this.#late.delete(statement)
    else this.#late.set(statement, late?.is === 'once' ? { is: 'tried', keptMs: Math.min(late.keptMs, ms) } : { is: 'once', keptMs: ms })
    return null
  }

  #isFirst(statement: object, connection: number): boolean {
    let ran = this.#connections.get(connection)
    if (ran === undefined) {
      if (this.#connections.size >= CONNECTIONS) this.#connections.delete(this.#connections.keys().next().value!)
      this.#connections.set(connection, (ran = new WeakSet()))
    }
    if (ran.has(statement)) return false
    ran.add(statement)
    return true
  }
}
