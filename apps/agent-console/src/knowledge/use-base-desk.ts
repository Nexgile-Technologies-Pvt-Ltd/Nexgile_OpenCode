/** Which files somebody is just adding to a base: the same on every page of it, also after another one was open. */
import { useSyncExternalStore } from 'react'
import { useConsole } from '../state/console.tsx'
import { type Adding, type Arrived, type BaseDesk, desksOf } from './adding.ts'

export interface DeskOfBase {
  desk: BaseDesk
  adding: Adding | null
  arrived: readonly Arrived[]
}

export function useBaseDesk(area: string, base: string, me: string): DeskOfBase {
  const { lasting, connection } = useConsole()
  const desk = desksOf({ client: lasting, connection }).of(area, base, me)
  const adding = useSyncExternalStore(desk.subscribe, desk.get, desk.get)
  const arrived = useSyncExternalStore(desk.subscribe, desk.getArrived, desk.getArrived)
  return { desk, adding, arrived }
}
