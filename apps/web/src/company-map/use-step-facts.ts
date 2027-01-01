/** What the map of the organisation says of the first steps (PRV-5): how many entries there are, how many wait, how many count, and whether this person asked something. */
import { useEffect, useState } from 'react'
import type { PlatformClient } from '@nexgile/platform-client'
import type { StepFacts } from './first-steps'

type StepClient = Pick<PlatformClient, 'call'>

/** Both are asked at once, and each is said when it is there. What cannot be read is not said. `mayAsk`: only whoever may ask has a list of questions. */
export function readStepFacts(client: StepClient, orgId: string, mayAsk: boolean, signal: AbortSignal, say: (facts: Partial<StepFacts>) => void): Promise<unknown> {
  const params = { orgId }
  const entries = client.call('companyMap.list', { params, query: { limit: 1 } }, { signal })
    .then(({ states: { draft, tested, outdated, approved }, leaving }) => say({ entries: draft + tested + outdated + approved, waiting: draft + tested + outdated + leaving, approved }))
  const asked = mayAsk ? client.call('companyMap.ask.questions', { params, query: { limit: 1 } }, { signal }).then(({ items }) => say({ asked: items.length })) : null
  return Promise.allSettled([entries, asked])
}

/** Nothing is known while it is read, and when it cannot be read: then the steps say what to do, and not what is done. `turn`: another one reads again, and what was known stays meanwhile. */
export function useStepFacts(client: StepClient, orgId: string, mayAsk: boolean, turn: unknown = null): Partial<StepFacts> {
  const [read, setRead] = useState<{ of: string; facts: Partial<StepFacts> } | null>(null)
  useEffect(() => {
    const stop = new AbortController()
    void readStepFacts(client, orgId, mayAsk, stop.signal, (facts) => {
      if (!stop.signal.aborted) setRead((before) => ({ of: orgId, facts: { ...(before?.of === orgId && before.facts), ...facts } }))
    })
    return () => stop.abort()
  }, [client, orgId, mayAsk, turn])
  return read?.of === orgId ? read.facts : {}
}
