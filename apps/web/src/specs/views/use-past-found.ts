import { useEffect, useState } from 'react'
import type { TableClient } from './model/table-store'
import { narrows } from './model/from-past'
import { viewSearch, withTimeZone, EMPTY_VIEW_STATE, type ViewFilters } from './model/query-url'

/**
 * How many items from before the line that stands for them names (PAS-2): all of them, or those that match what the person filters by,
 * which is counted on its own. Null while it is counted.
 */
export function usePastFound(client: TableClient, orgId: string, projectId: string | null, filters: ViewFilters, all: number): number | null {
  const { fromPast: _, ...others } = filters
  const isNarrow = projectId !== null && all > 0 && narrows(others)
  // the filters as the address writes them: the same ones in a new object ask nothing again
  const asked = isNarrow ? `${all} ${viewSearch({ ...EMPTY_VIEW_STATE, filters: others })}` : null
  const [found, setFound] = useState<{ asked: string; count: number | null } | null>(null)
  useEffect(() => {
    if (asked === null || projectId === null) return
    let isCurrent = true
    client.call('specs.workItems.groups', { params: { orgId, projectId }, query: withTimeZone({ ...others, fromPast: 'only', groupBy: 'status' }) as never }).then(
      (answer) => isCurrent && setFound({ asked, count: answer.total }),
      // the line then names all of them
      () => isCurrent && setFound({ asked, count: null }),
    )
    return () => {
      isCurrent = false
    }
    // `asked` holds the filters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, orgId, projectId, asked])
  if (asked === null) return all
  return found?.asked === asked ? (found.count ?? all) : null
}
