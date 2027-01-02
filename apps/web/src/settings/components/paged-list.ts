/**
 * A list read page by page with a cursor (`items` and `nextCursor`, PLT-13's `Page`), for `SettingsTable` and the lists of
 * Specs: the first page, "Load more", Retry after an error, and `refresh()`, which reads the list again from its start up
 * to as many items as were shown and then swaps them in at once (the Members table after its periodic refresh, WEB-07
 * criterion 2; the lists of Specs when a colleague changed something): whoever has read far down stays there.
 *
 * What happens at the same time:
 * - A request that answers after a newer reading started is dropped, so a slow first page never overwrites a refresh.
 * - "Load more" and a refresh are one reading: the refresh then reads one page further, so the page somebody asked for is
 *   never lost, whichever of the two began first.
 * - A refresh that is asked for while one runs comes after it, once, however often it was asked for: a list of ten pages
 *   in a project in which something happens all the time comes to its end, and does not begin anew each time.
 * - A page that begins at a number of rows (`counts`) moves when somebody takes one of the rows before it away: the next
 *   page would leave one out, and nobody would see it. So the last row that is there is read with each page once more, and
 *   when another one stands in its place, the list is read from its start.
 */
import { steadyNow } from '@nexgile/ui/steady-clock'

export interface PageAnswer<T> {
  items: readonly T[]
  nextCursor: string | null
}

/** `& PageAnswer<T>`: so that the items' type is known from what the page answers. */
export type FetchPage<T, P extends PageAnswer<T> = PageAnswer<T>> = (cursor: string | undefined) => Promise<P & PageAnswer<T>>

export interface PagedListSnapshot<T, P extends PageAnswer<T> = PageAnswer<T>> {
  items: readonly T[]
  /** `loading`: the first page has not answered yet. */
  status: 'loading' | 'ready' | 'error'
  /** A failure of the first page, of "Load more" or of a refresh. */
  error: unknown
  hasMore: boolean
  /** "Load more" is running. */
  loadingMore: boolean
  /** The pages that were read, as one: what an answer says beside its items (counts, rights) is that of the last page. */
  page?: P | null
}

export interface PagedListOptions<T, P extends PageAnswer<T> = PageAnswer<T>> {
  /** What an item is known by: one that moved to a later page meanwhile is not shown twice. */
  keyOf?: (item: T) => string
  /** The pages so far and the next one as one, for an answer whose other parts have to be put together too. */
  join?: (before: P, next: P) => P
  /** `nextCursor` is the number of the rows before the page, or that number in base64. It needs `keyOf`. */
  counts?: boolean
  /** A refresh nobody asked for that fails is not told: the list stays as it is, and the next change reads it again. */
  quiet?: boolean
}

/** Most pages one refresh reads, so a runaway cursor stops. */
export const MAX_REFRESH_PAGES = 50
/** The place one row before this one: a number, or a number in base64 as the reports give it. */
const oneBefore = (place: string): string => (/^\d+$/.test(place) ? String(Number(place) - 1) : btoa(String(Number(atob(place)) - 1)).replace(/=+$/, ''))
/** So often a reading begins again because rows moved meanwhile. After that it takes the list as it comes. */
const MOST_BEGINS = 3
/** A refresh that has not answered for so long (a lost connection) does not hold up the next one. */
export const REFRESH_HANGS_MS = 10_000

interface Reading {
  /** How many items it reads: "Load more" meanwhile asks for one more, so for the page after them. */
  want: number
  from: number
  done: Promise<void>
  /** The refresh after this one, for everybody who asked meanwhile. */
  next: Promise<void> | null
  /** Nobody asked for it: when it fails, the list stays as it is and nothing is said. */
  quiet: boolean
}

export class PagedList<T, P extends PageAnswer<T> = PageAnswer<T>> {
  private snap: PagedListSnapshot<T, P> = { items: [], status: 'loading', error: null, hasMore: false, loadingMore: false, page: null }
  private generation = 0
  private running: Reading | null = null
  /** When the rows that are shown were read, or read again. */
  private readAt = 0
  private readonly listeners = new Set<() => void>()

  constructor(private readonly fetchPage: FetchPage<T, P>, private readonly options: PagedListOptions<T, P> = {}) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): PagedListSnapshot<T, P> => this.snap

  private set(next: Partial<PagedListSnapshot<T, P>>) {
    this.snap = { ...this.snap, ...next }
    for (const listener of this.listeners) listener()
  }

  private show(page: P) {
    this.set({ status: 'ready', page, items: page.items, hasMore: page.nextCursor !== null, error: null, loadingMore: false })
  }

  private join(before: P, next: P): P {
    if (this.options.join) return this.options.join(before, next)
    const { keyOf } = this.options
    const had = keyOf && new Set(before.items.map(keyOf))
    return { ...next, items: [...before.items, ...(had ? next.items.filter((item) => !had.has(keyOf(item))) : next.items)] }
  }

  /** The page after these rows. Null: another row stands in the place of the last one of them. */
  private async pageAfter(before: P, cursor: string): Promise<P | null> {
    const { counts, keyOf } = this.options
    const last = before.items.at(-1)
    if (!counts || !keyOf || last === undefined) return this.fetchPage(cursor)
    const page = await this.fetchPage(oneBefore(cursor))
    const [again, ...items] = page.items
    return again !== undefined && keyOf(again) === keyOf(last) ? { ...page, items } : null
  }

  /** Reads the first page (again), showing the loading state; `want`: as many pages as it takes for so many items, shown at once. */
  load(want = 0): Promise<void> {
    this.set({ status: 'loading', error: null, items: [], page: null, hasMore: false, loadingMore: false })
    return this.begin(want)
  }

  /** The next page, added below. Does nothing while one is loading or when there is none. */
  async loadMore(): Promise<void> {
    const before = this.snap.page
    const cursor = before?.nextCursor
    if (this.snap.loadingMore || this.snap.status !== 'ready' || !before || !cursor) return
    this.set({ loadingMore: true, error: null })
    if (this.running) {
      this.running.want = this.snap.items.length + 1
      return this.running.done
    }
    const generation = this.generation
    try {
      const page = await this.pageAfter(before, cursor)
      if (generation !== this.generation || !this.snap.page) return
      if (page === null) return this.begin(this.snap.items.length + 1)
      this.show(this.join(this.snap.page, page))
    } catch (error) {
      if (generation === this.generation) this.set({ loadingMore: false, error })
    }
  }

  /**
   * Reads the list again from its start, as many items as are shown (at least one page), and swaps them in at once.
   * A failed refresh keeps the rows shown and records the error; a refresh before the first page was asked for loads.
   */
  async refresh(): Promise<void> {
    const before = this.running
    if (before && performance.now() - before.from < REFRESH_HANGS_MS) {
      const generation = this.generation
      before.next ??= before.done.then(() => (generation === this.generation ? this.refresh() : undefined))
      return before.next
    }
    // An error that is shown stays until there is an answer, where a failed refresh is not told
    if (this.snap.status === 'loading' || (this.snap.status === 'error' && !this.options.quiet)) return this.load()
    // A "Load more" that has not answered yet is dropped by this newer request, so this one reads its page too
    return this.begin(this.snap.items.length + (this.snap.loadingMore ? 1 : 0))
  }

  /** Somebody comes back to the page: rows that are older than `ms` are read again behind what is shown. */
  async refreshOld(ms: number): Promise<void> {
    if (this.snap.status !== 'ready' || this.snap.loadingMore || this.running || steadyNow() - this.readAt < ms) return
    return this.begin(this.snap.items.length, true)
  }

  private begin(want: number, quiet = this.options.quiet === true): Promise<void> {
    const reading: Reading = { want, from: performance.now(), done: Promise.resolve(), next: null, quiet }
    this.running = reading
    reading.done = this.read(reading, ++this.generation)
    return reading.done
  }

  private async read(reading: Reading, generation: number): Promise<void> {
    try {
      let page: P = await this.fetchPage(undefined)
      let begins = 1
      for (let pages = 1; pages < MAX_REFRESH_PAGES && generation === this.generation; pages += 1) {
        const cursor = page.nextCursor
        if (cursor === null || page.items.length >= reading.want) break
        const next = begins < MOST_BEGINS ? await this.pageAfter(page, cursor) : await this.fetchPage(cursor)
        if (next === null) {
          begins += 1
          page = await this.fetchPage(undefined)
          continue
        }
        page = this.join(page, next)
        if (next.nextCursor === cursor) break
      }
      if (generation !== this.generation) return
      this.running = null
      this.readAt = steadyNow()
      this.show(page)
    } catch (error) {
      if (generation !== this.generation) return
      this.running = null
      if (this.snap.status === 'loading') this.set({ status: 'error', error })
      // Somebody who pressed "Load more" waits for this answer
      else if (!reading.quiet || this.snap.loadingMore) this.set({ error, loadingMore: false })
    }
  }

  /** Changes the rows shown without a request (a row removed or changed by this page). */
  update(change: (items: readonly T[]) => readonly T[]): void {
    this.change((page) => ({ ...page, items: change(page.items) }))
  }

  /** The same, for what the answer says beside its rows too (their number). */
  change(change: (page: P) => P): void {
    if (!this.snap.page) return
    const page = change(this.snap.page)
    this.set({ page, items: page.items })
  }
}
