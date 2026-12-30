/**
 * Work in the background that belongs to a part of an area (RDY-1). A part goes on and off while the program works, so nobody asks once at the
 * start which areas have it: the work of an area begins when its part goes on, and ends when it goes off.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { AreaSettingsNow } from '../area-settings/kinds.ts'
import { errorWords, type Log } from '../log.ts'

export type HearsOfParts = Pick<AreaSettingsNow, 'onChange'>

/** Hears after a part of an area went on or off in this copy of the program. Returns how to stop that. */
export const onParts = (areaSettings: HearsOfParts, hear: (areaId: string) => void): (() => void) =>
  areaSettings.onChange(({ areaId, names }) => void (names.some((name) => name.startsWith('parts.')) && hear(areaId)))

/** After a failure, such as a database that is away. */
const AGAIN_MS = 5_000

/**
 * What the database has to know once a part went on or off. It is done again until it worked: the change itself is made, and nobody would come back
 * to this one before the next start. The same `name` waits for the one before, and only the newest of those that wait is done.
 */
export class AfterParts {
  private readonly working = new Map<string, { next: (() => Promise<unknown>) | null; done: Promise<void> }>()

  constructor(private readonly options: { clock: Pick<Clock, 'waitUntil' | 'now'>; log: Log; signal: AbortSignal }) {}

  do(name: string, work: () => Promise<unknown>): void {
    const before = this.working.get(name)
    if (before) {
      before.next = work
      return
    }
    const one = { next: work as (() => Promise<unknown>) | null, done: Promise.resolve() }
    this.working.set(name, one)
    one.done = this.run(name, one)
  }

  /** When all of it is done, or the program ends. */
  async idle(): Promise<void> {
    while (this.working.size > 0) await Promise.all([...this.working.values()].map(({ done }) => done))
  }

  private async run(name: string, one: { next: (() => Promise<unknown>) | null }): Promise<void> {
    const { clock, log, signal } = this.options
    // the change is told to all who listen first
    await Promise.resolve()
    while (one.next !== null && !signal.aborted) {
      const work = one.next
      one.next = null
      try {
        await work()
      } catch (error) {
        if (signal.aborted) break
        log.warn('part_not_followed', { what: name, ...errorWords(error) })
        one.next ??= work
        await pause(clock, AGAIN_MS, signal).catch(() => {})
      }
    }
    this.working.delete(name)
  }
}

export interface WorkWhereOn {
  start(): void
  /** Ends all of it, and waits for that. */
  stop(): Promise<void>
}

/** `work` goes on until its signal says stop, and does not throw: what goes wrong in one area is no matter of the others. */
export function workWhereOn({ areas, isOn, areaSettings, work }: { areas: ReadonlyArray<{ id: string }>; isOn(areaId: string): boolean; areaSettings: HearsOfParts; work(areaId: string, signal: AbortSignal): Promise<unknown> }): WorkWhereOn {
  const running = new Map<string, AbortController>()
  const all = new Set<Promise<unknown>>()
  const look = (areaId: string): void => {
    const now = running.get(areaId)
    if (isOn(areaId) === (now !== undefined)) return
    if (now) {
      running.delete(areaId)
      now.abort(new Error('This part of the area was turned off.'))
      return
    }
    const stopped = new AbortController()
    running.set(areaId, stopped)
    const working = work(areaId, stopped.signal).finally(() => all.delete(working))
    all.add(working)
  }
  let forget = (): void => {}
  return {
    start() {
      for (const { id } of areas) look(id)
      forget = onParts(areaSettings, look)
    },
    async stop() {
      forget()
      for (const stopped of running.values()) stopped.abort(new Error('This program ends.'))
      running.clear()
      await Promise.all(all)
    },
  }
}
