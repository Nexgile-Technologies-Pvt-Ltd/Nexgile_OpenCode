/**
 * Runs that only wait leave the memory (#1479). A mark in the database says that no program holds such a run. Each program looks once a second
 * for those whose signal came or whose time is over; the first one that finds a run lets it go on from its history, as after a restart. So a
 * case that waits for weeks costs its rows in the database, and a program that starts takes in only what is at work.
 *
 * The library has a paid part for this. The engine does not use it: the mark, the look and the way back are its own.
 */
import type { Clock } from '../contracts/index.ts'
import type { EngineTables } from './tables.ts'

/** So many are put aside with one statement. */
const AT_ONCE = 200

/** What the runs in the memory of this program have to do with it. */
export interface AsideRuns {
  /** Those that have only waited for a while. From here on none of them moves, until `leave` or `goOn` was called for it. */
  hold(atMost: number): string[]
  /** Nothing of them stays in the memory. */
  leave(runIds: string[]): void
  /** They stay here. */
  goOn(runIds: string[]): void
  /** Gives the runs of this holder, who does not live, to the workers that do. */
  takeUp(holder: string): Promise<void>
}

export class Aside {
  private timer: ReturnType<typeof setTimeout> | undefined
  private round: Promise<void> = Promise.resolve()
  private stopped = false
  private claims = 0

  constructor(
    private readonly tables: EngineTables,
    private readonly runs: AsideRuns,
    /** `atOnce`: with so many at the most this program goes on at one look: ten thousand that end at midnight do not come all at once. */
    private readonly me: { workerId: string; clock: Clock; lookEveryMs: number; atOnce(): number },
    private readonly onError: (err: unknown) => void,
  ) {}

  start(): void {
    this.plan()
  }

  /** Looks at once: somebody has set the clock. */
  lookNow(): void {
    if (this.stopped) return
    clearTimeout(this.timer)
    this.round = this.round.then(() => this.turn())
  }

  /** A signal came for a run that was put aside. */
  async wake(runId: string): Promise<void> {
    await this.goOnWith((holder) => this.tables.claimAside(holder, { runId }))
  }

  async stop(): Promise<void> {
    this.stopped = true
    clearTimeout(this.timer)
    await this.round
  }

  private plan(): void {
    if (this.stopped) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.round = this.turn()
    }, this.me.lookEveryMs)
  }

  private async turn(): Promise<void> {
    try {
      await this.putAside()
      await this.goOnWith((holder) => this.tables.claimAside(holder, { until: this.me.clock.now(), atMost: this.me.atOnce() }))
    } catch (err) {
      this.onError(err)
    } finally {
      this.plan()
    }
  }

  private async putAside(): Promise<void> {
    while (!this.stopped) {
      const held = this.runs.hold(AT_ONCE)
      if (held.length === 0) return
      let aside: string[] = []
      try {
        aside = await this.tables.putAside(this.me.workerId, held)
      } finally {
        const left = new Set(aside)
        this.runs.goOn(held.filter((runId) => !left.has(runId)))
      }
      this.runs.leave(aside)
    }
  }

  /**
   * The runs get a holder that nobody else is and that does not live, and then their place among the work. Should this program stop in between,
   * the others find a holder that is gone, and take its runs.
   */
  private async goOnWith(claim: (holder: string) => Promise<number>): Promise<void> {
    const holder = `${this.me.workerId}/again-${++this.claims}`
    if ((await claim(holder)) > 0) await this.runs.takeUp(holder)
  }
}
