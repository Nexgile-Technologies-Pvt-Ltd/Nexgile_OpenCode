/** The agents that answer questions about this database, and which of them this person may talk to. */
import { useMemo } from 'react'
import { type AreaOfMe, isHere } from '../pages/index.ts'
import { type Shown, useAnswer } from '../state/console.tsx'
import type { Answer } from '../api/client.ts'

type Asked = Answer<'connections.questions'>['agents'][number]
type Own = Answer<'conversations.agents'>['agents'][number]
export interface AskedAgent extends Asked { key: string; own: Own }

export function useAskedAgents(area: AreaOfMe, asked: readonly Asked[]): { hasTalks: boolean; known: Shown<Answer<'conversations.agents'>>; mine: AskedAgent[] } {
  const hasTalks = isHere({ feature: 'chat' }, area)
  const known = useAnswer('conversations.agents', { params: { area: area.id } }, { waits: !hasTalks })
  const { data } = known
  const mine = useMemo(() => asked.flatMap((one): AskedAgent[] => {
    const own = data?.agents.find((agent) => agent.package === one.package && agent.agent === one.id)
    return own ? [{ ...one, key: `${one.package}/${one.id}`, own }] : []
  }), [asked, data])
  return { hasTalks, known, mine }
}
