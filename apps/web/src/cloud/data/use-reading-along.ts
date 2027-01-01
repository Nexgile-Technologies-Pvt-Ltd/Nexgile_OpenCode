/** Reads what a chat asked again while its agent works (WIS-4): a question can come at any moment then, and else somebody asks in another window at most. */
import { useEffect, useRef } from 'react'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'

const WORKING_MS = 3_000
const RESTING_MS = 20_000

/** `isOnItsWay`: something that is shown still runs, whoever asked it. */
export function useReadingAlong({ reading, again }: { reading: boolean; again(): void }, isWorking: boolean, isOnItsWay = false): void {
  usePeriodicRefresh(() => { if (!reading) again() }, isWorking || isOnItsWay ? WORKING_MS : RESTING_MS)
  // what came at the very end of the work, also when a reading of before is under way
  const latest = useRef(again)
  latest.current = again
  const wasWorking = useRef(isWorking)
  useEffect(() => {
    if (wasWorking.current && !isWorking) latest.current()
    wasWorking.current = isWorking
  }, [isWorking])
}
