/** KNW-6: the reader's own meetings of one project, read again after each change, every few seconds while something is on its way, and else twice a minute. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ArrivingMeetings, PlatformClient } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import type { SpecsProblem } from '../../specs-errors'
import { arrivalsProblem, isMoving } from './model'

export type ArrivalsClient = Pick<PlatformClient, 'call'>

const MOVING_MS = 10_000
const RESTING_MS = 30_000

export interface Arrivals {
  data: ArrivingMeetings | null
  problem: SpecsProblem | null
  /** Reads them again, and is done when they show. */
  load(): Promise<void>
}

/** `projectId` null: nothing is asked. */
export function useArrivals(client: ArrivalsClient, orgId: string, projectId: string | null): Arrivals {
  const [found, setFound] = useState<{ of: string; data: ArrivingMeetings } | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  /** An answer that was asked for before a later one is not shown. */
  const turn = useRef(0)
  const load = useCallback(async () => {
    if (projectId === null) return
    const mine = ++turn.current
    try {
      const data = await client.call('specs.arrivals.get', { params: { orgId, projectId } })
      if (mine !== turn.current) return
      setFound({ of: projectId, data })
      setProblem(null)
    } catch (error) {
      if (mine === turn.current) setProblem(arrivalsProblem(error))
    }
  }, [client, orgId, projectId])
  useEffect(() => {
    const asked = turn
    void load()
    return () => void asked.current++
  }, [load])
  const data = found !== null && found.of === projectId ? found.data : null
  usePeriodicRefresh(() => void load(), data && isMoving(data) ? MOVING_MS : RESTING_MS)
  return { data, problem, load }
}
