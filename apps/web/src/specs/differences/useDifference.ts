/** DFT-3: one difference as it is now, kept up to date while it is shown: a push, another person or another tab changes it. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Difference } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** Beside the project's events, for a stream that is cut off. */
const REFRESH_MS = 60_000

export interface DifferenceNow {
  difference: Difference | null
  /** Why it could not be read the last time. What was read before stays. */
  problem: SpecsProblem | null
  isReading: boolean
  /** Reads it again. */
  reload(): Promise<void>
  /** What an action answered. */
  put(difference: Difference): void
}

export function useDifference(client: SpecsClient, orgId: string, projectId: string, number: number | null): DifferenceNow {
  const [state, setState] = useState<{ number: number | null; difference: Difference | null; problem: SpecsProblem | null; isReading: boolean }>({ number, difference: null, problem: null, isReading: number !== null })
  const wanted = useRef(number)
  wanted.current = number
  /** The newest version that is shown: an answer that was asked for before a press and comes after it is old. */
  const version = useRef(0)
  const put = useCallback((difference: Difference) => {
    if (difference.number !== wanted.current) return
    version.current = difference.version
    setState({ number: difference.number, difference, problem: null, isReading: false })
  }, [])
  const reload = useCallback(async () => {
    if (number === null) return
    setState((was) => (was.number === number ? { ...was, isReading: true } : { number, difference: null, problem: null, isReading: true }))
    if (wanted.current !== number) return
    try {
      const difference = await client.call('specs.differences.get', { params: { orgId, projectId, number } })
      if (wanted.current !== number) return
      if (difference.version >= version.current) put(difference)
      else setState((was) => ({ ...was, isReading: false }))
    } catch (error) {
      if (wanted.current === number) setState((was) => ({ ...was, problem: specsProblem(error), isReading: false }))
    }
  }, [client, orgId, projectId, number, put])
  useEffect(() => {
    version.current = 0
    void reload()
  }, [reload])
  useProjectEvents(orgId, number === null ? null : projectId, () => void reload())
  usePeriodicRefresh(() => void reload(), REFRESH_MS)
  const isThis = state.number === number
  return { difference: isThis ? state.difference : null, problem: isThis ? state.problem : null, isReading: isThis ? state.isReading : true, reload, put }
}
