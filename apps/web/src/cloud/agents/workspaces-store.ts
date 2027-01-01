/**
 * The organisation's workspaces in the tab (WEB-04 step 7): one cache per organisation, read by the Agents home, the
 * workspace switcher (step 6) and the start-up view, so one tab makes one list request per interval however many of
 * them are shown. WEB-05 and WEB-07 read the same cache.
 *
 * Polling (step 2 and "Failure modes"):
 * - every 2 s while any workspace is in a passing state (`pending`, `provisioning`, `starting`, `stopping`,
 *   `deleting`), was just asked to start or stop (`shownState`) or waits in line for its start, else every 30 s;
 * - after a failed request, again after 2 s; after 3 failures in a row, every 30 s with `retrying` set (the lists
 *   say "Can't reach the server, retrying") until a request succeeds;
 * - never while the tab is hidden: the timer stops and the list is read again when the tab shows;
 * - only while someone reads it (the first reader starts it, the last one stops it; the cache stays).
 *
 * Every page of `workspaces.list` is read (100 a page, at most 10 pages). A workspace someone asked to delete
 * (`desiredState: 'deleted'`) is left out: it is on its way out, and the delete removed its row.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { PlatformClient, Workspace } from '@nexgile/platform-client'
import { platform } from '../../shell/platform'
import { isPassing } from './state-labels'

export const POLL_FAST_MS = 2_000
export const POLL_SLOW_MS = 30_000
/** Failed requests in a row after which the lists say they are retrying, every 30 s. */
export const FAILURES_BEFORE_BACKOFF = 3
/** The most pages one read follows (100 workspaces a page). */
export const LIST_PAGES_MAX = 10

export type AgentsClient = Pick<PlatformClient, 'call'>

export interface WorkspacesSnapshot {
  /** `loading` until the first answer; `error` while no answer has come yet and the last request failed. */
  status: 'loading' | 'ready' | 'error'
  items: readonly Workspace[]
  /** 3 or more requests in a row failed: the shown list may be old. */
  retrying: boolean
  /** The last request's error, or null after a success. */
  error: unknown
}

/** Whether the tab is hidden, and a way to hear when that changes. */
export interface Visibility {
  hidden(): boolean
  onChange(listener: () => void): () => void
}

export interface WorkspacesStoreDeps {
  client: AgentsClient
  orgId: string
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  visibility?: Visibility
}

export const documentVisibility: Visibility = {
  hidden: () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  onChange(listener) {
    if (typeof document === 'undefined') return () => {}
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  },
}

/** Every interactive workspace of the organisation the person may see, all pages. */
export async function listAllWorkspaces(client: AgentsClient, orgId: string, signal?: AbortSignal): Promise<Workspace[]> {
  const items: Workspace[] = []
  let cursor: string | undefined
  for (let page = 0; page < LIST_PAGES_MAX; page += 1) {
    const answer = await client.call('workspaces.list', { params: { orgId }, query: { kind: 'interactive', limit: 100, ...(cursor ? { cursor } : {}) } }, signal ? { signal } : {})
    items.push(...answer.items.filter(w => !isLeaving(w)))
    if (!answer.nextCursor) break
    cursor = answer.nextCursor
  }
  return items
}

/** Being deleted, or deleted: not shown. */
export function isLeaving(w: Pick<Workspace, 'state' | 'desiredState'>): boolean {
  return w.desiredState === 'deleted' || w.state === 'deleting' || w.state === 'deleted'
}

export class WorkspacesStore {
  private snapshot: WorkspacesSnapshot = { status: 'loading', items: [], retrying: false, error: null }
  private readonly listeners = new Set<() => void>()
  private failures = 0
  private lastListAt = -Infinity
  private timer: unknown = null
  private inFlight: Promise<void> | null = null
  private next: Promise<void> | null = null
  /** What was made, changed or (null) deleted while a list was on its way. */
  private readonly meanwhile = new Map<string, Workspace | null>()
  private stopVisibility: (() => void) | null = null
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void
  private readonly visibility: Visibility

  constructor(private readonly deps: WorkspacesStoreDeps) {
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = deps.clearTimer ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>))
    this.visibility = deps.visibility ?? documentVisibility
  }

  get orgId(): string {
    return this.deps.orgId
  }

  readonly getSnapshot = (): WorkspacesSnapshot => this.snapshot

  /** The first reader starts the polling (and a read); the last one stops it. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    if (this.listeners.size === 1) this.start()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.stop()
    }
  }

  /** The workspace, when the cache has it. */
  find(id: string): Workspace | undefined {
    return this.snapshot.items.find(w => w.id === id)
  }

  /**
   * Reads the list now (one request at a time: a second caller gets the same one), then plans the next read. `anew`: something changed a
   * moment ago, and a list that is on its way can be from before that: it is read once more after it.
   */
  refresh(anew = false): Promise<void> {
    if (this.inFlight && anew) {
      this.next ??= this.inFlight.then(() => {
        this.next = null
        return this.refresh()
      })
      return this.next
    }
    if (this.inFlight) return this.inFlight
    this.cancelTimer()
    this.meanwhile.clear()
    const run = (async () => {
      try {
        const items = this.withMeanwhile(await listAllWorkspaces(this.deps.client, this.deps.orgId))
        this.lastListAt = Date.now()
        this.failures = 0
        this.set({ status: 'ready', items, retrying: false, error: null })
      } catch (error) {
        this.failures += 1
        this.set({
          status: this.snapshot.status === 'ready' ? 'ready' : 'error',
          items: this.snapshot.items,
          retrying: this.failures >= FAILURES_BEFORE_BACKOFF,
          error,
        })
      } finally {
        this.inFlight = null
        this.plan()
      }
    })()
    this.inFlight = run
    return run
  }

  /** Puts the answer of an action (start, stop, a read of one) in the list, and plans the next read for it. */
  upsert(workspace: Workspace): void {
    if (this.inFlight) this.meanwhile.set(workspace.id, isLeaving(workspace) ? null : workspace)
    const items = this.snapshot.items.some(w => w.id === workspace.id)
      ? this.snapshot.items.map(w => (w.id === workspace.id ? workspace : w))
      : [workspace, ...this.snapshot.items]
    this.set({ ...this.snapshot, status: 'ready', items: isLeaving(workspace) ? items.filter(w => w.id !== workspace.id) : items })
    if (!this.inFlight) this.plan()
  }

  /** Takes a workspace out of the list (deleted, or gone: a 404). */
  remove(id: string): void {
    if (this.inFlight) this.meanwhile.set(id, null)
    if (!this.snapshot.items.some(w => w.id === id)) return
    this.set({ ...this.snapshot, items: this.snapshot.items.filter(w => w.id !== id) })
  }

  /** A list that was on its way while a workspace was made, changed or deleted here can be from before it: what the action said stands. */
  private withMeanwhile(items: Workspace[]): Workspace[] {
    if (this.meanwhile.size === 0) return items
    const made = [...this.meanwhile.values()].filter((w): w is Workspace => w !== null && !items.some(i => i.id === w.id))
    return [...made, ...items.flatMap(i => (this.meanwhile.has(i.id) ? (this.meanwhile.get(i.id) ?? []) : i))]
  }

  /** The wait before the next read under the rules above. */
  nextDelay(): number {
    if (this.failures >= FAILURES_BEFORE_BACKOFF) return POLL_SLOW_MS
    if (this.failures > 0) return POLL_FAST_MS
    return this.snapshot.items.some(isPassing) ? POLL_FAST_MS : POLL_SLOW_MS
  }

  private start(): void {
    this.stopVisibility = this.visibility.onChange(() => {
      if (this.visibility.hidden()) this.cancelTimer()
      else void this.refresh()
    })
    if (this.visibility.hidden()) return
    // Opening Cowork has just read the full list. The switcher can use the
    // rest of that polling interval, but an upsert alone is never a full list.
    const remaining = this.nextDelay() - (Date.now() - this.lastListAt)
    if (remaining > 0 && this.failures === 0) this.plan(remaining)
    else void this.refresh()
  }

  private stop(): void {
    this.cancelTimer()
    this.stopVisibility?.()
    this.stopVisibility = null
  }

  private plan(delay = this.nextDelay()): void {
    this.cancelTimer()
    if (this.listeners.size === 0 || this.visibility.hidden()) return
    this.timer = this.setTimer(() => {
      this.timer = null
      void this.refresh()
    }, delay)
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.clearTimer(this.timer)
    this.timer = null
  }

  private set(next: WorkspacesSnapshot): void {
    this.snapshot = next
    for (const listener of this.listeners) listener()
  }
}

const stores = new Map<string, WorkspacesStore>()

/** The tab's store of one organisation (made on first use, kept for the tab's life). */
export function workspacesStoreFor(orgId: string, client: AgentsClient = platform): WorkspacesStore {
  let store = stores.get(orgId)
  if (!store) {
    store = new WorkspacesStore({ client, orgId })
    stores.set(orgId, store)
  }
  return store
}

/** The organisation's workspaces, kept current while the component is shown. */
export function useWorkspaces(orgId: string, store: WorkspacesStore = workspacesStoreFor(orgId)): WorkspacesSnapshot & { store: WorkspacesStore } {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  // Reading the list again when the page opens, even if another reader keeps the store polling
  useEffect(() => {
    void store.refresh()
  }, [store])
  return { ...snapshot, store }
}
