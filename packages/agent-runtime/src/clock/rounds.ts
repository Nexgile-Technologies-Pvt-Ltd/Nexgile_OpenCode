import type { Clock } from '../contracts/index.ts'
import { Ones } from './ones.ts'
import { pause } from './pause.ts'

/** What works in the background for all areas: it looks at each of them from time to time, and at once at the one in which something is new. */
export class AreaRounds {
  /** Where something is new. Null: anywhere. */
  private due: Set<string> | null = null
  private bell = Promise.withResolvers<void>()

  /** Look now: in this area, or in all of them. */
  ring(areaId?: string): void {
    if (areaId === undefined) this.due = null
    else this.due?.add(areaId)
    this.bell.resolve()
  }

  /** Goes on until the signal ends it, and waits then for what is under way. An area in which much is to do does not keep the others waiting. */
  async run({ clock, everyMs, areas, where }: { clock: Clock; everyMs: number; areas: () => readonly string[]; /** Says in which of them something waits. Left out: each of them is looked at every time. */ where?: { among(areas: readonly string[]): Promise<string[]> } }, work: (areaId: string) => Promise<void>, signal: AbortSignal): Promise<void> {
    const works = new Ones(signal)
    const wait = () => {
      const stop = new AbortController()
      const one = { isOver: false, stop, end: pause(clock, everyMs, AbortSignal.any([signal, stop.signal])).catch(() => {}).then(() => void (one.isOver = true)) }
      return one
    }
    this.due = null
    for (let next = wait(); !signal.aborted; ) {
      const due = next.isOver ? null : this.due
      this.due = new Set()
      this.bell = Promise.withResolvers()
      if (due === null) {
        // whoever writes all the time in one area does not put off the look at the others
        next.stop.abort()
        next = wait()
      }
      for (const areaId of due !== null ? areas().filter((id) => due.has(id)) : where ? await where.among(areas()) : areas()) void works.run(areaId, () => work(areaId))
      await Promise.race([this.bell.promise, next.end])
    }
    await works.all()
  }
}
