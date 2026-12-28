/** The list of all agents without the notes about them (#1770), page by page. */
import { useCallback } from 'react'
import type { StudioAgentItem, StudioAgentList } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'
import { usePaged, type Paged } from './use-paged'
import { keyOf, type Wanted } from './wanted'

export type Agents = Paged<StudioAgentList, StudioAgentItem>

const agentsOf = ({ agents }: StudioAgentList) => agents

export function useAgents(client: StudioClient, orgId: string, { search, does, stage }: Wanted): Agents {
  const words = search.trim()
  const ask = useCallback((after: number, signal: AbortSignal) =>
    client.call('studio.agents.list', { params: { orgId }, query: { search: words, after, ...(does && { does }), ...(stage && { stage }) } }, { signal }), [client, orgId, words, does, stage])
  return usePaged('agents', ask, agentsOf, keyOf)
}
