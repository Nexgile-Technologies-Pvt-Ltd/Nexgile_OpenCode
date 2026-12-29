/**
 * Everything connected to one thing, read from the platform (LNK-2). The answer of a thing that was open before shows at once and is read again
 * behind it; a change in the project, and coming back to the window, read it again without a sign. A read that fails then keeps what is shown.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConnectionKind, Connections } from '@nexgile/platform-client'
import { statusOf } from '../../shell/errors'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { twinsTold, withMore } from './connections-model'

/** From a requirement to the meeting and to the pull request: three steps. */
export const CONNECTIONS_DEPTH = 3
const KEPT_MAX = 30
/** Of one kind, unfolded: so many pages of 200. */
const GROUP_PAGES_MAX = 10

const kept = new Map<string, Connections>()
/** For the tests, and for somebody who signs in as somebody else. */
export const forgetConnections = (): void => kept.clear()
function keep(key: string, answer: Connections): void {
  kept.delete(key)
  kept.set(key, answer)
  for (const old of [...kept.keys()].slice(0, Math.max(0, kept.size - KEPT_MAX))) kept.delete(old)
}

/** Who reads now: the tab beside a document and the sheet over it can stand there together. */
const readers = new Set<{ key: string; isShort(): boolean; reload(): Promise<void> }>()

export interface ConnectionsAt {
  orgId: string
  projectId: string
}

/** The answer, with every thing of the kinds that are unfolded. */
export async function readConnections(client: SpecsClient, at: ConnectionsAt, of: string, open: readonly ConnectionKind[]): Promise<Connections> {
  const read = (query: { group?: ConnectionKind; offset?: number }) => client.call('specs.connections.get', { params: { orgId: at.orgId, projectId: at.projectId }, query: { of, depth: CONNECTIONS_DEPTH, ...query } })
  const answer = await read({})
  const rest = await Promise.all(
    open.map(async (kind) => {
      const pages: Connections[] = []
      const group = answer.groups.find((g) => g.kind === kind)
      let offset = group?.shown ?? 0
      while (group && offset < group.count && pages.length < GROUP_PAGES_MAX) {
        const page = await read({ group: kind, offset })
        const got = page.nodes.filter((n) => n.kind === kind && n.ref !== page.of).length
        if (got === 0) break
        pages.push(page)
        offset += got
      }
      return pages
    }),
  )
  return twinsTold(withMore(answer, rest.flat()))
}

export interface ReadConnections {
  answer: Connections | null
  /** Why there is no answer. */
  problem: SpecsProblem | null
  /** What was asked about is not there, or not for this person. */
  isGone: boolean
  isReading: boolean
  reload(): void
}

type State = { key: string; answer: Connections | null; problem: SpecsProblem | null; isGone: boolean; isReading: boolean }

export function useConnections(client: SpecsClient, at: ConnectionsAt, of: string, open: readonly ConnectionKind[]): ReadConnections {
  const { orgId, projectId } = at
  const key = `${orgId}/${projectId}/${of}`
  const [state, setState] = useState<State | null>(null)
  const kinds = open.join(' ')
  const round = useRef(0)
  const reload = useCallback(async () => {
    const mine = ++round.current
    setState((was) => (was?.key === key ? { ...was, isReading: true } : { key, answer: kept.get(key) ?? null, problem: null, isGone: false, isReading: true }))
    let next: Partial<State>
    try {
      const answer = await readConnections(client, { orgId, projectId }, of, kinds === '' ? [] : (kinds.split(' ') as ConnectionKind[]))
      keep(key, answer)
      next = { answer, problem: null, isGone: false }
    } catch (error) {
      const problem = specsProblem(error)
      // an address that names no thing, such as one that somebody shortened, is one that is not there
      if (problem.gone || statusOf(error) === 400) {
        kept.delete(key)
        next = { answer: null, problem: null, isGone: true }
      } else next = { problem }
    }
    if (round.current === mine) setState((was) => ({ key, answer: null, problem: null, isGone: false, ...was, ...next, isReading: false }))
  }, [client, orgId, projectId, of, key, kinds])
  useEffect(() => {
    void reload()
    const reads = round
    return () => {
      reads.current++
    }
  }, [reload])
  useProjectEvents(orgId, projectId, () => void reload())
  useEffect(() => {
    // a text is indexed when it is stored, which the events of the project do not say
    const back = () => document.visibilityState === 'visible' && void reload()
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [reload])

  const isShort = useRef(false)
  useEffect(() => {
    isShort.current = state !== null && (state.problem !== null || (state.answer?.missing.length ?? 0) > 0)
  }, [state])
  useEffect(() => {
    const reader = { key, isShort: () => isShort.current, reload }
    readers.add(reader)
    return () => void readers.delete(reader)
  }, [key, reload])
  /** A person presses Try again once: whoever else shows this with a part missing reads it again too. */
  const again = () => {
    for (const reader of readers) if (reader.key === key && (reader.reload === reload || reader.isShort())) void reader.reload()
  }

  const now = state?.key === key ? state : { answer: kept.get(key) ?? null, problem: null, isGone: false, isReading: true }
  return { answer: now.answer, problem: now.answer ? null : now.problem, isGone: now.isGone, isReading: now.isReading, reload: again }
}
