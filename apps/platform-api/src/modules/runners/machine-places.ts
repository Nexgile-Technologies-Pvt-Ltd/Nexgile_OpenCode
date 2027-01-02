/**
 * LST-7 (#2305): places for the steps of the reconciler that wait for a machine of an organisation. Such a step holds a database connection and the row of its workspace
 * until the machine did what it was asked, and how long that takes is in the hands of whoever runs the machine. So there are a few places for all of them, fewer for one
 * organisation, and one for a machine that kept somebody waiting for nothing lately. Whoever waits for a place holds nothing meanwhile.
 */
import type { MachineOf } from './machines.ts'

/** Less than the places for jobs of one copy (PLATFORM_JOBS_CONCURRENCY) and a third of its connections. */
export const PLACES_OF_ALL = 6
export const PLACES_OF_ONE = 4

interface Waiting {
  of: MachineOf
  most: number
  enters(): void
}

export class MachinePlaces {
  private readonly taken = new Set<MachineOf>()
  private readonly waiting = new Set<Waiting>()

  /** Ends the turn with the answer; null: there was no place within `waitMs`. `isDoubtful`: one place for that machine. */
  async take(machine: MachineOf, isDoubtful: boolean, waitMs: number): Promise<(() => void) | null> {
    const of = { ...machine }
    const leave = () => {
      this.taken.delete(of)
      for (const next of this.waiting) if (this.hasRoom(next)) next.enters()
    }
    const mine: Waiting = { of, most: isDoubtful ? 1 : PLACES_OF_ONE, enters: () => {} }
    // whoever of the organisation waits already goes first
    if (this.hasRoom(mine) && ![...this.waiting].some((other) => other.of.orgId === of.orgId)) {
      this.taken.add(of)
      return leave
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(mine)
        resolve(null)
      }, waitMs)
      mine.enters = () => {
        clearTimeout(timer)
        this.waiting.delete(mine)
        this.taken.add(of)
        resolve(leave)
      }
      this.waiting.add(mine)
    })
  }

  get size(): number {
    return this.taken.size
  }

  private hasRoom({ of, most }: Waiting): boolean {
    const now = [...this.taken]
    return now.length < PLACES_OF_ALL && now.filter((t) => t.orgId === of.orgId).length < PLACES_OF_ONE && now.filter((t) => t.machineId === of.machineId).length < most
  }
}
