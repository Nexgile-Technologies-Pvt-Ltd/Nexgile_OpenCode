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
 */
const KEEPS_PLANS = /^(?:(?:authz|route)\.)?specs\./

/** A third of what a statement may take. No statement of the large product took that long, also with forty people at once (WLK-4). */
const FAR_TOO_LONG_MS = 5_000
/** Three rounds of autovacuum. */
const ANEW_MS = 3 * 60_000
/** Not again sooner: where a database is slow for another reason, planning would make it slower. */
const REST_MS = 15 * 60_000

export type PlanMode = 'auto' | 'force_generic_plan' | 'force_custom_plan'

export class KeptPlans {
  #anewUntil = Number.NEGATIVE_INFINITY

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
}
