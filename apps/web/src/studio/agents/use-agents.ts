/**
 * The list of all agents, page by page (#1770). The first answer after a start of the service can have a part of them only (`waiting`): then
 * it asks again until all are there. What stood there before stays while it reads for other words, so the page does not jump.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { StudioAgentItem, StudioAgentList } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'
import { joined, type Wanted } from './wanted'

/** So often it asks for the rest by itself. The largest organisation needs fewer. */
const TURNS = 60

export interface Agents {
  /** What the service said last. Null before the first answer. */
  said: StudioAgentList | null
  agents: readonly StudioAgentItem[]
  error: unknown
  reading: boolean
  readingMore: boolean
  again(): void
  more(): void
}

export function useAgents(client: StudioClient, orgId: string, { search, does, stage }: Wanted): Agents {
  const [state, setState] = useState<Pick<Agents, 'said' | 'agents' | 'error' | 'reading' | 'readingMore'>>({ said: null, agents: [], error: null, reading: true, readingMore: false })
  const [turn, setTurn] = useState(0)
  const stop = useRef<AbortController | null>(null)
  const words = search.trim()
  const ask = useCallback((after: number, signal: AbortSignal) =>
    client.call('studio.agents.list', { params: { orgId }, query: { search: words, after, ...(does && { does }), ...(stage && { stage }) } }, { signal }), [client, orgId, words, does, stage])

  useEffect(() => {
    const now = new AbortController()
    stop.current = now
    setState((before) => ({ ...before, error: null, reading: true, readingMore: false }))
    void (async () => {
      try {
        for (let turns = 0; turns < TURNS; turns++) {
          const said = await ask(0, now.signal)
          if (now.signal.aborted) return
          const isAll = said.waiting === 0 || turns === TURNS - 1
          setState({ said, agents: said.agents, error: null, reading: !isAll, readingMore: false })
          if (isAll) return
        }
      } catch (error) {
        if (!now.signal.aborted) setState((before) => ({ ...before, error, reading: false }))
      }
    })()
    return () => now.abort()
  }, [ask, turn])

  const more = useCallback(() => {
    const now = stop.current
    const next = state.said?.next
    if (!now || next === null || next === undefined || state.readingMore) return
    setState((before) => ({ ...before, error: null, readingMore: true }))
    ask(next, now.signal).then(
      (said) => { if (!now.signal.aborted) setState((before) => ({ ...before, said, agents: joined(before.agents, said.agents), readingMore: false })) },
      (error: unknown) => { if (!now.signal.aborted) setState((before) => ({ ...before, error, readingMore: false })) },
    )
  }, [ask, state.said, state.readingMore])
  return { ...state, more, again: useCallback(() => setTurn((last) => last + 1), []) }
}
