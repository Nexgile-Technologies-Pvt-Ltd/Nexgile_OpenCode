/** OLD-1: the systems of a project and one of them with its steps, read again while something works, and after every event of the project. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OldSystemView } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { oldSystemProblem, type OldSystemProblem } from './model'

export interface ProjectParams {
  orgId: string
  projectId: string
}

export const WORKING_REFRESH_MS = 5_000
export const RESTING_REFRESH_MS = 60_000
const refreshEvery = (view: OldSystemView | null): number => (view?.system?.next?.startsItself || view?.system?.steps.some((s) => s.state === 'going') ? WORKING_REFRESH_MS : RESTING_REFRESH_MS)

/** `systemId` null: the first one. While another one is read, the one of before stays in the page (`isOther`). */
export function useOldSystem(client: SpecsClient, params: ProjectParams, systemId: string | null) {
  const { orgId, projectId } = params
  const [read, setRead] = useState<{ of: string | null; view: OldSystemView } | null>(null)
  const [problem, setProblem] = useState<OldSystemProblem | null>(null)
  /** Counts what happened in the project: what a step shows for itself is read again too. */
  const [seq, setSeq] = useState(0)
  const round = useRef(0)
  const reading = useRef(false)
  /** While this person removes it, the project's event about that would have the page read what is gone. */
  const isLeaving = useRef(false)

  const load = useCallback(async () => {
    if (isLeaving.current) return
    const mine = ++round.current
    reading.current = true
    try {
      const view = await client.call('specs.oldSystem.get', { params: { orgId, projectId }, query: systemId === null ? {} : { system: systemId } })
      if (mine !== round.current) return
      setRead({ of: systemId, view })
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(oldSystemProblem(error))
    } finally {
      if (mine === round.current) reading.current = false
    }
  }, [client, orgId, projectId, systemId])
  useEffect(() => {
    void load()
    return () => {
      // an answer after the page is left, or about another system, is nobody's
      round.current += 1
    }
  }, [load])
  const readAgain = useCallback(() => void load(), [load])
  useProjectEvents(orgId, projectId, () => {
    readAgain()
    setSeq((n) => n + 1)
  })
  const view = read?.view ?? null
  // a slow answer is waited for, not asked for again
  usePeriodicRefresh(() => void (reading.current || load()), refreshEvery(view))
  /** An answer to a change: a read that started before is older than it. */
  const show = useCallback((next: OldSystemView, of: string | null) => {
    round.current += 1
    reading.current = false
    setRead({ of, view: next })
    setProblem(null)
  }, [])
  /** Reads nothing until the answer is there; after a refusal as before. */
  const leave = useCallback(async (remove: () => Promise<void>) => {
    isLeaving.current = true
    try {
      await remove()
    } finally {
      isLeaving.current = false
    }
  }, [])
  return useMemo(() => ({ view, isOther: read !== null && read.of !== systemId, problem, seq, readAgain, show, leave }), [view, read, systemId, problem, seq, readAgain, show, leave])
}
