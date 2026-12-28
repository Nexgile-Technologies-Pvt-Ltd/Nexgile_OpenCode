/** LRN-2: how often the skills of a project are used. Whoever shows them goes on without the numbers when they cannot be read. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SkillUseList } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'

export type SkillUsesState = { status: 'loading'; uses: null } | { status: 'ready'; uses: SkillUseList } | { status: 'error'; uses: null }

export function useSkillUses(client: SpecsClient, orgId: string, projectId: string, isWanted = true): { state: SkillUsesState; reload(): void } {
  const [state, setState] = useState<SkillUsesState>({ status: 'loading', uses: null })
  const newest = useRef(0)
  const reload = useCallback(() => {
    const mine = ++newest.current
    client.call('specs.skills.uses', { params: { orgId, projectId } }).then(
      (uses) => {
        if (mine === newest.current) setState({ status: 'ready', uses })
      },
      () => {
        // Numbers of a moment ago are better than none
        if (mine === newest.current) setState((now) => (now.status === 'ready' ? now : { status: 'error', uses: null }))
      },
    )
  }, [client, orgId, projectId])
  useEffect(() => {
    if (!isWanted) return
    const turn = newest
    reload()
    return () => void turn.current++
  }, [reload, isWanted])
  return { state, reload }
}
