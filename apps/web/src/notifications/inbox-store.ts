/**
 * The inbox of a tab (WEB-15 step 3): one store per view, keyed by organisation (or every
 * organisation) and by "unread only". A store loads its first page (25 items) and its unread
 * count the first time it is used, then follows the notification center (`stream.ts`):
 *
 * - `notification` adds the item at its place (newest first) unless the store holds that id; one of a type whose message of the day is
 *   renewed (the one before is archived on the server) reads the list again when the store holds another one of the organisation;
 * - `unread` (PLT-12 counts every organisation) sets the count of an all-organisations store and
 *   makes an organisation's store read its own count again;
 * - `resync` reads the list and the count again: as many items as the store shows (the first page at least, 100 a
 *   call, at most 1,000), so a person who loaded older pages keeps their place; an item that did not change keeps
 *   its object, so its row is not drawn again;
 * - `read` and `archived` (this tab's or another's) apply the change, then read the count again.
 *
 * Reads and archives change the store at once and roll back with a toast when the call fails;
 * the other stores and tabs hear of the change once it succeeded. "Mark all as read" sends
 * `{ all: true, orgId }`; reads go at most 100 ids a call.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { NotificationItem, PlatformClient } from '@nexgile/platform-client'
import type { CenterEvent, CenterListener } from './stream'

export type InboxItem = NotificationItem

export const INBOX_PAGE_SIZE = 25
/** PLT-12 marks at most this many ids read a call. */
export const READ_IDS_PER_CALL = 100
/** PLT-12's largest page of the list. */
export const LIST_LIMIT_MAX = 100
/** A reload reads at most this many items again; a person further down goes on with "Load more". */
export const RELOAD_ITEMS_MAX = 1000

export interface InboxScope {
  /** One organisation, or null for every organisation of the person. */
  orgId: string | null
  unreadOnly?: boolean
}

export interface InboxSnapshot {
  status: 'idle' | 'loading' | 'ready' | 'error'
  items: InboxItem[]
  /** The unread count of the scope (null until known). */
  unread: number | null
  /** Of one organisation: how many are unread in all others of the person, as the stream tells for all of them (END-5). */
  elsewhere?: number
  hasMore: boolean
  loadingMore: boolean
  /** No email reaches the person any more, so what stands here comes nowhere else. */
  emailIsHeldBack?: boolean | undefined
  error?: unknown
}

export type InboxFailure = 'read' | 'archive' | 'loadMore'

export interface InboxCenter {
  subscribe(listener: CenterListener): () => void
  publish(event: Extract<CenterEvent, { kind: 'read' | 'archived' }>): void
}

export interface InboxStoreDeps {
  client: Pick<PlatformClient, 'call'>
  center: InboxCenter
  /** Tells the person a change did not go through ("Could not update the notification"). */
  failed(kind: InboxFailure, error: unknown): void
  now?: () => Date
}

/** Types of which a newer message takes the place of the one before on the same day (`renews` of the server's `notify`). */
const RENEWED_TYPES: ReadonlySet<string> = new Set(['specs.drift.differences_waiting'])

/** The same notification with nothing changed (its read time is what changes). */
const sameItem = (a: InboxItem, b: InboxItem) => a.readAt === b.readAt && JSON.stringify(a) === JSON.stringify(b)

const byNewest = (a: InboxItem, b: InboxItem) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0)

const isOfComment = (item: InboxItem) => item.type.startsWith('specs.comment.')

/** Whether the new message takes the place of an older one of the list, which then has to be read again. For comments: an unread one of the same thread. */
const takesPlace = (items: readonly InboxItem[], item: InboxItem) =>
  (RENEWED_TYPES.has(item.type) && items.some(other => other.id !== item.id && other.type === item.type && other.orgId === item.orgId)) ||
  (isOfComment(item) && items.some(other => other.id !== item.id && isOfComment(other) && other.payload.threadId === item.payload.threadId))

/** The list with the new item in its place; one that is older than the last item loaded belongs to a page that is not loaded yet. */
function withItem(items: InboxItem[], item: InboxItem, hasMore: boolean): InboxItem[] {
  const last = items[items.length - 1]
  if (items.some(other => other.id === item.id) || (hasMore && last && byNewest(item, last) > 0)) return items
  return [...items, item].sort(byNewest)
}

export function scopeKey(scope: InboxScope): string {
  return `${scope.orgId ?? '*'}:${scope.unreadOnly ? 'unread' : 'all'}`
}

export class InboxStore {
  private snap: InboxSnapshot = { status: 'idle', items: [], unread: null, hasMore: false, loadingMore: false }
  private readonly listeners = new Set<() => void>()
  private cursor: string | null = null
  private loading: Promise<void> | null = null
  private listSeq = 0
  private countSeq = 0
  private countInFlight = false
  private countAgain = false
  /** What the stream said last for all organisations, until the count of this one is read beside it. */
  private everywhere: number | null = null
  private emailIsHeldBack = false
  /** What came while the list was being read: its answer may have been written before. */
  private readonly arrived = new Map<string, InboxItem>()
  /** The platform told a count while the list was being read. */
  private isTold = false
  /** Changes of this store that the platform has not answered: until then its count is another one by right. */
  private ownChanges = 0
  private readonly off: () => void
  private readonly now: () => Date

  constructor(readonly scope: InboxScope, private readonly deps: InboxStoreDeps) {
    this.now = deps.now ?? (() => new Date())
    this.off = deps.center.subscribe(event => this.onCenter(event))
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly snapshot = (): InboxSnapshot => this.snap

  /** Stops following the center (the store is dropped). */
  dispose(): void {
    this.off()
    this.listeners.clear()
  }

  private set(next: Partial<InboxSnapshot>): void {
    this.snap = { ...this.snap, ...next }
    for (const listener of [...this.listeners]) listener()
  }

  private matches(item: InboxItem): boolean {
    if (this.scope.orgId !== null && item.orgId !== this.scope.orgId) return false
    return !(this.scope.unreadOnly && item.readAt !== null)
  }

  private listQuery(cursor?: string, limit = INBOX_PAGE_SIZE) {
    return {
      limit,
      ...(this.scope.orgId ? { orgId: this.scope.orgId } : {}),
      ...(this.scope.unreadOnly ? { unreadOnly: 'true' as const } : {}),
      ...(cursor ? { cursor } : {}),
    }
  }

  /** Loads the first page and the count, once; later calls wait for that load. */
  ensureLoaded(): Promise<void> {
    if (this.snap.status === 'idle' || (this.snap.status === 'error' && !this.loading)) return this.reload()
    return this.loading ?? Promise.resolve()
  }

  /**
   * Reads the list and the count again: the first page, or as many items as the store shows (up to
   * `RELOAD_ITEMS_MAX`), so a resync does not take the person back to the top of a long inbox.
   */
  reload(): Promise<void> {
    const mine = ++this.listSeq
    const shown = this.snap.status === 'ready' ? Math.min(this.snap.items.length, RELOAD_ITEMS_MAX) : 0
    if (this.snap.status !== 'ready') this.set({ status: 'loading' })
    const run = (async () => {
      try {
        const [read] = await Promise.all([this.readItems(Math.max(INBOX_PAGE_SIZE, shown)), this.refreshCount()])
        if (mine !== this.listSeq) return
        this.cursor = read.cursor
        const before = new Map(this.snap.items.map(item => [item.id, item]))
        const wasReady = this.snap.status === 'ready'
        const hasMore = read.cursor !== null
        let isReplaced = false
        let items = read.items
          .filter(item => this.matches(item))
          .map(item => {
            const old = before.get(item.id)
            return old && sameItem(old, item) ? old : item
          })
          .sort(byNewest)
        for (const [id, item] of this.arrived) {
          // one that is gone from the list since was archived here
          const now = wasReady ? before.get(id) : item
          if (!now || items.some(other => other.id === id)) continue
          isReplaced ||= takesPlace(items, now)
          items = withItem(items, now, hasMore)
        }
        this.arrived.clear()
        this.set({ status: 'ready', items, hasMore, emailIsHeldBack: this.emailIsHeldBack, error: undefined })
        this.loading = null
        const { isTold } = this
        this.isTold = false
        if (isReplaced || (isTold && this.isOff())) void this.reload()
      } catch (error) {
        if (mine !== this.listSeq) return
        this.arrived.clear()
        this.isTold = false
        // A store that has items keeps them (the bell keeps its count while the platform is down)
        if (this.snap.status === 'ready') return
        this.set({ status: 'error', error })
      } finally {
        if (mine === this.listSeq) this.loading = null
      }
    })()
    this.loading = run
    return run
  }

  /** The newest `want` items of the scope, in calls of at most `LIST_LIMIT_MAX`, and the cursor after them. */
  private async readItems(want: number): Promise<{ items: InboxItem[]; cursor: string | null }> {
    const items: InboxItem[] = []
    let cursor: string | null = null
    let asked = 0
    do {
      const limit = Math.min(LIST_LIMIT_MAX, want - asked)
      asked += limit
      const page: { items: InboxItem[]; nextCursor: string | null; emailIsHeldBack?: true | undefined } = await this.deps.client.call('me.notifications.list', { query: this.listQuery(cursor ?? undefined, limit) })
      if (cursor === null) this.emailIsHeldBack = page.emailIsHeldBack === true
      items.push(...page.items)
      cursor = page.nextCursor
    } while (cursor !== null && asked < want)
    return { items, cursor }
  }

  /** Reads the scope's unread count; calls while one is in flight coalesce into one more read. */
  refreshCount(): Promise<void> {
    if (this.countInFlight) {
      this.countAgain = true
      return Promise.resolve()
    }
    this.countInFlight = true
    return (async () => {
      try {
        do {
          this.countAgain = false
          const mine = ++this.countSeq
          try {
            const { count } = await this.deps.client.call('me.notifications.unreadCount', { query: this.scope.orgId ? { orgId: this.scope.orgId } : {} })
            if (mine === this.countSeq && !this.countAgain) this.countIs(count)
          } catch {
            // The count stays as it was (stream down: no error shown)
          }
        } while (this.countAgain)
      } finally {
        this.countInFlight = false
      }
    })()
  }

  async loadMore(): Promise<void> {
    if (!this.cursor || this.snap.loadingMore) return
    this.set({ loadingMore: true })
    try {
      // A resync (the stream opened again, the tab came to the front) reads the list anew at any moment. The page that was asked for
      // goes after what it read: asked beside it, the one would undo the other, and the press would have done nothing.
      for (;;) {
        while (this.loading) await this.loading
        if (!this.cursor) return
        const seq = this.listSeq
        const page = await this.deps.client.call('me.notifications.list', { query: this.listQuery(this.cursor) })
        if (seq !== this.listSeq) continue
        this.cursor = page.nextCursor
        const have = new Set(this.snap.items.map(item => item.id))
        const more = page.items.filter(item => !have.has(item.id) && this.matches(item))
        this.set({ items: [...this.snap.items, ...more].sort(byNewest), hasMore: page.nextCursor !== null })
        return
      }
    } catch (error) {
      this.deps.failed('loadMore', error)
    } finally {
      this.set({ loadingMore: false })
    }
  }

  /** Marks these items read. `quiet`: nobody pressed anything, so a failure is not said. */
  async markRead(ids: string[], { quiet = false }: { quiet?: boolean } = {}): Promise<void> {
    const wanted = new Set(ids)
    const changed = this.snap.items.filter(item => wanted.has(item.id) && item.readAt === null)
    if (changed.length === 0) return
    const before = this.snap
    const at = this.now().toISOString()
    this.applyRead(new Set(changed.map(item => item.id)), at)
    this.ownChanges++
    try {
      const all = changed.map(item => item.id)
      for (let start = 0; start < all.length; start += READ_IDS_PER_CALL) {
        await this.deps.client.call('me.notifications.read', { body: { ids: all.slice(start, start + READ_IDS_PER_CALL) } })
      }
      this.deps.center.publish({ kind: 'read', ids: all, orgId: null, at })
    } catch (error) {
      this.restore(before)
      if (!quiet) this.deps.failed('read', error)
    } finally {
      this.ownChanges--
    }
  }

  /** Marks every item of the scope read (`{ all: true, orgId }`). */
  async markAllRead(): Promise<void> {
    const before = this.snap
    const at = this.now().toISOString()
    this.set({ items: this.scope.unreadOnly ? [] : this.snap.items.map(item => (item.readAt === null ? { ...item, readAt: at } : item)), unread: 0 })
    this.ownChanges++
    try {
      await this.deps.client.call('me.notifications.read', { body: { all: true, ...(this.scope.orgId ? { orgId: this.scope.orgId } : {}) } })
      this.deps.center.publish({ kind: 'read', ids: 'all', orgId: this.scope.orgId, at })
    } catch (error) {
      this.restore(before)
      this.deps.failed('read', error)
    } finally {
      this.ownChanges--
    }
  }

  async archive(id: string): Promise<void> {
    const item = this.snap.items.find(candidate => candidate.id === id)
    if (!item) return
    const before = this.snap
    this.set({ items: this.snap.items.filter(candidate => candidate.id !== id), unread: item.readAt === null && this.snap.unread !== null ? Math.max(0, this.snap.unread - 1) : this.snap.unread })
    this.ownChanges++
    try {
      await this.deps.client.call('me.notifications.archive', { params: { id } })
      this.deps.center.publish({ kind: 'archived', id })
    } catch (error) {
      this.restore(before)
      this.deps.failed('archive', error)
    } finally {
      this.ownChanges--
    }
  }

  private applyRead(ids: Set<string> | 'all', at: string, orgId: string | null = null): number {
    let changed = 0
    const items: InboxItem[] = []
    for (const item of this.snap.items) {
      const hit = item.readAt === null && (ids === 'all' ? orgId === null || item.orgId === orgId : ids.has(item.id))
      if (hit) changed++
      if (hit && this.scope.unreadOnly) continue
      items.push(hit ? { ...item, readAt: at } : item)
    }
    if (changed > 0) this.set({ items, unread: this.snap.unread === null ? null : Math.max(0, this.snap.unread - changed) })
    return changed
  }

  /**
   * Whether the list cannot be what the platform counts: it shows more as unread (some were read on another device), or it is whole and
   * shows fewer (some came after it was read and before the stream was open).
   */
  private isOff(): boolean {
    const { items, unread, hasMore } = this.snap
    if (unread === null) return false
    const shown = items.filter(item => item.readAt === null).length
    return shown > unread || (shown < unread && !hasMore && this.ownChanges === 0)
  }

  private countIs(count: number): void {
    const everywhere = this.everywhere
    this.everywhere = null
    this.set({ unread: count, ...(this.scope.orgId !== null && everywhere !== null ? { elsewhere: Math.max(0, everywhere - count) } : {}) })
    if (this.snap.status === 'ready' && !this.loading && this.isOff()) void this.reload()
  }

  /** A change was refused: the list as it was before it, with what came meanwhile. */
  private restore(before: InboxSnapshot): void {
    const had = new Set(before.items.map(item => item.id))
    const since = this.snap.items.filter(item => !had.has(item.id))
    const more = since.filter(item => item.readAt === null).length
    this.set({ items: [...before.items, ...since].sort(byNewest), unread: before.unread === null ? null : before.unread + more })
  }

  private onCenter(event: CenterEvent): void {
    switch (event.kind) {
      case 'notification': {
        if (!this.matches(event.item)) return
        if (this.loading) this.arrived.set(event.item.id, event.item)
        const { status, items, unread, hasMore } = this.snap
        if (status !== 'ready' || items.some(item => item.id === event.item.id)) return
        this.set({ items: withItem(items, event.item, hasMore), unread: event.item.readAt === null && unread !== null ? unread + 1 : unread })
        if (takesPlace(items, event.item)) void this.reload()
        return
      }
      case 'unread':
        this.everywhere = event.count
        if (this.snap.status === 'idle') return
        this.isTold = this.loading !== null
        // none in any organisation is none in this one: the stream says so when it opens, on nearly every page
        if (this.scope.orgId !== null && event.count > 0) return void this.refreshCount()
        // newer than the answer of a question that is on its way
        this.countSeq++
        this.countIs(event.count)
        return
      case 'resync':
        if (this.snap.status !== 'idle') void this.reload()
        return
      case 'read':
        if (this.snap.status === 'idle') return
        if (event.ids === 'all' && (event.orgId === null || this.scope.orgId === null || event.orgId === this.scope.orgId)) this.applyRead('all', event.at, event.orgId)
        else if (event.ids !== 'all') this.applyRead(new Set(event.ids), event.at)
        void this.refreshCount()
        return
      case 'archived': {
        if (this.snap.status === 'idle') return
        const item = this.snap.items.find(candidate => candidate.id === event.id)
        if (item) this.set({ items: this.snap.items.filter(candidate => candidate.id !== event.id) })
        void this.refreshCount()
        return
      }
      default:
        return
    }
  }
}

/** The stores of this tab, by scope. */
export class InboxStores {
  private readonly stores = new Map<string, InboxStore>()

  constructor(private readonly deps: () => InboxStoreDeps) {}

  get(scope: InboxScope): InboxStore {
    const key = scopeKey(scope)
    let store = this.stores.get(key)
    if (!store) {
      store = new InboxStore({ orgId: scope.orgId, unreadOnly: Boolean(scope.unreadOnly) }, this.deps())
      this.stores.set(key, store)
    }
    return store
  }

  /** What is on the page is read again, for example since emails go out to the person again. */
  reload(): void {
    for (const store of this.stores.values()) if (store.snapshot().status !== 'idle') void store.reload()
  }

  /** Drops every store (sign-out). */
  clear(): void {
    for (const store of this.stores.values()) store.dispose()
    this.stores.clear()
  }
}

export interface UseInbox extends InboxSnapshot {
  loadMore(): Promise<void>
  markRead(ids: string[]): Promise<void>
  markAllRead(): Promise<void>
  archive(id: string): Promise<void>
  reload(): Promise<void>
}

/** A view of the inbox; loads it the first time a component uses it. `enabled: false` reads nothing. */
export function useInboxStore(store: InboxStore | null): UseInbox | null {
  const snap = useSyncExternalStore(store?.subscribe ?? noSubscribe, store?.snapshot ?? emptySnapshot, store?.snapshot ?? emptySnapshot)
  useEffect(() => {
    void store?.ensureLoaded()
  }, [store])
  if (!store) return null
  return {
    ...snap,
    loadMore: () => store.loadMore(),
    markRead: ids => store.markRead(ids),
    markAllRead: () => store.markAllRead(),
    archive: id => store.archive(id),
    reload: () => store.reload(),
  }
}

const EMPTY: InboxSnapshot = { status: 'idle', items: [], unread: null, hasMore: false, loadingMore: false }
const emptySnapshot = () => EMPTY
const noSubscribe = () => () => {}
