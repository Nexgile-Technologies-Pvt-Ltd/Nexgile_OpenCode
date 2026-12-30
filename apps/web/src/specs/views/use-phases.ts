/** The phases of a project (SPC-11), read once for a page and again when one changes: the views' filters and lanes, and the item page's Phase. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { WorkItemPhase } from '@nexgile/platform-client'
import { aheadOr, lookAhead, takeAhead } from '../../shell/read-ahead'
import { changesPhases, useChoicesRound } from '../hooks/use-choices'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'

const inOrder = (items: readonly WorkItemPhase[]): WorkItemPhase[] => [...items].sort((a, b) => a.position - b.position)

/**
 * The project's phases in their order; `reload` reads them again (a phase changed) and ends when they are read. An
 * answer that comes after the answer to a later question is old, and is not shown. The third says whether they were asked for and
 * answered once: before that an empty list does not mean that the project has none. The fourth says that no read has
 * brought them yet because the server failed: then too the project may have some. What was asked for before the page was there
 * (`shell/read-ahead.ts`) is in the first draw. The fifth is how many items were taken over from before (PAS-2).
 */
export function usePhases(client: SpecsClient, orgId: string, projectId: string): [readonly WorkItemPhase[], () => Promise<void>, boolean, boolean, number] {
  const [early] = useState(() => lookAhead(client, 'phases', projectId))
  const [phases, setPhases] = useState<readonly WorkItemPhase[]>(() => inOrder(early?.items ?? []))
  const [fromPast, setFromPast] = useState(early?.itemsFromPast ?? 0)
  const [isRead, setIsRead] = useState(early !== undefined)
  const [hasFailed, setHasFailed] = useState(false)
  const asked = useRef(0)
  const shown = useRef(0)
  const reload = useCallback(async () => {
    const turn = ++asked.current
    if (turn === 1 && early) {
      shown.current = turn
      void takeAhead(client, 'phases', projectId)
      return
    }
    const read = () => client.call('specs.phases.list', { params: { orgId, projectId } })
    const answer = await (turn === 1 ? aheadOr(client, 'phases', projectId, read) : read()).catch((error: unknown) => {
      if (shown.current === 0) setHasFailed(specsProblem(error).retryable === true)
      return null
    })
    setIsRead(true)
    if (!answer || turn < shown.current) return
    shown.current = turn
    setHasFailed(false)
    setPhases(inOrder(answer.items))
    setFromPast(answer.itemsFromPast ?? 0)
  }, [client, orgId, projectId, early])
  const round = useChoicesRound(orgId, projectId, changesPhases)
  useEffect(() => void reload(), [reload, round])
  return [phases, reload, isRead, hasFailed, fromPast]
}
