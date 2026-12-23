/**
 * The demands a document answers (SCP-1, `specs.documentDemands.list`), shared by the marks in its text and the Demands
 * tab of the side panel. They are read when the document opens, again after an event about demands or a stored text, and
 * when the window gets the focus back. Each follows its place in the text as people type, as the sources of a requirement
 * do (`sources/model.ts`).
 *
 * One store per organisation and document for the page's life. Nothing is shown when the read is refused.
 */
import { useSyncExternalStore } from 'react'
import type { DocumentDemand, PlatformClient } from '@nexgile/platform-client'
import type { SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { followPlaces, groupSources, placesOfList, type SourceGroup, type SourcePlaces, type StoredAtPlace } from '../sources/model'
import { onProjectEvent } from '../versions/store'

/** A demand at one place of the document. */
export type PlacedDemand = DocumentDemand & StoredAtPlace

export interface DocumentDemandsSnapshot {
  demands: readonly PlacedDemand[]
  /** Every place of the text on the screen; null until it is read. */
  anchors: readonly SourceAnchor[] | null
  places: SourcePlaces
  /** The place the tab was asked to show (`seq` grows with each ask). */
  shown: { anchor: string; seq: number } | null
}

const EMPTY: DocumentDemandsSnapshot = { demands: [], anchors: null, places: new Map(), shown: null }
/** Several events, one read. */
export const DEMANDS_SETTLE_MS = 500

export interface DocumentDemandsOptions {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  documentId: string
  onEvent?: typeof onProjectEvent
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
  settleMs?: number
}

export function createDocumentDemands({ client, orgId, documentId, onEvent = onProjectEvent, win = typeof window === 'undefined' ? null : window, settleMs = DEMANDS_SETTLE_MS }: DocumentDemandsOptions) {
  let state = EMPTY
  let seq = 0
  let asked = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  const listeners = new Set<() => void>()
  const set = (next: Partial<DocumentDemandsSnapshot>) => {
    state = { ...state, ...next }
    for (const listener of [...listeners]) listener()
  }
  const refresh = async (): Promise<void> => {
    const mine = ++asked
    let items: readonly DocumentDemand[]
    try {
      items = (await client.call('specs.documentDemands.list', { params: { orgId, documentId } })).items
    } catch {
      // refused, offline or slow: what is shown stays until the next read
      return
    }
    if (mine !== asked) return
    const demands = items.map((d) => ({ ...d, id: `${d.demandId} ${d.anchor}`, anchorGone: false }))
    set({ demands, places: state.anchors ? placesOfList(demands, state.places, state.anchors) : state.places })
  }
  const soon = () => {
    timer ??= setTimeout(() => {
      timer = null
      void refresh()
    }, settleMs)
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
      set({ anchors, places: state.anchors ? followPlaces(state.demands, state.places, state.anchors, anchors) : placesOfList(state.demands, state.places, anchors) })
    },
    show: (anchor: string) => set({ shown: { anchor, seq: ++seq } }),
    /** Keeps the list up to date; the function returned stops it. */
    watch(projectId: string): () => void {
      win?.addEventListener('focus', soon)
      const stop = onEvent(orgId, projectId, (event) => {
        // an answered demand shows its state here; a stored text says where its places are now
        if (event.verb.startsWith('specs.demand') || (event.type === 'document.changed' && event.documentId === documentId && state.demands.length > 0)) soon()
      })
      return () => {
        win?.removeEventListener('focus', soon)
        stop()
        if (timer) clearTimeout(timer)
        timer = null
      }
    },
  }
}
export type DocumentDemandsStore = ReturnType<typeof createDocumentDemands>

/** The demands of `status` by their place, in the order of the text. */
export const demandGroups = (s: DocumentDemandsSnapshot, status: DocumentDemand['status']): SourceGroup<PlacedDemand>[] =>
  groupSources(
    s.demands.filter((d) => d.status === status),
    s.anchors ? s.places : null,
    s.anchors ?? [],
  )

const stores = new Map<string, DocumentDemandsStore>()
export function documentDemandsFor(client: DocumentDemandsOptions['client'], orgId: string, documentId: string): DocumentDemandsStore {
  const key = `${orgId}:${documentId}`
  let store = stores.get(key)
  if (!store) stores.set(key, (store = createDocumentDemands({ client, orgId, documentId })))
  return store
}
/** The stores are made again (a hot reload, tests). */
export const resetDocumentDemands = (): void => stores.clear()

export const useDocumentDemandsSnapshot = (store: DocumentDemandsStore): DocumentDemandsSnapshot => useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
