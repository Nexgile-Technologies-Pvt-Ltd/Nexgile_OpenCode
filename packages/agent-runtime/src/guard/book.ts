/**
 * Writes down each call of a program that asks (GRD-6), without any text of it, before the program gets its answer. Calls that come at the same moment are
 * written together, so many a second cost a few transactions. What was answered is in the book once, also when the program is killed right after.
 */
import { dayOf } from '../ledger/window.ts'
import { addGuardCalls, type GuardCallRow, type Store } from '../store/index.ts'
import { stepOfTime } from './times.ts'

type Entry = Omit<GuardCallRow, 'id' | 'at'>
interface Waiting {
  row: GuardCallRow & { day: string; took: number }
  done(): void
  failed(error: unknown): void
}
const MOST_AT_ONCE = 500

export class GuardBook {
  private readonly waiting = new Map<string, Waiting[]>()
  private readonly writing = new Set<string>()

  constructor(private readonly options: { store: Pick<Store, 'inArea'>; clock: { now(): Date }; timeZoneOf(areaId: string): string }) {}

  /** Resolves when it is written, and rejects when it cannot be: then the program gets no answer. */
  async add(areaId: string, entry: Entry): Promise<string> {
    const at = this.options.clock.now()
    const id = Bun.randomUUIDv7('hex', at)
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    const row = { ...entry, id, at, day: dayOf(at, this.options.timeZoneOf(areaId)), took: stepOfTime(entry.tookMs) }
    const others = this.waiting.get(areaId)
    if (others) others.push({ row, done: resolve, failed: reject })
    else this.waiting.set(areaId, [{ row, done: resolve, failed: reject }])
    void this.write(areaId)
    await promise
    return id
  }

  /** One transaction after the other for an area. What comes meanwhile waits for the next one, and goes with it. */
  private async write(areaId: string): Promise<void> {
    if (this.writing.has(areaId)) return
    this.writing.add(areaId)
    try {
      for (let next = this.take(areaId); next.length > 0; next = this.take(areaId)) {
        try {
          await this.options.store.inArea(areaId, (tx) => addGuardCalls(tx, next.map(({ row }) => row)), 'guard.calls')
          for (const { done } of next) done()
        } catch (error) {
          for (const { failed } of next) failed(error)
        }
      }
    } finally {
      this.writing.delete(areaId)
    }
  }

  private take(areaId: string): Waiting[] {
    const all = this.waiting.get(areaId) ?? []
    const next = all.splice(0, MOST_AT_ONCE)
    if (all.length === 0) this.waiting.delete(areaId)
    return next
  }
}
