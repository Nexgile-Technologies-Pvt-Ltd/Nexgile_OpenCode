/**
 * The agent's card for new work names who takes an item, and yes means that person. A name that two people of the project have says
 * which of them it is, as in every list to choose from (`people-order.ts`).
 */
import { useEffect, useMemo, useState } from 'react'
import type { AgentChatMessage, AgentChatProposal } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { asRead } from '../../by-name'
import { loadPeopleOfProject, type ProjectPeople } from '../../project-people'

type Apart = NonNullable<ProjectPeople['apart']>
type Messages = AgentChatMessage[]

const namesSomebody = (p: AgentChatProposal) => p.kind === 'work_items' && p.items.some((item) => item.assignee)

/** `messages`, where an assignee whose name somebody else has too is told apart. One who has another name since the answer keeps the old one. */
export function assigneesApart(messages: Messages, apart: Apart | undefined): Messages {
  if (!apart?.size) return messages
  const told = (p: AgentChatProposal): AgentChatProposal => {
    if (p.kind !== 'work_items') return p
    return {
      ...p,
      items: p.items.map((item) => {
        const person = apart.get(item.assignee?.id ?? '')
        return item.assignee && person && asRead(person.name) === asRead(item.assignee.name) ? { ...item, assignee: { ...item.assignee, name: person.told } } : item
      }),
    }
  }
  return messages.map((m) => (m.proposals.some(namesSomebody) ? { ...m, proposals: m.proposals.map(told) } : m))
}

/** The people are read only once a card names somebody. */
export function useAssigneesApart(of: { client: Pick<SpecsClient, 'call'>; orgId: string; projectId: string } | undefined, messages: Messages): Messages {
  const wanted = useMemo(() => messages.some((m) => m.proposals.some(namesSomebody)), [messages])
  const [read, setRead] = useState<{ of: string; apart: Apart | undefined } | null>(null)
  const [client, orgId, projectId] = [of?.client, of?.orgId, of?.projectId]
  useEffect(() => {
    if (!wanted || !client || !orgId || !projectId) return
    let live = true
    void loadPeopleOfProject(client, orgId, { id: projectId }).then(({ apart }) => {
      if (live) setRead({ of: projectId, apart })
    })
    return () => {
      live = false
    }
  }, [client, orgId, projectId, wanted])
  return useMemo(() => (read !== null && read.of === projectId ? assigneesApart(messages, read.apart) : messages), [messages, read, projectId])
}
