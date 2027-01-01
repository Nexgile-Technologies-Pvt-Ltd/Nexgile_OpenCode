/** What of a creation would go out now, asked of its workspace (SHW-3). A workspace that sleeps is left alone until somebody wakes it. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PublicationLook } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import type { AgentsProblem } from '../agents/agents-errors'
import { publishProblem } from './published-model'
import type { VisitClient } from './visit'

export type LookState =
  | { status: 'none' }
  | { status: 'looking' }
  /** The workspace wakes up. */
  | { status: 'starting' }
  | { status: 'asleep' }
  | { status: 'ready'; look: PublicationLook }
  | { status: 'problem'; problem: AgentsProblem; isGone: boolean }

const AGAIN_MS = 3_000
/** A workspace that did not come up in this time does not come up. */
const MOST_MS = 180_000

export interface CreationLook {
  state: LookState
  ask(wakes: boolean): void
  /** What the platform said about it beside, such as the keys that it found. */
  set(change: (look: PublicationLook) => PublicationLook): void
}

export function useLook(client: VisitClient, of: { orgId: string; workspaceId: string; creationId: string } | null, wakesAtOnce: boolean): CreationLook {
  const [state, setState] = useState<LookState>({ status: 'none' })
  const run = useRef(0)
  const { orgId, workspaceId, creationId } = of ?? {}
  const ask = useCallback((wakes: boolean) => {
    if (orgId === undefined || workspaceId === undefined || creationId === undefined) return
    const mine = ++run.current
    const isMine = () => run.current === mine
    const until = Date.now() + MOST_MS
    const once = async (): Promise<void> => {
      try {
        const answer = await client.call('publications.look', { params: { orgId, workspaceId }, body: { creationId, wake: wakes } })
        if (!isMine()) return
        if (answer.state === 'ready') return setState({ status: 'ready', look: answer.look })
        if (answer.state === 'asleep') return setState({ status: 'asleep' })
        if (Date.now() > until) return setState({ status: 'problem', problem: { key: 'cloud.published.problem.noAnswer' }, isGone: false })
        setState({ status: 'starting' })
        setTimeout(() => { if (isMine()) void once() }, AGAIN_MS)
      } catch (error) {
        if (!isMine()) return
        const problem = publishProblem(error)
        const isGone = codeOf(error) === 'not_found'
        if (!problem.silent) setState({ status: 'problem', problem: isGone ? { key: 'cloud.published.problem.gone' } : problem, isGone })
      }
    }
    setState((was) => (was.status === 'ready' ? was : { status: 'looking' }))
    void once()
  }, [client, creationId, orgId, workspaceId])
  useEffect(() => {
    if (orgId === undefined) return setState({ status: 'none' })
    ask(wakesAtOnce)
    // Somebody who changed the creation in another tab comes back to what is there now
    const onVisible = () => { if (!document.hidden) ask(false) }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      run.current += 1
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [ask, orgId, wakesAtOnce])
  const set = useCallback((change: (look: PublicationLook) => PublicationLook) => setState((was) => (was.status === 'ready' ? { status: 'ready', look: change(was.look) } : was)), [])
  return { state, ask, set }
}
