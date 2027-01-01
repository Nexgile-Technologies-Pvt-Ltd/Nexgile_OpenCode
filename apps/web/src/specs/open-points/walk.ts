/**
 * EAS-3: going through the open points one after the other (`components/walk`). The address of a point says which list it is gone through in:
 * `…/open-points/OP-12?state=decided` has the filters of the list, `…?view=oddities` those of Oddities, and without any, as links have it, it is
 * the list of all that are open.
 */
import { useMemo } from 'react'
import { OPEN_POINT_LIMITS, type OpenPoint, type OpenPointDetail, type OpenPointList } from '@nexgile/platform-client'
import { navigateShell } from '../../shell/router'
import { useNoteRead } from '../components/walk/last-read'
import { pagedAround } from '../components/walk/sources'
import type { Walk, WalkRef, WalkSource, WalkState } from '../components/walk/walk-store'
import { useWalk } from '../components/walk/WalkSteps'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { odditiesPath, openPointPath, openPointsPath } from '../paths'
import { waits } from './AlikePoints'
import { countOf, pointFiltersOf, pointFiltersSearch, pointListQuery, pointProblem, type PointFilters, type PointView } from './model'

/**
 * The points of a list as they are read (QAL-2): those that wait and ask about the same sentence of a source stand below the first of them,
 * because whoever answers that one can answer them with it.
 */
export function togetherOf(points: readonly OpenPoint[]): Array<{ first: OpenPoint; others: OpenPoint[] }> {
  const groups: Array<{ first: OpenPoint; others: OpenPoint[] }> = []
  for (const point of points) {
    const group = waits(point) ? groups.find((g) => waits(g.first) && g.first.alike?.includes(point.number)) : undefined
    if (group) group.others.push(point)
    else groups.push({ first: point, others: [] })
  }
  return groups
}
/** Whoever looks for words sees each point that has them, in the order of the answers. */
export const groupsOf = (points: readonly OpenPoint[], { q }: Pick<PointFilters, 'q'>) => (q === '' ? togetherOf(points) : points.map((first) => ({ first, others: [] })))

export interface PointsWalked {
  view: PointView
  filters: PointFilters
}

export function pointsOfSearch(search: string): PointsWalked {
  const view = new URLSearchParams(search).get('view') === 'oddities' ? 'oddities' : null
  return { view, filters: pointFiltersOf(search, view) }
}

/** What stands in the address of each point of the list. */
export function searchOfPoints({ view, filters }: PointsWalked): string {
  const search = pointFiltersSearch(filters)
  return view === null ? search : `${search || '?'}${search && '&'}view=${view}`
}

/** The address of the list itself. */
export const pathOfPoints = (orgSlug: string, projectKey: string, { view, filters }: PointsWalked): string => (view === 'oddities' ? odditiesPath : openPointsPath)(orgSlug, projectKey, pointFiltersSearch(filters))

const numberOf = (key: string) => Number(key.slice('OP-'.length))
export const pointRef = ({ id, key, title }: OpenPoint): WalkRef => ({ id, key, title })

export function usePointsWalk(client: SpecsClient, org: { orgId: string; slug: string }, project: { id: string; key: string }, pointKey: string, search: string): { walk: Walk<OpenPointDetail>; state: WalkState; list: PointsWalked; back: string } {
  const { orgId, slug } = org
  const { id: projectId, key: projectKey } = project
  const list = useMemo(() => pointsOfSearch(search), [search])
  const source = useMemo((): WalkSource<OpenPointDetail> => {
    const { view, filters } = list
    const params = { orgId, projectId }
    return {
      around: pagedAround<OpenPoint>({
        read: async (cursor) => {
          const answer: OpenPointList = await client.call('specs.openPoints.list', { params, query: { ...pointListQuery(filters, cursor, view), limit: OPEN_POINT_LIMITS.page } })
          return { items: answer.items, nextCursor: answer.nextCursor, total: countOf(answer.counts, filters.state) }
        },
        refOf: pointRef,
        arrange: (points) => groupsOf(points, filters).flatMap(({ first, others }) => [first, ...others]),
      }),
      async read(ref) {
        try {
          return await client.call('specs.openPoints.get', { params: { ...params, number: numberOf(ref.key) } })
        } catch (error) {
          const found = pointProblem(error)
          if (found.gone || found.notAllowed) return null
          throw error
        }
      },
      // Back leads to the list, not through all that was read
      open: (key) => navigateShell(openPointPath(slug, projectKey, numberOf(key), search), { replace: true, byLink: true }),
    }
  }, [client, orgId, projectId, slug, projectKey, list, search])
  const [walk, state] = useWalk(source, pointKey)
  const back = pathOfPoints(slug, projectKey, list)
  useNoteRead(back, pointKey, state.key === pointKey ? state.place : null)
  return { walk, state, list, back }
}
