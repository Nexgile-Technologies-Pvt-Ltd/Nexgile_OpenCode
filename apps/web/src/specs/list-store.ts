/**
 * A list the Specs pages read whole, page after page (SPC-16): an organisation's projects (SPC-01 allows 200, 100 a
 * page) and a project's specs (500 at most). The first page shows as soon as it answers (`items` grows page by page)
 * and `complete` is set once the last page is in, which is when the project home sets `data-ready` on its list.
 *
 * `refresh()` reads the list again from the start and swaps the rows in once it is complete, so a periodic or live
 * refresh never empties a list on the screen; a failed refresh keeps the rows and records the error. An answer that
 * comes after a newer read started is dropped. Each store belongs to one organisation (its cache key holds the
 * organisation id), so switching organisation never shows another organisation's rows.
 */
import type { PageAnswer } from '../settings/components/paged-list'

export type FetchListPage<T> = (cursor: string | undefined) => Promise<PageAnswer<T>>

export interface ListSnapshot<T> {
  /** `loading`: no page has answered yet; `error`: the first page failed. */
  status: 'loading' | 'ready' | 'error'
  items: readonly T[]
  /** Every page is in (also after an error on a later page: what was read is shown, with the error). */
  complete: boolean
  /** The last read's failure, or null. */
  error: unknown
  /** The first page is there and a later one failed, so rows are missing. Not after a later reading of a list that is whole. */
  isPart?: boolean
  /** The list was cut at `maxPages` (more items exist than are shown). */
  truncated: boolean
}

export class ListStore<T> {
  private snap: ListSnapshot<T> = { status: 'loading', items: [], complete: false, error: null, truncated: false }
  private generation = 0
  private started = false
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly fetchPage: FetchListPage<T>,
    private readonly maxPages: number,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): ListSnapshot<T> => this.snap

  private set(next: Partial<ListSnapshot<T>>): void {
    this.snap = { ...this.snap, ...next }
    for (const listener of [...this.listeners]) listener()
  }

  /** The first read, once (a page shown again reuses what the store has and refreshes it). */
  start(): Promise<void> {
    if (this.started) return this.refresh()
    this.started = true
    return this.read(true)
  }

  /** Reads the list from the start again; the rows on screen stay until the new ones are complete. */
  refresh(): Promise<void> {
    this.started = true
    return this.read(this.snap.status !== 'ready')
  }

  /** The rows once the list is read to its end; what is there by then when that fails or takes longer than `ms`. */
  async whole(ms: number): Promise<readonly T[]> {
    const isRead = () => this.snap.complete || this.snap.status === 'error'
    if (!isRead())
      await new Promise<void>((resolve) => {
        const end = () => {
          clearTimeout(timer)
          stop()
          resolve()
        }
        const timer = setTimeout(end, ms)
        const stop = this.subscribe(() => isRead() && end())
      })
    return this.snap.items
  }

  /** Changes the rows without a request (a row this page added). */
  update(change: (items: readonly T[]) => readonly T[]): void {
    this.set({ items: change(this.snap.items) })
  }

  private async read(progressive: boolean): Promise<void> {
    const generation = ++this.generation
    if (progressive) this.set({ status: this.snap.status === 'ready' ? 'ready' : 'loading', error: null, complete: false })
    const items: T[] = []
    let cursor: string | undefined
    try {
      for (let page = 0; ; page += 1) {
        const answer = await this.fetchPage(cursor)
        if (generation !== this.generation) return
        items.push(...answer.items)
        const next = answer.nextCursor
        const end = next === null || next === cursor
        const last = end || page + 1 >= this.maxPages
        if (progressive || last) this.set({ status: 'ready', items: [...items], complete: last, error: null, truncated: !end && last, ...(last && this.snap.isPart ? { isPart: false } : {}) })
        if (last) return
        cursor = next
      }
    } catch (error) {
      if (generation !== this.generation) return
      if (this.snap.status === 'ready') this.set({ error, complete: true, ...(progressive ? { isPart: true } : {}) })
      else this.set({ status: 'error', error, complete: false })
    }
  }
}

/** One store per key (an organisation, or an organisation and a project), forgotten on sign-out. */
export class ListStoreCache {
  private readonly stores = new Map<string, ListStore<unknown>>()

  get<T>(key: string, make: () => ListStore<T>): ListStore<T> {
    let store = this.stores.get(key) as ListStore<T> | undefined
    if (!store) {
      store = make()
      this.stores.set(key, store as ListStore<unknown>)
    }
    return store
  }

  clear(): void {
    this.stores.clear()
  }

  get size(): number {
    return this.stores.size
  }
}
