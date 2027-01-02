import type { Clock } from '../contracts/index.ts'

/** After this time an area is looked at, whatever the question says. With many areas it is longer, so that no more than one in a second is due. */
const ALL_EVERY_MS = 60_000
const EACH_MS = 1_000
/** Loops of several areas that wake at the same moment are answered with one question. */
const GATHER_MS = 20

export interface WhereWaitsParts {
  clock: Pick<Clock, 'now'>
  /** One question to the database: in which of these areas something waits now. It may name one too many, and never one too few. */
  ask(areas: readonly string[]): Promise<readonly string[]>
}

/**
 * Where there is something to do. What works in the background for all areas asks this first, and then works in those areas alone: when nobody does anything, a
 * Runtime with 300 areas asks its database no more than one with a single area.
 *
 * From time to time each area is looked at without a question. So nothing stays undone for ever that no list says, such as a setting that somebody has changed
 * at another program.
 */
export class WhereWaits {
  /** When an area was looked at for the last time. */
  private readonly looked = new Map<string, number>()
  private line = new Map<string, PromiseWithResolvers<boolean>>()
  private isAnswering = false

  constructor(private readonly parts: WhereWaitsParts) {}

  /** Something has changed that the lists do not say: the next look is at this area, or at all of them. */
  lookAgain(areaId?: string): void {
    for (const id of areaId === undefined ? [...this.looked.keys()] : [areaId]) this.looked.set(id, -Infinity)
  }

  /** Those of the areas in which to look now. `knows`: whoever asks knows already that there is something to do. */
  async among(areas: readonly string[], knows: (areaId: string) => boolean = () => false): Promise<string[]> {
    // one that was turned off and comes back is new
    const here = new Set(areas)
    for (const id of this.looked.keys()) if (!here.has(id)) this.looked.delete(id)
    const late = new Set(areas.filter((id, at) => this.isLate(id, areas.length, at) || knows(id)))
    const others = areas.filter((id) => !late.has(id))
    const waits = new Set(others.length > 0 ? await this.ask(others) : [])
    return areas.filter((id) => late.has(id) || waits.has(id))
  }

  /** The same for work that has a loop for each area. Whoever asks at the same moment is answered together. */
  async isIn(areaId: string): Promise<boolean> {
    if (this.isLate(areaId, this.looked.size + 1, this.looked.size)) return true
    const asked = this.line.get(areaId)
    if (asked) return asked.promise
    const mine = Promise.withResolvers<boolean>()
    this.line.set(areaId, mine)
    if (!this.isAnswering) void this.answer()
    return mine.promise
  }

  private async answer(): Promise<void> {
    this.isAnswering = true
    while (this.line.size > 0) {
      if (this.looked.size > 1) await Bun.sleep(GATHER_MS)
      // whoever comes from now on is answered by the next question: what was written before they asked is seen by it
      const line = this.line
      this.line = new Map()
      const waits = new Set(await this.ask([...line.keys()]))
      for (const [areaId, { resolve }] of line) resolve(waits.has(areaId))
    }
    this.isAnswering = false
  }

  /** An area that is new here is looked at once, and after that they take turns, so that not all of them are due at the same moment. */
  private isLate(areaId: string, count: number, place: number): boolean {
    const now = this.parts.clock.now().getTime()
    const everyMs = Math.max(ALL_EVERY_MS, count * EACH_MS)
    const last = this.looked.get(areaId)
    if (last !== undefined && last <= now && now - last < everyMs) return false
    this.looked.set(areaId, last === undefined ? now - Math.floor((everyMs * (place % count)) / count) : now)
    return true
  }

  /** Nobody knows where something waits: then it is looked everywhere, and what is wrong is said there. */
  private async ask(areas: readonly string[]): Promise<readonly string[]> {
    try {
      return await this.parts.ask(areas)
    } catch {
      return areas
    }
  }
}
