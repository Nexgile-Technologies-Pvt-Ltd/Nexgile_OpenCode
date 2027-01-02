/** DFT-6: the list of differences as it is now, kept up to date while it is shown, with the pages behind the first one. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DifferenceOverview, DifferenceOverviewQuery } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useMoreAgain } from '../../shell/kept-place'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { usePutCounts } from './counts'
import { withMore, type ListAddress } from './list-model'

/** Beside the project's events, for a stream that is cut off. */
const REFRESH_MS = 60_000

export interface OverviewNow {
  /** Its numbers and its last check stay when another view is chosen; `items` is null until that one's lines are there. */
  overview: DifferenceOverview | null
  /** While other words are searched, the lines of the last ones stay. */
  items: DifferenceOverview['items'] | null
  /** The words that `items` were searched with. */
  foundWith: string
  /** Why it could not be read the last time. What was read before stays. */
  problem: SpecsProblem | null
  isReading: boolean
  isReadingMore: boolean
  reload(): Promise<void>
  more(): Promise<void>
}

type Asked = Pick<ListAddress, 'show' | 'found' | 'q'>
type State = Pick<OverviewNow, 'overview' | 'problem' | 'isReading' | 'isReadingMore' | 'foundWith'> & { of: string; readFor: string | null; readView: string | null }

const queryOf = ({ show, found, q }: Asked): DifferenceOverviewQuery => ({ show, ...(found === null ? {} : { foundIn: found }), ...(q === '' ? {} : { q }) })

export function useOverview(client: SpecsClient, orgId: string, projectId: string, { show, found, q }: Asked): OverviewNow {
  const view = `${orgId}:${projectId}:${show}:${found}`
  const of = `${view}:${q}`
  const [state, setState] = useState<State>({ of, readFor: null, readView: null, foundWith: q, overview: null, problem: null, isReading: true, isReadingMore: false })
  const putCounts = usePutCounts(orgId, projectId)
  /** The newest read: an answer that was asked for before it and comes later is old. */
  const asked = useRef(0)
  const wanted = useRef(of)
  wanted.current = of
  /** How many pages were open, so that reading again does not close them. */
  const pages = useRef(1)
  const reload = useCallback(async () => {
    const mine = ++asked.current
    const isLatest = () => mine === asked.current && wanted.current === of
    setState((was) => (was.of === of ? { ...was, isReading: true } : { ...was, of, problem: null, isReading: true }))
    try {
      const params = { orgId, projectId }
      let overview = await client.call('specs.differences.overview', { params, query: queryOf({ show, found, q }) })
      for (let page = 1; page < pages.current && overview.nextCursor && isLatest(); page++) {
        const next = await client.call('specs.differences.overview', { params, query: { ...queryOf({ show, found, q }), cursor: overview.nextCursor } })
        overview = { ...overview, items: withMore(overview.items, next.items), nextCursor: next.nextCursor }
      }
      if (!isLatest()) return
      putCounts(overview.counts)
      setState({ of, readFor: of, readView: view, foundWith: q, overview, problem: null, isReading: false, isReadingMore: false })
    } catch (error) {
      if (isLatest()) setState((was) => ({ ...was, problem: specsProblem(error), isReading: false, isReadingMore: false }))
    }
  }, [client, orgId, projectId, show, found, q, view, of, putCounts])
  const cursor = state.readFor === of ? state.overview?.nextCursor : undefined
  const more = useCallback(async () => {
    if (!cursor) return
    const mine = asked.current
    setState((was) => ({ ...was, isReadingMore: true, problem: null }))
    try {
      const next = await client.call('specs.differences.overview', { params: { orgId, projectId }, query: { ...queryOf({ show, found, q }), cursor } })
      // it was read again meanwhile: the button is there again
      if (mine !== asked.current) return
      pages.current++
      setState((was) => (was.overview ? { ...was, isReadingMore: false, overview: { ...was.overview, items: withMore(was.overview.items, next.items), nextCursor: next.nextCursor } } : was))
    } catch (error) {
      if (mine === asked.current) setState((was) => ({ ...was, problem: specsProblem(error), isReadingMore: false }))
    }
  }, [client, orgId, projectId, show, found, q, cursor])
  useEffect(() => {
    pages.current = 1
    void reload()
  }, [reload])
  useProjectEvents(orgId, projectId, () => void reload())
  usePeriodicRefresh(() => void reload(), REFRESH_MS)
  const { overview, problem, isReading, isReadingMore, readView, foundWith } = state
  useMoreAgain('differences', state.readFor === of ? overview!.items.length : null, cursor && !isReading && !isReadingMore && problem === null ? () => void more() : null)
  return { overview, items: readView === view ? overview!.items : null, foundWith, problem, isReading, isReadingMore, reload, more }
}
