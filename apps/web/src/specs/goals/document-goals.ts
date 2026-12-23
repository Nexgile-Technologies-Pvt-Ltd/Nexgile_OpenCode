/**
 * The goals of the project as the open document needs them (SCP-14, `specs.goals.document`): shared by the marks beside
 * the requirements, by the dialog **Goals** of the toolbar, and by the notice above a product document whose goal
 * changed. Read when the first of them asks, again after a change of a goal, a link or the text, and when the window gets
 * the focus back.
 *
 * One store per organisation and document for the page's life. Nothing is shown when the read is refused, in a project
 * without a goal that has an ID, and while the switch is off.
 */
import { useSyncExternalStore } from 'react'
import type { DocumentGoals, GoalLink, PlatformClient } from '@nexgile/platform-client'
import type { SourceAnchor } from '@nexgile/spec-model/source-anchors'
import { followPlaces, groupSources, placesOfList, type SourceGroup, type SourcePlaces, type StoredAtPlace } from '../sources/model'
import { onProjectEvent } from '../versions/store'

export type DocumentGoal = DocumentGoals['goals'][number]
/** A requirement of the document with its goals. */
export type PlacedGoals = StoredAtPlace & { links: readonly GoalLink[] }

export interface DocumentGoalsSnapshot {
  goals: readonly DocumentGoal[]
  items: readonly PlacedGoals[]
  /** Every place of the text on the screen; null until it is read. */
  anchors: readonly SourceAnchor[] | null
  places: SourcePlaces
}
const EMPTY: DocumentGoalsSnapshot = { goals: [], items: [], anchors: null, places: new Map() }
/** Several events, one read. */
export const GOALS_SETTLE_MS = 500

export interface DocumentGoalsOptions {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  documentId: string
  onEvent?: typeof onProjectEvent
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null
  settleMs?: number
}

export function createDocumentGoals({ client, orgId, documentId, onEvent = onProjectEvent, win = typeof window === 'undefined' ? null : window, settleMs = GOALS_SETTLE_MS }: DocumentGoalsOptions) {
  let state = EMPTY
  let asked = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let followers = 0
  let stopWatch: (() => void) | null = null
  const listeners = new Set<() => void>()
  const set = (next: Partial<DocumentGoalsSnapshot>) => {
    state = { ...state, ...next }
    for (const listener of [...listeners]) listener()
  }
  const refresh = async (): Promise<void> => {
    const mine = ++asked
    let read: DocumentGoals
    try {
      read = await client.call('specs.goals.document', { params: { orgId, documentId } })
    } catch {
      // refused, offline or slow: what is known stays until the next read
      return
    }
    if (mine !== asked) return
    const goals = read.enabled ? read.goals : []
    // most projects have none: nothing is drawn again for them
    if (goals.length === 0 && state.goals.length === 0) return
    const items = read.enabled ? read.items.map((r) => ({ id: r.anchor, anchor: r.anchor, anchorText: r.title, anchorGone: false, links: r.links })) : []
    set({ goals, items, places: state.anchors ? placesOfList(items, state.places, state.anchors) : state.places })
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
      if (event.type === 'goals.changed' || ((event.type === 'document.changed' || event.type === 'document.restored') && state.items.length > 0)) soon()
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
export type DocumentGoalsStore = ReturnType<typeof createDocumentGoals>

/** The requirements with goals by their place, in the order of the text. */
export const goalGroups = (s: DocumentGoalsSnapshot): SourceGroup<PlacedGoals>[] => groupSources([...s.items], s.anchors ? s.places : null, s.anchors ?? [])

/** Where each requirement with goals stands in the text now: its stored ID, by the ID the text has for it. */
export function storedAnchors(s: DocumentGoalsSnapshot): Map<string, PlacedGoals> {
  return new Map(goalGroups(s).flatMap((g) => (g.sources[0] ? [[g.anchor, g.sources[0]] as const] : [])))
}

const stores = new Map<string, DocumentGoalsStore>()
export function documentGoalsFor(client: DocumentGoalsOptions['client'], orgId: string, documentId: string): DocumentGoalsStore {
  const key = `${orgId}:${documentId}`
  let store = stores.get(key)
  if (!store) stores.set(key, (store = createDocumentGoals({ client, orgId, documentId })))
  return store
}
/** The stores are made again (a hot reload, tests). */
export const resetDocumentGoals = (): void => stores.clear()

export const useDocumentGoalsSnapshot = (store: DocumentGoalsStore): DocumentGoalsSnapshot => useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
