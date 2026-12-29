/**
 * The sources of one document's requirements on the spec page (TRC-1.3), shared by the marks in the text and the
 * Sources tab: every source that counts or waits with a suggestion (`specs.sources.list`, 500 a page), and where each
 * stands in the text as it is on the screen (`setText`).
 *
 * The list is read again when the project's event stream says that a source of this document was added or taken away
 * (`requirement_source.changed`) or that a suggestion was decided (its sources then count, or are gone), when the text
 * was stored and a source had moved in it, and when the window gets the focus back. On a document that is only shared
 * with the person, whose project's events answer 404, it is read again every `SHARED_POLL_MS` instead.
 *
 * One store per organisation and document for the page's life (`sourcesStoreFor`). A version shown in place of the
 * text (`showVersion`) has its own sources, which the tab lists while it is there.
 */
import { useSyncExternalStore } from 'react'
import type { PlatformClient, RequirementSource } from '@nexgile/platform-client'
import type { SourceAnchor } from '@nexgile/spec-model/source-anchors'
import type { ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { SHARED_POLL_MS } from '../comments/store'
import { onProjectEvent } from '../versions/store'
import { followPlaces, placesOfList, placesStored, refusesSources, type SourcePlaces } from './model'

/** A version in place of the text, with the sources it had. */
export interface VersionSources {
  versionId: string
  /** The version's name, as the banner above it says. */
  name: string
  status: 'loading' | 'ready' | 'error'
  sources: readonly RequirementSource[]
  /** The places of the version's own text. */
  anchors: readonly SourceAnchor[]
  error: unknown
  retry(): void
}

export interface SourcesSnapshot {
  /** `off`: refused (no right, or the kill switch): nothing is shown. */
  status: 'loading' | 'ready' | 'error' | 'off'
  error: unknown
  /** The sources that count, oldest first. */
  active: readonly RequirementSource[]
  /** Those that wait with a suggestion. */
  proposed: readonly RequirementSource[]
  /** Every place of the text on the screen; null until it is read. */
  anchors: readonly SourceAnchor[] | null
  places: SourcePlaces
  /** The place the tab was asked to show (`seq` grows with each ask, so the same place can be asked for twice). */
  shown: { anchor: string; seq: number } | null
  /** The form for a new source is open, at this place (null: none chosen yet). */
  adding: { anchor: string | null; seq: number } | null
  version: VersionSources | null
}

const EMPTY: SourcesSnapshot = { status: 'loading', error: null, active: [], proposed: [], anchors: null, places: new Map(), shown: null, adding: null, version: null }

/** Events are settled this long before the list is read again. */
export const SETTLE_MS = 150
const PAGE = 500

export type SourcesClient = Pick<PlatformClient, 'call'>

export interface SourcesStore {
  readonly orgId: string
  readonly documentId: string
  snapshot(): SourcesSnapshot
  subscribe(listener: () => void): () => void
  /** Reads the list again. */
  refresh(): Promise<void>
  /** A source this person added or took away, before the event says so. */
  put(source: RequirementSource): void
  drop(sourceId: string): void
  /** The places of the text as it is now. */
  setText(anchors: readonly SourceAnchor[]): void
  show(anchor: string): void
  startAdding(anchor: string | null): void
  stopAdding(): void
  showVersion(version: VersionSources | null): void
  /** Keeps the list up to date while anyone watches; the function returned stops it. No project: a shared document. */
  watch(projectId: string | null): () => void
}

export interface SourcesStoreOptions {
  client: SourcesClient
  orgId: string
  documentId: string
  /** The project's event stream (the page's shared one); tests pass their own. */
  onEvent?: (orgId: string, projectId: string, listener: (event: ProjectEvent) => void) => () => void
  /** The window, for its focus; null in tests. */
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
  settleMs?: number
}

export function createSourcesStore(options: SourcesStoreOptions): SourcesStore {
  const { client, orgId, documentId } = options
  const onEvent = options.onEvent ?? ((org, project, listener) => onProjectEvent(org, project, listener))
  const win = options.win === undefined ? (typeof window === 'undefined' ? null : window) : options.win
  const settleMs = options.settleMs ?? SETTLE_MS
  let state = EMPTY
  let seq = 0
  const listeners = new Set<() => void>()
  const set = (next: Partial<SourcesSnapshot>) => {
    state = { ...state, ...next }
    for (const listener of [...listeners]) listener()
  }

  const accept = (active: readonly RequirementSource[], proposed: readonly RequirementSource[], extra: Partial<SourcesSnapshot> = {}) =>
    set({ ...extra, active, proposed, places: state.anchors ? placesOfList(active, state.places, state.anchors) : state.places })

  // a change of this person's while a list is on its way: that list is older than the change
  let changes = 0
  const read = async () => {
    const at = changes
    const items: RequirementSource[] = []
    try {
      let cursor: string | undefined
      do {
        const page = await client.call('specs.sources.list', { params: { orgId, documentId }, query: { state: 'all', limit: PAGE, ...(cursor ? { cursor } : {}) } })
        items.push(...page.items)
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      if (at !== changes) {
        again = true
        return
      }
      accept(
        items.filter((s) => s.state === 'active'),
        items.filter((s) => s.state === 'proposed'),
        { status: 'ready', error: null },
      )
    } catch (error) {
      if (refusesSources(error)) set({ status: 'off', error: null, active: [], proposed: [], places: new Map() })
      // offline, slow, a 5xx: what is shown stays until the next read
      else if (state.status === 'ready') set({ error })
      else set({ status: 'error', error })
    }
  }

  // one read at a time; a refresh asked for during one runs once after it
  let running: Promise<void> | null = null
  let again = false
  const refresh = (): Promise<void> => {
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      do {
        again = false
        await read()
      } while (again)
    })().finally(() => {
      running = null
    })
    return running
  }

  let timer: ReturnType<typeof setTimeout> | null = null
  const soon = () => {
    timer ??= setTimeout(() => {
      timer = null
      void refresh()
    }, settleMs)
  }
  let watchers = 0
  let stop: (() => void) | null = null

  return {
    orgId,
    documentId,
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    refresh,
    put(source) {
      changes++
      const without = (list: readonly RequirementSource[]) => list.filter((s) => s.id !== source.id)
      accept(source.state === 'active' ? [...without(state.active), source] : without(state.active), source.state === 'proposed' ? [...without(state.proposed), source] : without(state.proposed))
    },
    drop(sourceId) {
      changes++
      accept(
        state.active.filter((s) => s.id !== sourceId),
        state.proposed.filter((s) => s.id !== sourceId),
      )
    },
    setText(anchors) {
      set({ anchors, places: state.anchors ? followPlaces(state.active, state.places, state.anchors, anchors) : placesOfList(state.active, state.places, anchors) })
    },
    show: (anchor) => set({ shown: { anchor, seq: ++seq } }),
    startAdding: (anchor) => set({ adding: { anchor, seq: ++seq } }),
    stopAdding: () => set({ adding: null }),
    showVersion: (version) => set({ version }),
    watch(projectId) {
      watchers++
      if (watchers === 1) {
        const onFocus = () => soon()
        win?.addEventListener('focus', onFocus)
        const stopEvents =
          projectId === null
            ? ((poll) => () => clearInterval(poll))(setInterval(() => void refresh(), SHARED_POLL_MS))
            : onEvent(orgId, projectId, (event) => {
                // QAL-2: lines of code say which difference is about them, and what somebody answered; it names no document
                if (event.type === 'drift_difference.changed' && [...state.active, ...state.proposed].some((s) => s.kind === 'code')) return soon()
                if (event.documentId !== documentId) return
                if (event.type === 'requirement_source.changed' || event.type === 'suggestion.changed') soon()
                else if (event.type === 'document.changed' && !placesStored(state.active, state.places)) soon()
              })
        stop = () => {
          win?.removeEventListener('focus', onFocus)
          stopEvents()
        }
      }
      return () => {
        watchers--
        if (watchers > 0) return
        stop?.()
        stop = null
        if (timer) clearTimeout(timer)
        timer = null
      }
    },
  }
}

const stores = new Map<string, SourcesStore>()

/** The page's store of a document (one per organisation and document). */
export function sourcesStoreFor(client: SourcesClient, orgId: string, documentId: string): SourcesStore {
  const key = `${orgId}:${documentId}`
  let store = stores.get(key)
  if (!store) stores.set(key, (store = createSourcesStore({ client, orgId, documentId })))
  return store
}

/** The stores are made again (a hot reload, tests). */
export function resetSourcesStores(): void {
  stores.clear()
}

export function useSourcesSnapshot(store: SourcesStore): SourcesSnapshot {
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
}
