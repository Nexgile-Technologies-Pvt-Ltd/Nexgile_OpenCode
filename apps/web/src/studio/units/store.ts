/** What the page about units shows of one place (ORG-3): the unit and what holds in it, read together so that both say the same. */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { STUDIO_UNIT_COMPANY, type StudioUnitDetail, type StudioUnitList, type StudioUnitRules } from '@nexgile/platform-client'
import { AccessStore, type Shown } from '../access/access-store'
import type { StudioClient } from '../home-store'
import type { UnitId } from './unit-words'

/** For the address of a place. */
export const placeOf = (unitId: UnitId): string => unitId ?? STUDIO_UNIT_COMPANY

export interface OnePlace {
  /** Null: the whole organisation. */
  detail: StudioUnitDetail | null
  rules: StudioUnitRules
}

export function useStore<T>(ask: () => Promise<T>): [Shown<T>, AccessStore<T>] {
  const store = useMemo(() => new AccessStore(ask), [ask])
  const shown = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => void store.read(), [store])
  return [shown, store]
}

export const askList = (client: StudioClient, orgId: string): Promise<StudioUnitList> => client.call('studio.units.list', { params: { orgId } })

export async function askPlace(client: StudioClient, orgId: string, unitId: UnitId): Promise<OnePlace> {
  const [detail, rules] = await Promise.all([
    unitId === null ? null : client.call('studio.units.get', { params: { orgId, unitId } }),
    client.call('studio.units.rules', { params: { orgId, place: placeOf(unitId) } }),
  ])
  return { detail, rules }
}
