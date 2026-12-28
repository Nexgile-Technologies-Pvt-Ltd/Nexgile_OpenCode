import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useConsole } from '../../state/console.tsx'
import { RunFollower, type Followed } from '../follow.ts'

/** The events of a run, those that come new too, with a function that asks for them at once. */
export function useRunEvents(area: string, run: string): [Followed, () => Promise<void>] {
  const { client, connection } = useConsole()
  const follower = useMemo(
    () =>
      new RunFollower({
        ask: (after) => client('runs.events', { params: { area, run }, query: { after } }),
        isAwake: () => document.visibilityState === 'visible' && connection.get().awaySince === null && !connection.get().signedOut,
      }),
    [client, connection, area, run],
  )
  useEffect(() => {
    const back = (): void => void follower.askNow()
    document.addEventListener('visibilitychange', back)
    const off = connection.onBack(back)
    return () => {
      document.removeEventListener('visibilitychange', back)
      off()
    }
  }, [follower, connection])
  return [useSyncExternalStore(follower.subscribe, follower.get, follower.get), () => follower.askNow()]
}
