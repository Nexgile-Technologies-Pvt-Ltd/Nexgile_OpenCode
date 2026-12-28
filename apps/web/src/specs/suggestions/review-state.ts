/**
 * EDT-2: the filters the Suggestions panel and the review bar share, one store per open document. It starts from the
 * page's address (`?author=`, `?source=`, `?chat=`, `?drift=`, `?job=`) and writes each change back into it (`replaceState`,
 * the other parameters kept), so a reload keeps the filter and Next document carries it on. A chat's link followed
 * while the document is open (EDT-1.2) names the chat again.
 *
 * The store lives while the panel or the bar shows (`retain`); a document opened again later starts from its address.
 */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useShellSearch } from '../../shell/router'
import { chatFilterOf, jobFilterOf } from './panel-model'
import { filtersKeyOf, reviewFiltersOf, withReviewFilters, type ReviewFilters } from './review-model'

export interface ReviewState {
  filters: ReviewFilters
  /** The chosen author's name, for the filter's option once none of their suggestions is pending here. */
  authorName: string | null
}

export interface ReviewStore {
  get(): ReviewState
  set(patch: Partial<ReviewFilters>, authorName?: string | null): void
  subscribe(listener: () => void): () => void
  /** Keeps the store while a panel or bar shows; the function returned lets it go. */
  retain(): () => void
}

export interface ReviewStoreOptions {
  /** Writes the filters into the page's address. */
  write?: (filters: ReviewFilters) => void
  /** Called when the last holder let it go. */
  onRelease?: () => void
}

export function createReviewStore(initial: ReviewFilters, options: ReviewStoreOptions = {}): ReviewStore {
  let state: ReviewState = { filters: initial, authorName: null }
  const listeners = new Set<() => void>()
  let holders = 0
  return {
    get: () => state,
    set(patch, authorName) {
      const filters = { ...state.filters, ...patch }
      const name = filters.author === null ? null : authorName !== undefined ? authorName : filters.author === state.filters.author ? state.authorName : null
      if (filtersKeyOf(filters) === filtersKeyOf(state.filters) && name === state.authorName) return
      state = { filters, authorName: name }
      options.write?.(filters)
      for (const l of [...listeners]) l()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    retain() {
      holders++
      let released = false
      return () => {
        if (released) return
        released = true
        holders--
        if (holders === 0) options.onRelease?.()
      }
    },
  }
}

/** Writes the filters into the address, keeping its path, other parameters and history state. */
export function writeFiltersToAddress(filters: ReviewFilters): void {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  const search = withReviewFilters(url.search, filters)
  if (search === url.search) return
  window.history.replaceState(window.history.state, '', `${url.pathname}${search}${url.hash}`)
}

const stores = new Map<string, ReviewStore>()

/** The store of an open document's filters (made from the address the first time). */
export function reviewStoreFor(documentId: string): ReviewStore {
  let store = stores.get(documentId)
  if (!store) {
    const made: ReviewStore = createReviewStore(reviewFiltersOf(typeof window === 'undefined' ? '' : window.location.search), {
      write: writeFiltersToAddress,
      onRelease: () => {
        if (stores.get(documentId) === made) stores.delete(documentId)
      },
    })
    store = made
    stores.set(documentId, store)
  }
  return store
}

/** The filters of the document open in the page, for the panel and the bar; re-renders when they change. */
export function useReviewStore(documentId: string, given?: ReviewStore): ReviewState & { store: ReviewStore } {
  const store = useMemo(() => given ?? reviewStoreFor(documentId), [documentId, given])
  useEffect(() => {
    const release = store.retain()
    // a holder that comes back (React's checks run effects twice) finds the same store again
    if (!given && !stores.has(documentId)) stores.set(documentId, store)
    return release
  }, [documentId, given, store])
  const state = useSyncExternalStore(store.subscribe, store.get, store.get)
  // EDT-1.2: a chat's link to this document while it is open names the chat in the address, and that of an answer for several differences its job
  const search = useShellSearch()
  const searched = useRef(search)
  useEffect(() => {
    if (search === searched.current) return
    searched.current = search
    const chat = chatFilterOf(search)
    const job = jobFilterOf(search)
    if (chat !== null || job !== null) store.set({ chat, job })
  }, [search, store])
  return { ...state, store }
}
