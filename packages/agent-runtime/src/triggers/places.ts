/**
 * How many runs a whole Runtime works on at a time (RDY-8, docs/agents/hosted-runtime.md#limits). A Runtime that somebody runs for others has such a limit, every other one has none.
 *
 * A run takes a place when the engine gets it, and has it while it is at work: not while it only waits for a person, for a time or for an event. What comes when no place is free waits in the database, as a
 * run that waits for the limit of its start does, and begins in its turn. So nothing is lost when the program stops, and nothing that is at work is stopped: a run that goes on after a wait goes on, also
 * when all places are taken.
 *
 * This holds for one program. Several programs of a Runtime would each count what they see, and could let in a few more together.
 */
import { MostOfHour } from './most-of-hour.ts'

/** What was counted holds for so long. Whoever comes later waits for the next round, which counts anew. */
const HOLDS_MS = 1_000

export interface PlacesUse {
  now: number
  /** Of the last hour. */
  most: number
  /** How many wait for a place. */
  waiting: number
}

export interface PlacesOptions {
  most: number
  /** Runs of these areas need no place and take none. */
  without: readonly string[]
  /** How many are at work, by the database. */
  count(): Promise<number>
}

export class RunPlaces {
  private counted = 0
  /** Of the counter of the machine: this is about its load, and not about the time of the runs. */
  private countedAt = Number.NEGATIVE_INFINITY
  /** Those that this program gave since then. Null: they are on their way, and the database may not say so yet. */
  private readonly given = new Map<string, number | null>()
  private readonly hour = new MostOfHour()
  /** So many may begin and wait for a place, as the last round of the keeper has seen it. */
  waiting = 0

  constructor(private readonly options: PlacesOptions) {}

  get most(): number {
    return this.options.most
  }
  get without(): readonly string[] {
    return this.options.without
  }

  needsNone(areaId: string): boolean {
    return this.options.without.includes(areaId)
  }

  /** A place for this run, now. False: there is none, or nobody knows. Then it waits for the next round. */
  take(runId: string): boolean {
    if (performance.now() - this.countedAt > HOLDS_MS || this.atWork >= this.options.most) return false
    this.given.set(runId, null)
    this.saw()
    return true
  }

  /** The engine has the run, and the database says so from now on. */
  hasBegun(runId: string): void {
    if (this.given.has(runId)) this.given.set(runId, performance.now())
  }

  /** It did not begin after all. */
  giveBack(runId: string): void {
    this.given.delete(runId)
  }

  /** Counts anew: how many are free now. */
  async free(): Promise<number> {
    const began = performance.now()
    this.counted = await this.options.count()
    this.countedAt = began
    // whoever began before the look is in the number
    for (const [runId, since] of this.given) if (since !== null && since < began) this.given.delete(runId)
    this.saw()
    return Math.max(0, this.options.most - this.atWork)
  }

  async used(): Promise<PlacesUse> {
    await this.free()
    return { now: this.atWork, most: this.hour.most, waiting: this.waiting }
  }

  private get atWork(): number {
    return this.counted + this.given.size
  }

  private saw(): void {
    this.hour.saw(this.atWork)
  }
}
