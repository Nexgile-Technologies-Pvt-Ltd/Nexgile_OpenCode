/**
 * What was decided about the requirements of the spec that the open document is of (SCP-11, `specs.scope.document`):
 * shared by the marks in the requirements document, by the checks, which say nothing of a requirement that is "not now",
 * and by the tasks document, whose lines for such a requirement get no work item. Read when the first of them asks, again
 * after a change of the board or of the text, and when the window gets the focus back.
 *
 * One store per organisation and document for the page's life. Nothing is shown when the read is refused.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { DocumentScope, PlatformClient, ScopeRequirement } from '@nexgile/platform-client'
import { notNowIds } from '@nexgile/spec-model/scope'
import type { SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { flagsStore, useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { followPlaces, groupSources, placesOfList, type SourceGroup, type SourcePlaces, type StoredAtPlace } from '../sources/model'
import { onProjectEvent } from '../versions/store'
import { SCOPE_FLAG } from './model'

export type PlacedRequirement = ScopeRequirement & StoredAtPlace

/** The requirements nobody plans work for, and how the spec is called in a task's `_Requirements:_` line. */
export interface NotNow {
  ids: ReadonlySet<string>
  slug: string
}
const NOTHING: NotNow = { ids: new Set(), slug: '' }

export interface DocumentScopeSnapshot {
  items: readonly PlacedRequirement[]
  /** Stays the same object while nothing in it changes. */
  notNow: NotNow
  /** Every place of the text on the screen; null until it is read (only the requirements document's own). */
  anchors: readonly SourceAnchor[] | null
  places: SourcePlaces
}

const EMPTY: DocumentScopeSnapshot = { items: [], notNow: NOTHING, anchors: null, places: new Map() }
/** Several events, one read. */
export const SCOPE_SETTLE_MS = 500

export interface DocumentScopeOptions {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  documentId: string
  onEvent?: typeof onProjectEvent
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
  settleMs?: number
}

export function createDocumentScope({ client, orgId, documentId, onEvent = onProjectEvent, win = typeof window === 'undefined' ? null : window, settleMs = SCOPE_SETTLE_MS }: DocumentScopeOptions) {
  let state = EMPTY
  let asked = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let followers = 0
  let stopWatch: (() => void) | null = null
  const listeners = new Set<() => void>()
  const set = (next: Partial<DocumentScopeSnapshot>) => {
    state = { ...state, ...next }
    for (const listener of [...listeners]) listener()
  }
  const refresh = async (): Promise<void> => {
    const mine = ++asked
    let read: DocumentScope
    try {
      read = await client.call('specs.scope.document', { params: { orgId, documentId } })
    } catch {
      // refused, offline or slow: what is known stays until the next read
      return
    }
    if (mine !== asked) return
    // while the switch is off, everything counts as before the board
    const items = read.enabled ? read.items.map((r) => ({ ...r, id: r.key, anchorText: r.title, anchorGone: false })) : []
    const ids = notNowIds(items)
    const isSame = state.notNow.slug === read.specSlug && state.notNow.ids.size === ids.size && [...ids].every((id) => state.notNow.ids.has(id))
    set({ items, notNow: isSame ? state.notNow : { ids, slug: read.specSlug }, places: state.anchors ? placesOfList(items, state.places, state.anchors) : state.places })
  }
  const soon = () => {
    timer ??= setTimeout(() => {
      timer = null
      void refresh()
    }, settleMs)
  }
  const watch = (projectId: string): (() => void) => {
    win?.addEventListener('focus', soon)
    const stop = onEvent(orgId, projectId, (event) => {
      // a stored text says where the requirements are now
      if (event.type === 'scope.changed' || event.type === 'goals.changed' || ((event.type === 'document.changed' || event.type === 'document.restored') && state.items.length > 0)) soon()
    })
    return () => {
      win?.removeEventListener('focus', soon)
      stop()
      if (timer) clearTimeout(timer)
      timer = null
    }
  }
  return {
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    refresh,
    /** The places of the text as it is now. */
    setText(anchors: readonly SourceAnchor[]) {
      set({ anchors, places: state.anchors ? followPlaces(state.items, state.places, state.anchors, anchors) : placesOfList(state.items, state.places, anchors) })
    },
    /** Reads it and keeps it up to date until the last one that asked for it calls the function returned. */
    follow(projectId: string): () => void {
      followers += 1
      if (followers === 1) {
        stopWatch = watch(projectId)
        void refresh()
      }
      let isOver = false
      return () => {
        if (isOver) return
        isOver = true
        followers -= 1
        if (followers > 0) return
        stopWatch?.()
        stopWatch = null
      }
    },
  }
}
export type DocumentScopeStore = ReturnType<typeof createDocumentScope>

/** The requirements by their place, in the order of the text. */
export const requirementGroups = (s: DocumentScopeSnapshot): SourceGroup<PlacedRequirement>[] => groupSources([...s.items], s.anchors ? s.places : null, s.anchors ?? [])

const stores = new Map<string, DocumentScopeStore>()
export function documentScopeFor(client: DocumentScopeOptions['client'], orgId: string, documentId: string): DocumentScopeStore {
  const key = `${orgId}:${documentId}`
  let store = stores.get(key)
  if (!store) stores.set(key, (store = createDocumentScope({ client, orgId, documentId })))
  return store
}
/** The stores are made again (a hot reload, tests). */
export const resetDocumentScope = (): void => stores.clear()

/** For the checks of a spec's document: the requirements that are "not now", and `changed` when they are other ones. Null where there is no board. */
export function followNotNow(client: DocumentScopeOptions['client'], target: { orgId: string; projectId?: string | undefined; documentId: string; specId: string | null }, changed: () => void): { notNow(): NotNow; stop(): void } | null {
  if (!target.projectId || !target.specId || !flagsStore.isOn(target.orgId, SCOPE_FLAG)) return null
  const store = documentScopeFor(client, target.orgId, target.documentId)
  let last = store.snapshot().notNow
  const stopListening = store.subscribe(() => {
    const now = store.snapshot().notNow
    if (now === last) return
    last = now
    changed()
  })
  const stopFollowing = store.follow(target.projectId)
  return {
    notNow: () => store.snapshot().notNow,
    stop: () => {
      stopListening()
      stopFollowing()
    },
  }
}

/** The requirements of the spec that are "not now", for a view of one of its documents; none for a document that is not a spec's. */
export function useNotNow(target: { orgId: string; projectId: string; documentId: string; specId: string | null }, client: Pick<PlatformClient, 'call'> = platform): NotNow {
  const { orgId, projectId, documentId, specId } = target
  const isOn = useFlag(SCOPE_FLAG, orgId) && specId !== null
  const store = documentScopeFor(client, orgId, documentId)
  useEffect(() => (isOn ? store.follow(projectId) : undefined), [isOn, projectId, store])
  const notNow = () => store.snapshot().notNow
  const known = useSyncExternalStore(store.subscribe, notNow, notNow)
  return isOn ? known : NOTHING
}
