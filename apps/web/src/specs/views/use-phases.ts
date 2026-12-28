/** The phases of a project (SPC-11), read once for a page: the views' filters and lanes, and the item page's Phase. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { WorkItemPhase } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'

/**
 * The project's phases in their order; `reload` reads them again (a phase changed) and ends when they are read. An
 * answer that comes after the answer to a later question is old, and is not shown. The third says whether they were asked for and
 * answered once: before that an empty list does not mean that the project has none.
 */
export function usePhases(client: SpecsClient, orgId: string, projectId: string): [readonly WorkItemPhase[], () => Promise<void>, boolean] {
  const [phases, setPhases] = useState<readonly WorkItemPhase[]>([])
  const [isRead, setIsRead] = useState(false)
  const asked = useRef(0)
  const shown = useRef(0)
  const reload = useCallback(async () => {
    const turn = ++asked.current
    const answer = await client.call('specs.phases.list', { params: { orgId, projectId } }).catch(() => null)
    setIsRead(true)
    if (!answer || turn < shown.current) return
    shown.current = turn
    setPhases([...answer.items].sort((a, b) => a.position - b.position))
  }, [client, orgId, projectId])
  useEffect(() => void reload(), [reload])
  return [phases, reload, isRead]
}
