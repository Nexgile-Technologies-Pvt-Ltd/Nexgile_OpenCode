/**
 * Where a new workspace can run (MCH-9): our cloud, or the machines that the organisation connected itself. Asked only while the switch `cloud.own_machines` is
 * on, and read again while the form is open, because a machine comes and goes.
 */
import { useEffect, useState } from 'react'
import type { WorkspacePlaceKind, WorkspacePlaces } from '@nexgile/platform-client'
import { useSetFlag } from '../../shell/flags'
import type { AgentsClient } from './workspaces-store'

export type PlaceChoice = WorkspacePlaces['items'][number]

export const PLACE_KEYS: Readonly<Record<WorkspacePlaceKind, string>> = { cloud: 'cloud.newWorkspace.place.cloud', own_machines: 'cloud.newWorkspace.place.ownMachines' }
export const PLACE_HINT_KEYS: Readonly<Record<WorkspacePlaceKind, string>> = { cloud: 'cloud.newWorkspace.place.cloudHint', own_machines: 'cloud.newWorkspace.place.ownMachinesHint' }
export const PLACES_REFRESH_MS = 20_000

/** Nothing to choose where the organisation has no machine: then nobody hears of it. */
export const isChoice = (items: readonly PlaceChoice[]): boolean => items.some((p) => p.kind === 'own_machines')

/** The place that the form shows: what the person took, while it is there; else the first one, which is our cloud where there is one. */
export const placeOf = (items: readonly PlaceChoice[], picked: WorkspacePlaceKind | null): PlaceChoice | null => items.find((p) => p.kind === picked) ?? items[0] ?? null

export function useWorkspacePlaces(client: AgentsClient, orgId: string, isWanted: boolean): readonly PlaceChoice[] {
  const isOn = useSetFlag('cloud.own_machines', orgId) && isWanted
  const [items, setItems] = useState<readonly PlaceChoice[]>([])
  useEffect(() => {
    if (!isOn) return setItems([])
    let live = true
    // without an answer there is nothing to choose, and the platform decides as it does without the switch
    const read = () => void client.call('workspaces.places', { params: { orgId } }).then((answer) => live && setItems(isChoice(answer.items) ? answer.items : []), () => undefined)
    read()
    const timer = setInterval(() => document.visibilityState !== 'hidden' && read(), PLACES_REFRESH_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [client, orgId, isOn])
  return items
}
