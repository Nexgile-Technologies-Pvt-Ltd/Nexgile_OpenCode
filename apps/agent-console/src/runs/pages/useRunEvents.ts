import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useConsole } from '../../state/console.tsx'
import { RunFollower, type Followed } from '../follow.ts'

/** The events of a run, those that come new too, with a function that asks for them at once. */
export function useRunEvents(area: string, run: string): [Followed, () => Promise<void>] {
  const { client, connection, lastUse } = useConsole()
  const follower = useMemo(
    () =>
      new RunFollower({
        ask: (after) => client('runs.events', { params: { area, run }, query: { after } }),
        isAwake: () => document.visibilityState === 'visible' && connection.get().awaySince === null && !connection.get().signedOut,
        isLeft: lastUse.isLeft,
      }),
    [client, connection, lastUse, area, run],
  )
  useEffect(() => {
    const seen = (): void => void follower.askNow()
    document.addEventListener('visibilitychange', seen)
    const off = connection.onBack(() => void follower.back())
    const offReturn = lastUse.onReturn(seen)
    return () => {
      document.removeEventListener('visibilitychange', seen)
      off()
      offReturn()
    }
  }, [follower, connection, lastUse])
  return [useSyncExternalStore(follower.subscribe, follower.get, follower.get), () => follower.askNow()]
}
