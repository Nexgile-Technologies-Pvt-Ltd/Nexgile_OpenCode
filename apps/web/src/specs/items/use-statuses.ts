/**
 * WI-4: the project's work item statuses for a page (the views, the item page, the settings screen).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { WorkItemStatusList } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { rememberStatusOrder } from './statuses'

/**
 * The project's statuses (its own, or the built-in ones); null until read. `reload` reads them again (the project's
 * events say something changed). A failed read keeps what was read, or gives the built-in words when nothing was.
 */
export function useProjectStatuses(client: SpecsClient, orgId: string, projectId: string): [WorkItemStatusList | null, () => void] {
  const [statuses, setStatuses] = useState<WorkItemStatusList | null>(null)
  const round = useRef(0)
  const reload = useCallback(() => {
    const mine = ++round.current
    void client.call('specs.workItemStatuses.list', { params: { orgId, projectId } }).then(
      (answer) => {
        // one that was asked for earlier and answers later knows less
        if (mine !== round.current) return
        rememberStatusOrder(answer)
        setStatuses(answer)
      },
      // a failed read: the built-in words, so the views do not wait for ever (what was read before stays)
      () => setStatuses((s) => s ?? { projectId, custom: false, revision: 'builtin', items: [] }),
    )
  }, [client, orgId, projectId])
  useEffect(reload, [reload])
  return [statuses, reload]
}
