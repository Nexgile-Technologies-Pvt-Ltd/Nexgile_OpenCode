/**
 * The state behind SPC-06's History panel and document area:
 *
 * - `useVersionView(documentId)`: what the document area shows: the live editor, a version (`VersionPreview`) or a
 *   compare (`CompareView`). The History panel sets it; "Back to current" sets it back. The live editor stays connected
 *   underneath, so coming back is instant.
 * - `onProjectEvent`: one SPC-02 project event stream per project for everything on the page (the history read again
 *   on a document's changes, the notice after a restore, the work item views' live updates), shared and closed with its
 *   last listener; `onStatus` hears whether it is open (the views say "Live updates paused" while it is not).
 * - `historyStoreFor`: a document's versions, newest first, a page at a time, "Named only" read from the server.
 * - `versionProblem`: the words for a failed call (`specs.versions.errors.*`, else SPC-16's).
 */
import { useSyncExternalStore } from 'react'
import type { DocumentVersionSummary, PlatformClient } from '@nexgile/platform-client'
import { subscribeProjectEvents, type ProjectEvent, type ProjectEventsStatus } from '@nexgile/spec-editor/collab/events'
import { codeOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export type VersionsClient = Pick<PlatformClient, 'call'>

// ── what the document area shows ─────────────────────────────────────────────

export type VersionView = { kind: 'live' } | { kind: 'preview'; versionId: string } | { kind: 'compare'; from: string; to: string }

const LIVE: VersionView = { kind: 'live' }
const views = new Map<string, VersionView>()
const viewListeners = new Set<() => void>()

export function setVersionView(documentId: string, view: VersionView): void {
  if (view.kind === 'live') views.delete(documentId)
  else views.set(documentId, view)
  for (const listener of [...viewListeners]) listener()
}

export function versionViewOf(documentId: string): VersionView {
  return views.get(documentId) ?? LIVE
}

function subscribeViews(listener: () => void): () => void {
  viewListeners.add(listener)
  return () => viewListeners.delete(listener)
}

/** Hears each view of the document that is set from now on. */
export function onVersionView(documentId: string, heard: (view: VersionView) => void): () => void {
  let last = versionViewOf(documentId)
  return subscribeViews(() => {
    const view = versionViewOf(documentId)
    if (view === last) return
    last = view
    heard(view)
  })
}

export function useVersionView(documentId: string): VersionView {
  const read = () => versionViewOf(documentId)
  return useSyncExternalStore(subscribeViews, read, read)
}

// ── the project event stream, shared ────────────────────────────────────────

interface Hub {
  listeners: Set<(event: ProjectEvent) => void>
  statusListeners: Set<(status: ProjectEventsStatus) => void>
  status: ProjectEventsStatus
  stream: { close(): void } | null
}

const hubs = new Map<string, Hub>()

/**
 * Calls `listener` with each event of the project, and `onStatus` (if given) with the stream's status now and on each
 * change; returns the function that stops both. Nothing without `EventSource`.
 */
export function onProjectEvent(
  orgId: string,
  projectId: string,
  listener: (event: ProjectEvent) => void,
  subscribe: typeof subscribeProjectEvents = subscribeProjectEvents,
  onStatus?: (status: ProjectEventsStatus) => void,
): () => void {
  if (subscribe === subscribeProjectEvents && typeof (globalThis as { EventSource?: unknown }).EventSource !== 'function') return () => {}
  const key = `${orgId}:${projectId}`
  let hub = hubs.get(key)
  if (!hub) {
    const created: Hub = { listeners: new Set(), statusListeners: new Set(), status: 'connecting', stream: null }
    created.stream = subscribe(
      orgId,
      projectId,
      (event) => {
        for (const l of [...created.listeners]) l(event)
      },
      {
        onStatus: (status) => {
          created.status = status
          for (const l of [...created.statusListeners]) l(status)
        },
      },
    )
    hubs.set(key, created)
    hub = created
  }
  const mine = hub
  mine.listeners.add(listener)
  if (onStatus) {
    mine.statusListeners.add(onStatus)
    onStatus(mine.status)
  }
  return () => {
    mine.listeners.delete(listener)
    if (onStatus) mine.statusListeners.delete(onStatus)
    if (mine.listeners.size > 0) return
    mine.stream?.close()
    if (hubs.get(key) === mine) hubs.delete(key)
  }
}

// ── the history of a document ────────────────────────────────────────────────

/** Versions read a page at a time. */
export const HISTORY_PAGE = 50
/** Events closer together than this make one read. */
const SETTLE_MS = 300

export interface HistorySnapshot {
  status: 'loading' | 'ready' | 'error'
  items: readonly DocumentVersionSummary[]
  nextCursor: string | null
  loadingMore: boolean
  error: unknown
  namedOnly: boolean
  /** The document's revision when the page was read (the newest version may hold it: Compare then shows its changes). */
  currentRevision: number | null
}

export class HistoryStore {
  private state: HistorySnapshot = { status: 'loading', items: [], nextCursor: null, loadingMore: false, error: null, namedOnly: false, currentRevision: null }
  private listeners = new Set<() => void>()
  private round = 0
  private started = false
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly client: VersionsClient,
    readonly orgId: string,
    readonly documentId: string,
  ) {}

  snapshot = (): HistorySnapshot => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private set(next: Partial<HistorySnapshot>): void {
    this.state = { ...this.state, ...next }
    for (const l of [...this.listeners]) l()
  }

  private query(cursor?: string) {
    return { limit: HISTORY_PAGE, ...(this.state.namedOnly ? { named: 'true' as const } : {}), ...(cursor ? { cursor } : {}) }
  }

  start(): void {
    if (this.started) return
    this.started = true
    void this.refresh()
  }

  /** Reads the first page again (the rows already read past it stay until the next "Load more"). */
  async refresh(): Promise<void> {
    const mine = ++this.round
    try {
      const [page, revision] = await Promise.all([
        this.client.call('specs.versions.list', { params: { orgId: this.orgId, documentId: this.documentId }, query: this.query() }),
        this.client.call('specs.document.get', { params: { orgId: this.orgId, documentId: this.documentId } }).then(
          (doc) => doc.revision,
          () => null,
        ),
      ])
      if (mine !== this.round) return
      this.set({ status: 'ready', items: page.items, nextCursor: page.nextCursor, error: null, currentRevision: revision })
    } catch (error) {
      if (mine !== this.round) return
      // a quiet read that fails keeps what is shown
      if (this.state.status === 'ready') return
      this.set({ status: 'error', error })
    }
  }

  /** Reads again soon (events come in bursts). */
  refreshSoon(): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.refresh()
    }, SETTLE_MS)
  }

  async loadMore(): Promise<void> {
    if (!this.state.nextCursor || this.state.loadingMore) return
    const mine = this.round
    this.set({ loadingMore: true })
    try {
      const page = await this.client.call('specs.versions.list', { params: { orgId: this.orgId, documentId: this.documentId }, query: this.query(this.state.nextCursor) })
      if (mine !== this.round) return
      const seen = new Set(this.state.items.map((v) => v.id))
      this.set({ items: [...this.state.items, ...page.items.filter((v) => !seen.has(v.id))], nextCursor: page.nextCursor, loadingMore: false })
    } catch (error) {
      if (mine !== this.round) return
      this.set({ loadingMore: false, error })
    }
  }

  setNamedOnly(namedOnly: boolean): void {
    if (namedOnly === this.state.namedOnly) return
    this.round++
    this.set({ namedOnly, status: 'loading', items: [], nextCursor: null })
    void this.refresh()
  }
}

const stores = new Map<string, HistoryStore>()

export function historyStoreFor(client: VersionsClient, orgId: string, documentId: string): HistoryStore {
  const key = `${orgId}:${documentId}`
  let store = stores.get(key)
  if (!store) stores.set(key, (store = new HistoryStore(client, orgId, documentId)))
  return store
}

/** Tests: forget every store and view. */
export function resetVersionStores(): void {
  stores.clear()
  views.clear()
}

// ── errors and links ─────────────────────────────────────────────────────────

const VERSION_CODE_KEYS: Readonly<Record<string, string>> = {
  name_taken: 'specs.versions.errors.nameTaken',
  stale_revision: 'specs.versions.errors.staleRevision',
  document_locked: 'specs.versions.errors.documentLocked',
  different_documents: 'specs.versions.errors.differentDocuments',
  restore_mismatch: 'specs.versions.errors.restoreMismatch',
}

export function versionProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code && Object.hasOwn(VERSION_CODE_KEYS, code)) return { key: VERSION_CODE_KEYS[code]!, ...(code === 'name_taken' ? { field: 'name' as const } : {}) }
  return specsProblem(error)
}

/** The version's Markdown as a file (`specs.versions.download`, read with the person's session). */
export function versionDownloadPath(orgId: string, versionId: string): string {
  return `/api/v1/orgs/${encodeURIComponent(orgId)}/document-versions/${encodeURIComponent(versionId)}/download`
}
