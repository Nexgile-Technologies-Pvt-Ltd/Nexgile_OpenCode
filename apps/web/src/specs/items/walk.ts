/**
 * EAS-3: going through work items on their own page. The lists of work items are put in order by the page that shows them, with groups, lanes and
 * phases, so that page hands its items on (`components/walk/sources.ts`), and they are gone through as they stood there.
 */
import { useMemo } from 'react'
import type { WorkItemDetail } from '@nexgile/platform-client'
import { navigateShell } from '../../shell/router'
import { aroundHanded, handOn, useHandedOn } from '../components/walk/sources'
import type { Walk, WalkSource, WalkState } from '../components/walk/walk-store'
import { useWalk } from '../components/walk/WalkSteps'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { workItemPath } from '../paths'
import { projectKeyOf } from '../views/cells'
import { workItemProblem } from './errors'

/** `isWalk`: a list handed its items on. */
export function useItemsWalk(client: SpecsClient, org: { orgId: string; slug: string }, itemKey: string): { walk: Walk<WorkItemDetail>; state: WalkState; isWalk: boolean } {
  const { orgId, slug } = org
  const handed = useHandedOn(itemKey)
  const source = useMemo((): WalkSource<WorkItemDetail> => {
    const gone = new Set<string>()
    return {
      around: async (at) => (handed ? aroundHanded(handed, gone, at) : { total: 0, ahead: 0, isIn: false, previous: [], next: [] }),
      async read(ref) {
        try {
          return await client.call('specs.workItems.get', { params: { orgId, key: ref.key } })
        } catch (error) {
          const found = workItemProblem(error)
          if (!found.gone && !found.notAllowed) throw error
          gone.add(ref.key)
          return null
        }
      },
      // Back leads to the list, not through all that was read
      open: (key) => navigateShell(workItemPath(slug, projectKeyOf(key), key), { replace: true, byLink: true, ...(handed ? { state: handOn(handed.refs, key, handed) } : {}) }),
    }
  }, [client, orgId, slug, handed])
  const [walk, state] = useWalk(source, itemKey)
  return { walk, state, isWalk: handed !== null }
}
