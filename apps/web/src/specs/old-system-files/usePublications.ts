/** OLD-7: what was published of an old system, read again while files are made, and after every event of the project. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OldSystemFilesView, OldSystemHolds, OldSystemNowBody, OldSystemPublication } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useSettled } from '../../settings/components/use-settled'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { RESTING_REFRESH_MS, WORKING_REFRESH_MS, type ProjectParams } from '../old-system/useOldSystem'
import { isWorking, publishProblem, withPublication, type PublishProblem } from './model'

export interface PublicationsRead {
  view: OldSystemFilesView | null
  problem: PublishProblem | null
  readAgain(): void
  /** An answer to something that was done: what was asked for before is older than it. */
  show(next: Partial<Pick<OldSystemFilesView, 'names'>> & { publication?: OldSystemPublication }): void
}

/** `seq`: counts what happened in the project. */
export function usePublications(client: SpecsClient, { orgId, projectId }: ProjectParams, systemId: string, seq: number): PublicationsRead {
  const [view, setView] = useState<OldSystemFilesView | null>(null)
  const [problem, setProblem] = useState<PublishProblem | null>(null)
  const round = useRef(0)
  const reading = useRef(false)
  const load = useCallback(async () => {
    const mine = ++round.current
    reading.current = true
    try {
      const next = await client.call('specs.oldSystemFiles.list', { params: { orgId, projectId, systemId } })
      if (mine !== round.current) return
      setView(next)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(publishProblem(error))
    } finally {
      if (mine === round.current) reading.current = false
    }
  }, [client, orgId, projectId, systemId])
  useEffect(() => {
    void load()
    return () => {
      round.current += 1
    }
  }, [load, seq])
  const readAgain = useCallback(() => void load(), [load])
  // a slow answer is waited for, not asked for again
  usePeriodicRefresh(() => void (reading.current || load()), view?.publications.some(isWorking) ? WORKING_REFRESH_MS : RESTING_REFRESH_MS)
  const show = useCallback<PublicationsRead['show']>(({ publication, ...more }) => {
    round.current += 1
    reading.current = false
    setProblem(null)
    setView((now) => now && { ...now, ...more, publications: publication ? withPublication(now.publications, publication) : now.publications })
  }, [])
  return useMemo(() => ({ view, problem, readAgain, show }), [view, problem, readAgain, show])
}

const COUNT_AFTER_MS = 300

export interface Counted {
  holds: OldSystemHolds | null
  /** What shows is of another choice than the form has now. */
  isOld: boolean
  problem: PublishProblem | null
  again(): void
}

/** What a choice holds, counted once somebody has stopped choosing; only the last answer counts. `body` null: nothing is chosen. */
export function useHolds(client: Pick<SpecsClient, 'call'>, { orgId, projectId }: ProjectParams, systemId: string, body: OldSystemNowBody | null, seq: number): Counted {
  const wanted = body === null ? '' : JSON.stringify(body)
  const settled = useSettled(wanted, COUNT_AFTER_MS)
  const [read, setRead] = useState<{ of: string; holds: OldSystemHolds } | null>(null)
  const [problem, setProblem] = useState<{ of: string; is: PublishProblem } | null>(null)
  const [asked, setAsked] = useState(0)
  const round = useRef(0)
  useEffect(() => {
    if (settled === '') return
    const mine = ++round.current
    void (async () => {
      try {
        const holds = await client.call('specs.oldSystemFiles.now', { params: { orgId, projectId, systemId }, body: JSON.parse(settled) as OldSystemNowBody })
        if (mine !== round.current) return
        setRead({ of: settled, holds })
        setProblem(null)
      } catch (error) {
        if (mine === round.current) setProblem({ of: settled, is: publishProblem(error) })
      }
    })()
    return () => {
      round.current += 1
    }
  }, [client, orgId, projectId, systemId, settled, seq, asked])
  return {
    holds: wanted === '' ? null : (read?.holds ?? null),
    isOld: wanted !== '' && read?.of !== wanted && problem?.of !== wanted,
    problem: problem !== null && problem.of === wanted ? problem.is : null,
    again: () => setAsked((n) => n + 1),
  }
}
