/**
 * A list read page by page with a cursor (`items` and `nextCursor`, PLT-13's `Page`), for `SettingsTable`: the first
 * page, "Load more", Retry after an error, and `refresh()`, which reads the list again from its start up to as many
 * items as were shown and then swaps them in at once (the Members table after its periodic refresh, WEB-07
 * criterion 2). A request that answers after a newer one started is dropped, so a slow first page never overwrites a
 * refresh.
 */
export interface PageAnswer<T> {
  items: readonly T[]
  nextCursor: string | null
}

export type FetchPage<T> = (cursor: string | undefined) => Promise<PageAnswer<T>>

export interface PagedListSnapshot<T> {
  items: readonly T[]
  /** `loading`: the first page has not answered yet. */
  status: 'loading' | 'ready' | 'error'
  /** A failure of the first page, of "Load more" or of a refresh. */
  error: unknown
  hasMore: boolean
  /** "Load more" is running. */
  loadingMore: boolean
}

/** Most pages one refresh reads, so a runaway cursor stops. */
export const MAX_REFRESH_PAGES = 50

export class PagedList<T> {
  private snap: PagedListSnapshot<T> = { items: [], status: 'loading', error: null, hasMore: false, loadingMore: false }
  private cursor: string | null = null
  private generation = 0
  private readonly listeners = new Set<() => void>()

  constructor(private readonly fetchPage: FetchPage<T>) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): PagedListSnapshot<T> => this.snap

  private set(next: Partial<PagedListSnapshot<T>>) {
    this.snap = { ...this.snap, ...next }
    for (const listener of this.listeners) listener()
  }

  /** Reads the first page (again), showing the loading state. */
  async load(): Promise<void> {
    const generation = ++this.generation
    this.set({ status: 'loading', error: null, items: [], hasMore: false, loadingMore: false })
    try {
      const page = await this.fetchPage(undefined)
      if (generation !== this.generation) return
      this.cursor = page.nextCursor
      this.set({ status: 'ready', items: [...page.items], hasMore: page.nextCursor !== null })
    } catch (error) {
      if (generation !== this.generation) return
      this.set({ status: 'error', error })
    }
  }

  /** The next page, added below. Does nothing while one is loading or when there is none. */
  async loadMore(): Promise<void> {
    if (this.snap.loadingMore || this.snap.status !== 'ready' || this.cursor === null) return
    const generation = this.generation
    const cursor = this.cursor
    this.set({ loadingMore: true, error: null })
    try {
      const page = await this.fetchPage(cursor)
      if (generation !== this.generation) return
      this.cursor = page.nextCursor
      this.set({ items: [...this.snap.items, ...page.items], hasMore: page.nextCursor !== null, loadingMore: false })
    } catch (error) {
      if (generation !== this.generation) return
      this.set({ loadingMore: false, error })
    }
  }

  /**
   * Reads the list again from its start, as many items as are shown (at least one page), and swaps them in at once.
   * A failed refresh keeps the rows shown and records the error; a refresh before the first page answered loads.
   */
  async refresh(): Promise<void> {
    if (this.snap.status !== 'ready') return this.load()
    const generation = ++this.generation
    const want = this.snap.items.length
    const items: T[] = []
    let cursor: string | undefined
    let next: string | null = null
    try {
      for (let pages = 0; pages < MAX_REFRESH_PAGES; pages += 1) {
        const page = await this.fetchPage(cursor)
        if (generation !== this.generation) return
        items.push(...page.items)
        next = page.nextCursor
        if (next === null || items.length >= want || next === cursor) break
        cursor = next
      }
      this.cursor = next
      this.set({ items, hasMore: next !== null, error: null, loadingMore: false })
    } catch (error) {
      if (generation !== this.generation) return
      this.set({ error, loadingMore: false })
    }
  }

  /** Changes the rows shown without a request (a row removed or changed by this page). */
  update(change: (items: readonly T[]) => readonly T[]): void {
    this.set({ items: change(this.snap.items) })
  }
}
