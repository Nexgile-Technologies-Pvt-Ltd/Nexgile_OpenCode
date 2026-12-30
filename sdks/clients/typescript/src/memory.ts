/** What agents remember about a customer, a person, a case or the area. A program adds to it, finds, changes and deletes. */
import type { MemoryEntry, MemoryFound, MemoryHistory, MemoryPage, MemoryResult, MemoryResults } from './api.ts'
import type { Values, Waiting } from './line.ts'
import type { Area } from './runtime.ts'

/** So many entries go in one request. */
const MOST = 100

/** Whom an entry is about: `{ customer: 'cus-1001' }`, `{ person: 'kim@example.com' }`, `{ case: 'R-1' }` or `{ area: true }`. An area can name others. */
export type Owner = Record<string, string | true>

/** Something worth knowing in the next case, as `memory.put` takes it. */
export interface Remembered {
  owner: Owner
  /** `person`, `preference`, `decision`, `date`, `product`, `process`, `agreement`, `contact`, `problem`, or a kind of the area. */
  kind: string
  text: string
  /** The key that your program has for it. The same key of the same source is the same entry. */
  key: string
  /** Where your program has it from, such as `CRM`. People see it. */
  source: string
  /** Since when it is so. Without it: now. */
  at?: string | Date
  /** Until when it holds. */
  until?: string | Date
}

function about(owner: Owner | undefined): Values {
  const [[kind, value] = [undefined, undefined], ...more] = Object.entries(owner ?? {})
  if (more.length > 0) throw new TypeError("An owner has one name and its value, such as { customer: 'cus-1001' }.")
  return { ownerKind: kind, owner: value === true ? undefined : value }
}

/** `finance.memory`, for an access key of the kind "Program for the memory" (docs/agents/memory.md). */
export class Memory {
  readonly #area: Area

  constructor(area: Area) {
    this.#area = area
  }

  /**
   * Adds an entry. The same `key` of the same `source` is the same entry: sent again it changes nothing, and with another text it has its next version.
   * `is` of the answer says what became of it: `kept`, `changed`, `known`, `waits` for a person, or `refused`, with `why` and a `message`.
   */
  put = async (entry: Remembered, waiting: Waiting = {}): Promise<MemoryResult> => (await this.putAll([entry], waiting))[0]!

  /** Many entries, and what became of each in the same order. When it fails in between, send all of them again: what is there already stays as it is. */
  async putAll(entries: Iterable<Remembered>, waiting: Waiting = {}): Promise<MemoryResult[]> {
    const [all, results] = [[...entries], [] as MemoryResult[]]
    while (results.length < all.length) {
      // each has a key of its own, so the whole request may go twice
      const asked = { ...waiting, body: { entries: all.slice(results.length, results.length + MOST) }, headers: { 'idempotency-key': crypto.randomUUID() } }
      results.push(...(await this.#area.call<MemoryResults>('memory_entries.put', {}, asked)).entries)
    }
    return results
  }

  /** What this key may read, what was written last first: `entries({ owner: { customer: 'cus-1001' }, source: 'CRM' })`. `{ customer: true }` is every customer. */
  async *entries({ owner, ...filters }: { owner?: Owner; kind?: string; source?: string; key?: string; from?: 'programs' | 'agents' } = {}, waiting: Waiting = {}): AsyncGenerator<MemoryEntry> {
    for (let after: string | null | undefined; after !== null; ) {
      const page: MemoryPage = await this.#area.call('memory_entries.list', { ...about(owner), ...filters, after }, waiting)
      yield* page.entries
      after = page.next
    }
  }

  /** The entries that say this, in the same words or in others, the best one first. */
  find = (search: string, { owner, ...filters }: { owner?: Owner; from?: 'programs' | 'agents'; limit?: number } = {}, waiting: Waiting = {}): Promise<MemoryFound> =>
    this.#area.call('memory_entries.find', { search, ...about(owner), ...filters }, waiting)

  /** An entry with all its versions. */
  get = (id: string, waiting: Waiting = {}): Promise<MemoryHistory> => this.#area.call('memory_entries.get', { entry: id }, waiting)

  /** Changes an entry as it was read. `Refused` with the reason `changed` when somebody was faster. */
  change = ({ id, version }: { id: string; version: number }, to: Partial<Pick<Remembered, 'text' | 'kind' | 'at'>>, waiting: Waiting = {}): Promise<MemoryResult> =>
    this.#area.call('memory_entries.change', { entry: id }, { ...waiting, body: { version, ...to } })

  /** Deletes an entry with all its versions. Its key is free again. */
  delete = (id: string, waiting: Waiting = {}): Promise<void> => this.#area.call('memory_entries.delete', { entry: id }, waiting)
}
