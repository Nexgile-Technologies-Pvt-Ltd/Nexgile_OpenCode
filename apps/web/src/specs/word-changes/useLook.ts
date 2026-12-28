/** OLD-6: what a change of words would do, asked while somebody types: once the words stand still, and only the last answer counts. */
import { useEffect, useRef, useState } from 'react'
import type { LookAtWordsBody, WordChangeLook } from '@nexgile/platform-client'
import { useSettled } from '../../settings/components/use-settled'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { ProjectParams } from '../old-system/useOldSystem'
import { wordsProblem, type WordsProblem } from './model'

export const LOOK_AFTER_MS = 500

export interface Look {
  found: WordChangeLook | null
  /** What shows is of other words than those in the form now. */
  isOld: boolean
  problem: WordsProblem | null
  again(): void
}

/** `body` null: there is nothing to ask yet. `seq`: the project's rules may be others now. */
export function useLook(client: Pick<SpecsClient, 'call'>, { orgId, projectId }: ProjectParams, body: LookAtWordsBody | null, seq: number): Look {
  const wanted = body === null ? '' : JSON.stringify(body)
  const settled = useSettled(wanted, LOOK_AFTER_MS)
  const [read, setRead] = useState<{ of: string; found: WordChangeLook } | null>(null)
  const [problem, setProblem] = useState<{ of: string; is: WordsProblem } | null>(null)
  const [asked, setAsked] = useState(0)
  const round = useRef(0)
  useEffect(() => {
    if (settled === '') return
    const mine = ++round.current
    void (async () => {
      try {
        const found = await client.call('specs.wordChanges.look', { params: { orgId, projectId }, body: JSON.parse(settled) as LookAtWordsBody })
        if (mine !== round.current) return
        setRead({ of: settled, found })
        setProblem(null)
      } catch (error) {
        if (mine === round.current) setProblem({ of: settled, is: wordsProblem(error) })
      }
    })()
    return () => {
      round.current += 1
    }
  }, [client, orgId, projectId, settled, seq, asked])
  return {
    found: wanted === '' ? null : (read?.found ?? null),
    isOld: wanted !== '' && read?.of !== wanted && problem?.of !== wanted,
    problem: problem !== null && problem.of === wanted ? problem.is : null,
    again: () => setAsked((n) => n + 1),
  }
}
