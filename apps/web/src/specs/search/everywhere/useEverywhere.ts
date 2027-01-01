/**
 * What the page with the tabs reads. `useEverywhere`: `GET …/specs-search/everywhere` 200 ms after the words last changed, and at once after a
 * choice beside them; the call before it is given up, so the results are always those of what stands on the screen. While another tab is read,
 * those of its kind that were found already stay. A search is never tried again by itself: one that took too long says so.
 *
 * `useCodeSearch`: the code of one project, which the machine of its agent searches. When it sleeps, `wake` starts it and the search goes on by
 * itself as soon as it answers.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SearchCodePage, SearchEverywhereItem, SearchEverywherePage } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import type { SpecsProblem } from '../../specs-errors'
import { SEARCH_DEBOUNCE_MS, searchProblem } from '../model'
import { ofTab, type PageTab } from './model'

/** Results that a tab reads at a time. */
export const TAB_RESULTS = 25

export interface EverywhereAsk {
  /** With the project as `project:KEY`. */
  q: string
  tab: PageTab
  since: number | null
  /** RPL-7: one of the project's places, for the state of each feature there. */
  place: string | null
}

export interface EverywhereState {
  /** What these results are for: '' while nothing was searched. */
  q: string
  tab: PageTab
  since: number | null
  status: 'idle' | 'loading' | 'done' | 'error'
  page: Omit<SearchEverywherePage, 'items' | 'nextCursor'> | null
  items: SearchEverywhereItem[]
  nextCursor: string | null
  problem: SpecsProblem | null
  loadingMore: boolean
}

const IDLE: EverywhereState = { q: '', tab: 'all', since: null, status: 'idle', page: null, items: [], nextCursor: null, problem: null, loadingMore: false }

const aborted = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

export function useEverywhere(orgId: string, ask: EverywhereAsk, client: SpecsClient, debounceMs = SEARCH_DEBOUNCE_MS): EverywhereState & { more(): void; retry(): void } {
  const { q, tab, since, place } = ask
  const [state, setState] = useState<EverywhereState>(IDLE)
  const [round, setRound] = useState(0)
  const controller = useRef<AbortController | null>(null)
  const read = useCallback(
    (cursor: string | null, signal: AbortSignal) =>
      client.call(
        'specs.search.everywhere',
        {
          params: { orgId },
          query: { q, partly: 'true', ...(tab === 'all' || tab === 'code' ? {} : { tab, limit: TAB_RESULTS }), ...(since === null ? {} : { since }), ...(place ? { place } : {}), ...(cursor ? { cursor } : {}) },
        },
        { signal, retry: false },
      ),
    [client, orgId, place, q, since, tab],
  )
  /** The words that were read last; null before the first. */
  const asked = useRef<string | null>(null)
  useEffect(() => {
    controller.current?.abort()
    if (q === '') {
      asked.current = ''
      setState(IDLE)
      return
    }
    setState((prev) => ({ ...prev, tab, status: 'loading', problem: null, loadingMore: false, nextCursor: null, items: prev.tab === tab ? prev.items : ofTab(prev.items, tab) }))
    const ac = new AbortController()
    controller.current = ac
    const wait = asked.current === q || asked.current === null ? 0 : debounceMs
    const timer = setTimeout(() => {
      asked.current = q
      read(null, ac.signal).then(
        ({ items, nextCursor, ...page }) => {
          if (!ac.signal.aborted) setState({ q, tab, since, status: 'done', page, items, nextCursor, problem: null, loadingMore: false })
        },
        (error) => {
          if (!ac.signal.aborted && !aborted(error)) setState({ ...IDLE, q, tab, since, status: 'error', problem: searchProblem(error) })
        },
      )
    }, wait)
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [debounceMs, q, read, round, since, tab])

  const more = useCallback(() => {
    const cursor = state.nextCursor
    if (!cursor || state.loadingMore || state.status !== 'done') return
    const ac = controller.current ?? new AbortController()
    setState((prev) => ({ ...prev, loadingMore: true, problem: null }))
    read(cursor, ac.signal).then(
      (page) => {
        if (!ac.signal.aborted) setState((prev) => ({ ...prev, items: [...prev.items, ...page.items], nextCursor: page.nextCursor, loadingMore: false }))
      },
      (error) => {
        if (!ac.signal.aborted && !aborted(error)) setState((prev) => ({ ...prev, loadingMore: false, problem: searchProblem(error) }))
      },
    )
  }, [read, state.loadingMore, state.nextCursor, state.status])

  const retry = useCallback(() => setRound((r) => r + 1), [])
  return { ...state, more, retry }
}

/** How often a machine that was just started is asked again, and for how long. */
export const WAKING_MS = 5_000
export const WAKES_FOR_MS = 4 * 60_000

export interface CodeState {
  status: 'idle' | 'loading' | 'done' | 'error'
  page: SearchCodePage | null
  problem: SpecsProblem | null
  /** The machine was started and does not answer yet. */
  waking: boolean
}

const NO_CODE: CodeState = { status: 'idle', page: null, problem: null, waking: false }

/** `words`: without the filters, which say nothing of code. null: not asked for now. */
export function useCodeSearch(orgId: string, projectId: string | null, words: string | null, client: SpecsClient, debounceMs = SEARCH_DEBOUNCE_MS): CodeState & { retry(): void; wake(): void } {
  const [state, setState] = useState<CodeState>(NO_CODE)
  const [round, setRound] = useState(0)
  const wakesUntil = useRef(0)
  useEffect(() => {
    if (!projectId || !words) {
      setState(NO_CODE)
      return
    }
    const ac = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    setState((prev) => ({ ...prev, status: prev.waking ? prev.status : 'loading', problem: null }))
    const ask = () =>
      client.call('specs.search.code', { params: { orgId, projectId }, query: { q: words } }, { signal: ac.signal, retry: false }).then(
        (page) => {
          if (ac.signal.aborted) return
          const waking = (page.state === 'asleep' || page.state === 'no_answer' || page.machine !== undefined) && Date.now() < wakesUntil.current
          setState({ status: 'done', page, problem: null, waking })
          if (waking) timer = setTimeout(ask, WAKING_MS)
        },
        (error) => {
          if (!ac.signal.aborted && !aborted(error)) setState({ status: 'error', page: null, problem: searchProblem(error), waking: false })
        },
      )
    timer = setTimeout(ask, debounceMs)
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [client, debounceMs, orgId, projectId, round, words])
  const retry = useCallback(() => setRound((r) => r + 1), [])
  const wake = useCallback(() => {
    if (!projectId) return
    setState((prev) => ({ ...prev, waking: true, problem: null }))
    client.call('specs.codeRepositories.read', { params: { orgId, projectId }, body: {} }, { retry: false }).then(
      () => {
        wakesUntil.current = Date.now() + WAKES_FOR_MS
        setRound((r) => r + 1)
      },
      (error) => setState((prev) => ({ ...prev, waking: false, problem: searchProblem(error) })),
    )
  }, [client, orgId, projectId])
  return { ...state, retry, wake }
}
