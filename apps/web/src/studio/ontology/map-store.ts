/**
 * The list of the review (ONT-6): the entries that the filters leave, page by page, and which one comes next. A decision changes its row at
 * once, so the person goes on without waiting for the list; the numbers beside the filters follow with the next read.
 */
import type { StudioMapItem, StudioMapKey, StudioMapList, StudioMapState } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'
import { askFor, keyText, NO_FILTERS, sameKey, type MapFilters, type MapState } from './place'

export interface MapSnapshot {
  /** What the service said last about the whole list. Its own `entries` are the first page only. */
  about: Omit<StudioMapList, 'entries' | 'next'> | null
  entries: readonly StudioMapItem[]
  next: string | null
  filters: MapFilters
  error: unknown
  reading: boolean
}

const PAGE = 50
/** So many entries are read again after a new version; the others come with a press. */
const MOST_AGAIN = 300
/** Fewer than this many below the last decision: the next page is read before it is needed. */
const SOON = 10

const WAITS: readonly StudioMapState[] = ['draft', 'tested', 'outdated']
/** Whether an entry waits for a decision. */
export const waits = ({ state }: Pick<StudioMapItem, 'state'>): boolean => WAITS.includes(state)
const inState = (item: StudioMapItem, state: MapState): boolean => state === 'all' || (state === 'open' ? waits(item) : item.state === state)

export class MapStore {
  private snapshot: MapSnapshot = { about: null, entries: [], next: null, filters: NO_FILTERS, error: null, reading: true }
  private readonly listeners = new Set<() => void>()
  /** Counts the reads, so that an answer for old filters that comes late changes nothing. */
  private turn = 0
  private adding: Promise<void> | null = null
  /** The entries that the person decided about or left for later, so that "the next one" is never one of them. */
  private readonly passed = new Set<string>()

  constructor(private readonly client: StudioClient, private readonly orgId: string, private readonly projectId: string) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): MapSnapshot => this.snapshot

  /** Reads the list with these filters. With the same ones again it keeps what is shown until the answer is there. */
  async read(filters: MapFilters): Promise<void> {
    const isSame = JSON.stringify(filters) === JSON.stringify(this.snapshot.filters)
    if (!isSame) this.passed.clear()
    const turn = ++this.turn
    this.adding = null
    this.set({ ...this.snapshot, filters, reading: true })
    const wanted = isSame ? Math.min(this.snapshot.entries.length, MOST_AGAIN) : 0
    try {
      const entries: StudioMapItem[] = []
      let list: StudioMapList
      do {
        list = await this.page(filters, entries.length > 0 ? list!.next : null, wanted > PAGE ? 100 : PAGE)
        if (turn !== this.turn) return
        entries.push(...list.entries)
      } while (list.next !== null && entries.length < wanted)
      const { entries: _entries, next, ...about } = list
      this.set({ about, entries, next, filters, error: null, reading: false })
    } catch (error) {
      if (turn === this.turn) this.set({ ...this.snapshot, error, reading: false })
    }
  }

  /** The next page behind what is shown. */
  more(): Promise<void> {
    const { next, filters } = this.snapshot
    if (this.adding) return this.adding
    if (next === null || this.snapshot.reading) return Promise.resolve()
    const turn = this.turn
    const adding = (async () => {
      try {
        const list = await this.page(filters, next)
        if (turn !== this.turn) return
        const shown = new Set(this.snapshot.entries.map(keyText))
        this.set({ ...this.snapshot, entries: [...this.snapshot.entries, ...list.entries.filter((item) => !shown.has(keyText(item)))], next: list.next, error: null })
      } catch (error) {
        if (turn === this.turn) this.set({ ...this.snapshot, error })
      } finally {
        if (turn === this.turn) this.adding = null
      }
    })()
    this.adding = adding
    return adding
  }

  /** The entry to look at after this one: the one behind it, or else the first that the person has not decided about yet. Null: that was all. */
  async nextAfter(key: StudioMapKey): Promise<StudioMapKey | null> {
    this.passed.add(keyText(key))
    const waiting = (items: readonly StudioMapItem[]) => items.find((item) => waits(item) && !this.passed.has(keyText(item)))
    for (;;) {
      const { entries, next, error } = this.snapshot
      const found = waiting(entries.slice(entries.findIndex((item) => sameKey(item, key)) + 1)) ?? (next === null || error !== null ? waiting(entries) : undefined)
      if (found) return { kind: found.kind, id: found.id }
      if (next === null || error !== null) return null
      await this.more()
      if (this.snapshot.next === next && this.snapshot.error === null) return null
    }
  }

  /** What an entry says now, after a decision of this person. */
  changed(item: StudioMapItem): void {
    const { about, entries, next, filters } = this.snapshot
    const index = entries.findIndex((one) => sameKey(one, item))
    // One that these filters do not show, such as an entry that was just brought back: only the service knows the numbers now
    if (index < 0 || !about) return void this.read(filters)
    const before = entries[index]!
    const stays = inState(item, filters.state)
    const states = { ...about.states }
    if (before.state !== item.state) {
      states[before.state] = Math.max(0, states[before.state] - 1)
      states[item.state] += 1
    }
    this.set({ ...this.snapshot, about: { ...about, states, total: about.total - (stays ? 0 : 1) }, entries: entries.flatMap((one, at) => (at !== index ? [one] : stays ? [item] : [])) })
    if (next !== null && entries.length - index <= SOON) void this.more()
  }

  private page(filters: MapFilters, after: string | null, limit = PAGE): Promise<StudioMapList> {
    return this.client.call('studio.map.list', { params: { orgId: this.orgId, projectId: this.projectId }, query: { ...askFor(filters), limit, ...(after !== null && { after }) } })
  }

  private set(next: MapSnapshot): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
