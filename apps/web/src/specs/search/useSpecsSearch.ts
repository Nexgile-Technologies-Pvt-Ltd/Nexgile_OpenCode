/**
 * The search of the box and the page (SPC-14): `GET …/specs-search` 200 ms after the query last changed, the call
 * before it cancelled, so the results are always those of the words on screen. The page reads more with `more()`
 * (the next 50, up to the API's ten pages). A search is never retried (`retry: false`): one stopped at 3 s says so
 * at once, and the next key press searches again.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SearchEverywhereItem, SpecsSearchNamed, SpecsSearchResult } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { SEARCH_DEBOUNCE_MS, searchProblem } from './model'

export interface SpecsSearchState {
  /** The query these results are for ('' when nothing is searched). */
  query: string
  status: 'idle' | 'loading' | 'done' | 'error'
  items: SpecsSearchResult[]
  /** What has the words as its name (the first page says it). */
  named: SpecsSearchNamed[]
  /** EAS-5: the first of three kinds, in place of the two above. */
  found?: SearchEverywhereItem[]
  /** Nothing was found: the search that a mistyped one was probably meant to be. */
  instead: string | null
  /** Nothing holds all of the words: `items` hold the most of them. */
  partly: boolean
  nextCursor: string | null
  problem: SpecsProblem | null
  /** `more()` is reading the next page. */
  loadingMore: boolean
}

export const IDLE_SEARCH: SpecsSearchState = { query: '', status: 'idle', items: [], named: [], instead: null, partly: false, nextCursor: null, problem: null, loadingMore: false }

const aborted = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

export function useSpecsSearch(orgId: string, query: string, options: { limit: number; client: SpecsClient; debounceMs?: number; /** RPL-7: one of a project's places, for the state of each feature there. */ place?: string | null }): SpecsSearchState & { more(): void; retry(): void } {
  const { limit, client, debounceMs = SEARCH_DEBOUNCE_MS, place = null } = options
  const [state, setState] = useState<SpecsSearchState>(IDLE_SEARCH)
  const [round, setRound] = useState(0)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => {
    controller.current?.abort()
    if (query === '') {
      setState(IDLE_SEARCH)
      return
    }
    // the results shown stay until the new ones arrive (no flash of an empty list while typing)
    setState(prev => ({ ...prev, status: 'loading', problem: null, loadingMore: false }))
    const ac = new AbortController()
    controller.current = ac
    const timer = setTimeout(() => {
      client.call('specs.search.query', { params: { orgId }, query: { q: query, limit, partly: 'true', ...(place ? { place } : {}) } }, { signal: ac.signal, retry: false }).then(
        page => {
          if (!ac.signal.aborted) setState({ query, status: 'done', items: page.items, named: page.named ?? [], instead: page.instead ?? null, partly: page.partly ?? false, nextCursor: page.nextCursor, problem: null, loadingMore: false })
        },
        error => {
          if (!ac.signal.aborted && !aborted(error)) setState({ query, status: 'error', items: [], named: [], instead: null, partly: false, nextCursor: null, problem: searchProblem(error), loadingMore: false })
        },
      )
    }, debounceMs)
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [client, debounceMs, limit, orgId, place, query, round])

  const more = useCallback(() => {
    const cursor = state.nextCursor
    if (!cursor || state.loadingMore || state.status !== 'done') return
    const ac = controller.current ?? new AbortController()
    setState(prev => ({ ...prev, loadingMore: true }))
    client.call('specs.search.query', { params: { orgId }, query: { q: state.query, limit, cursor, partly: 'true', ...(place ? { place } : {}) } }, { signal: ac.signal, retry: false }).then(
      page => {
        if (!ac.signal.aborted) setState(prev => (prev.query === state.query ? { ...prev, items: [...prev.items, ...page.items], nextCursor: page.nextCursor, loadingMore: false } : prev))
      },
      error => {
        if (!ac.signal.aborted && !aborted(error)) setState(prev => (prev.query === state.query ? { ...prev, loadingMore: false, problem: searchProblem(error) } : prev))
      },
    )
  }, [client, limit, orgId, place, state.loadingMore, state.nextCursor, state.query, state.status])

  const retry = useCallback(() => setRound(r => r + 1), [])
  return { ...state, more, retry }
}
