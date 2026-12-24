/** The phases of a project (SPC-11), read once for a page: the views' filters and lanes, and the item page's Phase. */
import { useCallback, useEffect, useState } from 'react'
import type { WorkItemPhase } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'

/** The project's phases in their order; `reload` reads them again (a phase changed). */
export function usePhases(client: SpecsClient, orgId: string, projectId: string): [readonly WorkItemPhase[], () => void] {
  const [phases, setPhases] = useState<readonly WorkItemPhase[]>([])
  const reload = useCallback(() => {
    void client.call('specs.phases.list', { params: { orgId, projectId } }).then(
      (answer) => setPhases([...answer.items].sort((a, b) => a.position - b.position)),
      () => {},
    )
  }, [client, orgId, projectId])
  useEffect(reload, [reload])
  return [phases, reload]
}
