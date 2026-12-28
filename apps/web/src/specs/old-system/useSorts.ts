/** OLD-2: the sortings of a system as they are now, read again while code is read or sorted. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CodeSort } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { codeOf } from '../../shell/errors'
import { oldSystemProblem, type OldSystemProblem } from './model'
import { RESTING_REFRESH_MS, WORKING_REFRESH_MS, type ProjectParams } from './useOldSystem'

export const isAtWork = (sort: Pick<CodeSort, 'state' | 'repositories'>): boolean => sort.state === 'running' || sort.repositories.some((r) => r.state === 'waiting' || r.state === 'reading')

export function useSorts(client: SpecsClient, { orgId, projectId }: ProjectParams, ids: readonly string[], seq: number) {
  const [sorts, setSorts] = useState<readonly CodeSort[] | null>(null)
  const [problem, setProblem] = useState<OldSystemProblem | null>(null)
  const round = useRef(0)
  const reading = useRef(false)
  const wanted = ids.join(' ')
  const load = useCallback(async () => {
    const mine = ++round.current
    reading.current = true
    try {
      const read = await Promise.all(
        wanted.split(' ').filter(Boolean).map((sortId) =>
          client.call('specs.codeSorts.get', { params: { orgId, projectId, sortId } }).catch((error: unknown) => {
            // somebody deleted it: the others stand
            if (codeOf(error) === 'not_found') return null
            throw error
          }),
        ),
      )
      if (mine !== round.current) return
      setSorts(read.filter((s) => s !== null))
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(oldSystemProblem(error))
    } finally {
      if (mine === round.current) reading.current = false
    }
  }, [client, orgId, projectId, wanted])
  useEffect(() => {
    void load()
    return () => {
      round.current += 1
    }
  }, [load, seq])
  usePeriodicRefresh(() => void (reading.current || load()), sorts?.some(isAtWork) ? WORKING_REFRESH_MS : RESTING_REFRESH_MS)
  /** One of them as an answer has it. */
  const show = useCallback((next: CodeSort) => {
    round.current += 1
    reading.current = false
    setSorts((now) => (now ?? []).map((s) => (s.id === next.id ? next : s)))
  }, [])
  return { sorts, problem, readAgain: useCallback(() => void load(), [load]), show }
}
