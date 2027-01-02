/**
 * The list of the review (ONT-6): the entries that the filters leave, page by page, and which one comes next. A decision changes its row at
 * once, so the person goes on without waiting for the list; the numbers beside the filters follow with the next read.
 */
import type { StudioMapState } from '@nexgile/platform-client'
import type { MapCalls } from './map-calls'
import type { MapEntries, MapEntry, MapItem, MapKey } from './map-entry'
import { keyText, NO_FILTERS, sameKey, type MapFilters, type MapState } from './place'

export interface MapSnapshot<Filters extends MapFilters = MapFilters> {
  /** What the service said last about the whole list. Its own `entries` are the first page only. */
  about: Omit<MapEntries, 'entries' | 'next'> | null
  entries: readonly MapItem[]
  next: string | null
  filters: Filters
  error: unknown
  reading: boolean
}

const PAGE = 50
/** In what steps so many entries are read. */
export const stepOf = (wanted: number): number => (wanted > PAGE ? 100 : PAGE)
/** So many entries are read again after a new version; the others come with a press. */
const MOST_AGAIN = 300
/** Fewer than this many below the last decision: the next page is read before it is needed. */
const SOON = 10

const WAITS: readonly StudioMapState[] = ['draft', 'tested', 'outdated']
/** Whether what it says now is not approved: then it can be approved or rejected. */
export const isUndecided = ({ state }: Pick<MapItem, 'state'>): boolean => WAITS.includes(state)
/** Whether an entry waits for a decision. In the company map somebody can also want an approved one out, or a change waits beside it. */
export const waits = ({ state, leaving, proposed }: Pick<MapItem, 'state' | 'leaving' | 'proposed'>): boolean => isUndecided({ state }) || ((leaving === true || proposed === true) && state === 'approved')
/** How many wait for a decision, over the whole map. */
export const waitingOf = ({ states, leaving = 0, proposed = 0 }: Pick<MapEntries, 'states' | 'leaving' | 'proposed'>): number => states.draft + states.tested + states.outdated + leaving + proposed
/** All of the map: what waits, and the approved ones that do not. */
export const entriesOf = (about: Pick<MapEntries, 'states' | 'leaving' | 'proposed'>): number => waitingOf(about) + about.states.approved - (about.leaving ?? 0) - (about.proposed ?? 0)
/** Nothing is in the way of an approval by this person. */
export const canApprove = ({ state, blocks, digest }: Pick<MapEntry, 'state' | 'blocks' | 'digest'>): boolean => WAITS.includes(state) && blocks.length === 0 && digest !== null
const inState = (item: MapItem, state: MapState): boolean => state === 'all' || (state === 'open' ? waits(item) : item.state === state)

/** `Filters`: what this map can be asked for. The company map has more than that of a project. */
export class MapStore<Filters extends MapFilters = MapFilters> {
  private snapshot: MapSnapshot<Filters>
  private readonly listeners = new Set<() => void>()
  /** Counts the reads, so that an answer for old filters that comes late changes nothing. */
  private turn = 0
  private adding: Promise<void> | null = null
  /** The last read of the list. It never fails: `error` says why there is none. */
  private last: Promise<void> = Promise.resolve()
  /** What is shown is still from other filters than the ones that the person has chosen. */
  private isOfOthers = false
  /** The entries that the person decided about or left for later, so that "the next one" is never one of them. */
  private readonly passed = new Set<string>()

  /** `atFirst`: so many entries are read at first, because the person comes back to them. */
  constructor(private readonly calls: Pick<MapCalls<Filters>, 'list'>, private atFirst = 0, none = NO_FILTERS as Filters) {
    this.snapshot = { about: null, entries: [], next: null, filters: none, error: null, reading: true }
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): MapSnapshot<Filters> => this.snapshot

  /** Reads the list with these filters. With the same ones again it keeps what is shown until the answer is there. */
  read(filters: Filters): Promise<void> {
    return this.last = this.readAll(filters)
  }

  private async readAll(filters: Filters): Promise<void> {
    const isSame = JSON.stringify(filters) === JSON.stringify(this.snapshot.filters)
    if (!isSame) {
      this.passed.clear()
      this.isOfOthers = true
    }
    const turn = ++this.turn
    this.adding = null
    this.set({ ...this.snapshot, filters, reading: true })
    const wanted = Math.max(this.atFirst, isSame ? Math.min(this.snapshot.entries.length, MOST_AGAIN) : 0)
    try {
      const entries: MapItem[] = []
      let list: MapEntries
      do {
        list = await this.page(filters, entries.length > 0 ? list!.next : null, stepOf(wanted))
        if (turn !== this.turn) return
        entries.push(...list.entries)
      } while (list.next !== null && entries.length < wanted)
      const { entries: _entries, next, ...about } = list
      this.isOfOthers = false
      this.atFirst = 0
      this.set({ about, entries, next, filters, error: null, reading: false })
    } catch (error) {
      if (turn !== this.turn) return
      this.isOfOthers = false
      this.set({ ...this.snapshot, error, reading: false })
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
  async nextAfter(key: MapKey): Promise<MapKey | null> {
    // The person has just chosen other filters: the next one is one of those that they leave
    while (this.isOfOthers) await this.last
    this.passed.add(keyText(key))
    const waiting = (items: readonly MapItem[]) => items.find((item) => waits(item) && !this.passed.has(keyText(item)))
    for (;;) {
      const { entries, next, error } = this.snapshot
      const found = waiting(entries.slice(entries.findIndex((item) => sameKey(item, key)) + 1)) ?? (next === null || error !== null ? waiting(entries) : undefined)
      if (found) return { kind: found.kind, id: found.id }
      if (next === null || error !== null) return null
      await this.more()
      if (this.snapshot.next === next && this.snapshot.error === null) return null
    }
  }

  /** What an entry says now, after a decision of this person. `waitsForOthers`: they approved it, and somebody else has to as well. */
  changed(item: MapItem, waitsForOthers = false): void {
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
    const isLeaving = (one: MapItem) => (one.leaving === true && one.state === 'approved' ? 1 : 0)
    const isProposed = (one: MapItem) => (one.proposed === true && one.state === 'approved' && one.leaving !== true ? 1 : 0)
    const leaving = {
      ...(about.leaving !== undefined && { leaving: Math.max(0, about.leaving - isLeaving(before) + isLeaving(item)) }), ...(about.proposed !== undefined && { proposed: Math.max(0, about.proposed - isProposed(before) + isProposed(item)) }),
    }
    const { total, keys } = about.approvedByYou
    const wasMine = keys.some((key) => sameKey(key, item))
    const approvedByYou = wasMine === waitsForOthers ? about.approvedByYou
      : waitsForOthers ? { total: total + 1, keys: [...keys, { kind: item.kind, id: item.id }] } : { total: total - 1, keys: keys.filter((key) => !sameKey(key, item)) }
    this.set({ ...this.snapshot, about: { ...about, states, ...leaving, approvedByYou, total: about.total - (stays ? 0 : 1) }, entries: entries.flatMap((one, at) => (at !== index ? [one] : stays ? [item] : [])) })
    // A list that is on its way may have been read before the decision
    if (this.snapshot.reading) void this.read(filters)
    else if (next !== null && entries.length - index <= SOON) void this.more()
  }

  private page(filters: Filters, after: string | null, limit = PAGE): Promise<MapEntries> {
    return this.calls.list(filters, { limit, ...(after !== null && { after }) })
  }

  private set(next: MapSnapshot<Filters>): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
