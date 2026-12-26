/**
 * Which workers live. A worker counts its beat up in the database; the others look at the number, not at a time, so that a
 * wrong clock on one machine makes nobody dead. A worker whose number stood still for `deadAfterMs` is gone, and one of the
 * others takes its runs. If it lives after all, it writes nothing more for these runs: the library checks the owner of a
 * run at each write.
 */
import type { EngineTables } from './tables.ts'

export class Workers {
  private readonly seen = new Map<string, { beat: string | null; since: number }>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private stopped = false
  private lookedAfter = performance.now()
  private beatAt = -Infinity
  private round: Promise<void> = Promise.resolve()
  /** The look at the others that is not over yet. The next beat does not wait for it: with thousands of runs it can take longer than others wait. */
  private looking: Promise<void> | undefined

  constructor(
    private readonly tables: EngineTables,
    private readonly me: { id: string; codeVersion: string; keys: readonly string[]; programs(): string[] },
    private readonly every: { beatMs: number; deadMs: number },
    /** Takes the runs of a worker that is gone. */
    private readonly takeOver: (workerId: string) => Promise<void>,
    /** Looks after the runs of this worker itself. */
    private readonly lookAfter: () => Promise<void>,
    private readonly onError: (err: unknown) => void,
  ) {}

  async start(): Promise<void> {
    await this.beat()
    this.plan()
  }

  /** True while the others take this worker for one that lives. */
  get lives(): boolean {
    return performance.now() - this.beatAt < this.every.deadMs
  }

  private async beat(): Promise<void> {
    const at = performance.now()
    await this.tables.beat({ id: this.me.id, codeVersion: this.me.codeVersion, keys: this.me.keys, programs: this.me.programs() })
    this.beatAt = at
  }

  private plan(): void {
    if (this.stopped) return
    this.timer = setTimeout(() => {
      this.round = this.turn().finally(() => this.plan())
    }, this.every.beatMs)
  }

  private async turn(): Promise<void> {
    try {
      await this.beat()
    } catch (err) {
      this.isAway(err)
      return
    }
    this.looking ??= this.lookAround()
      .catch((err: unknown) => this.isAway(err))
      .finally(() => {
        this.looking = undefined
      })
  }

  private async lookAround(): Promise<void> {
    await this.look()
    if (performance.now() - this.lookedAfter > this.every.deadMs) {
      this.lookedAfter = performance.now()
      await this.lookAfter()
    }
  }

  /** Nobody can be seen while the database is away, so nobody is dead: count from the beginning once it is back. */
  private isAway(err: unknown): void {
    this.seen.clear()
    this.onError(err)
  }

  private async look(): Promise<void> {
    const now = performance.now()
    const there = await this.tables.workers()
    const ids = new Set(there.map((w) => w.id))
    for (const id of this.seen.keys()) if (!ids.has(id)) this.seen.delete(id)
    for (const { id, beat } of there) {
      if (id === this.me.id) continue
      const last = this.seen.get(id)
      if (!last || last.beat !== beat) this.seen.set(id, { beat, since: now })
      else if (now - last.since >= this.every.deadMs) {
        await this.takeOver(id)
        await this.tables.forgetWorker(id, beat)
        this.seen.delete(id)
      }
    }
  }

  /** Stops the beat. The others take the runs at once when `leave` can still tell them. */
  async stop(): Promise<void> {
    this.stopped = true
    clearTimeout(this.timer)
    await this.round
    await this.looking
  }
}
